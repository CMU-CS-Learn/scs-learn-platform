import { createHash } from "node:crypto";
import type { ContentBlock } from "@/lib/ingest/ai";
import { structuredCall } from "@/lib/ingest/ai";
import { readArchive, zipFiles, ARCHIVE_EXTENSIONS, type ArchiveEntry } from "@/lib/ingest/code/archive";
import { detectGrader, type GraderManifest } from "@/lib/ingest/code/detect";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { classificationContent, resolveFile } from "@/lib/ingest/normalize";
import type { CodeBundle, ImportContext, SourceFile, StagedFile } from "@/lib/ingest/types";
import type { AssignmentDetails, ResultFormat, RunSpec, SubmissionSpec } from "@/lib/programming/types";
import { createServiceClient } from "@/lib/supabase/service";

// The programming track (steps A1, A2 and A4's bookkeeping in the ingestion
// design): every code bundle the sources found is identified, paired with
// its writeup, and stored privately with everything a grading engine needs -
// grader files, how to run them, what students submit, points, and a
// separate starter download. Nothing here runs code; building images and
// smoke-testing belong to the grading engine.

const BUCKET = "course-private";
const MAX_BUNDLES = 60;
const BUNDLE_CONCURRENCY = 3;
const DEFAULT_SUBMISSION_BYTES = 20 * 1024 * 1024;
/** Text of key files shown to the AI: READMEs, grader configs, a few tests. */
const MAX_KEY_FILE_CHARS = 4000;
const MAX_KEY_FILES_CHARS = 30_000;
const MAX_TREE_PATHS = 400;

export type ProgrammingImportResult = { stored: number; skippedExisting: number; notAssignments: number; warnings: string[] };

type Analysis = {
  role: AssignmentDetails["role"] | "not_an_assignment";
  notAssignmentReason: string;
  title: string;
  writeupFileId: string | null;
  language: string | null;
  summary: string;
  submissionFiles: { path: string; required: boolean }[];
  acceptedExtensions: string[];
  isLinkSubmission: boolean;
  /** Paths students must not get: grader internals, hidden tests. */
  hiddenPaths: string[];
  solutionPaths: string[];
  /** A nested handout archive (Autolab's <lab>-handout.tar) that is the starter code. */
  handoutArchivePath: string | null;
  runSpec: Omit<RunSpec, "workdir"> & { workdir: string | null };
  points: number | null;
  scoreCategories: { name: string; maxScore: number | null }[];
  maxSubmissions: number | null;
  confidence: AssignmentDetails["confidence"];
  reviewNotes: string[];
};

const STRING_ARRAY = { type: "array", items: { type: "string" } };
const NULLABLE_STRING = { type: ["string", "null"] };
const NULLABLE_NUMBER = { type: ["number", "null"] };

const ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "role", "notAssignmentReason", "title", "writeupFileId", "language", "summary", "submissionFiles", "acceptedExtensions",
    "isLinkSubmission", "hiddenPaths", "solutionPaths", "handoutArchivePath", "runSpec", "points", "scoreCategories",
    "maxSubmissions", "confidence", "reviewNotes",
  ],
  properties: {
    role: { type: "string", enum: ["starter_code", "autograder", "starter_and_autograder", "solution", "not_an_assignment"] },
    notAssignmentReason: { type: "string" },
    title: { type: "string" },
    writeupFileId: NULLABLE_STRING,
    language: NULLABLE_STRING,
    summary: { type: "string" },
    submissionFiles: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["path", "required"], properties: { path: { type: "string" }, required: { type: "boolean" } } },
    },
    acceptedExtensions: STRING_ARRAY,
    isLinkSubmission: { type: "boolean" },
    hiddenPaths: STRING_ARRAY,
    solutionPaths: STRING_ARRAY,
    handoutArchivePath: NULLABLE_STRING,
    runSpec: {
      type: "object",
      additionalProperties: false,
      required: ["image", "setup", "workdir", "submissionDestination", "commands", "resultFormat", "timeoutSeconds", "needsNetwork"],
      properties: {
        image: { type: "string" },
        setup: STRING_ARRAY,
        workdir: NULLABLE_STRING,
        submissionDestination: { type: "string" },
        commands: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["name", "run", "points"],
            properties: { name: { type: "string" }, run: { type: "string" }, points: NULLABLE_NUMBER },
          },
        },
        resultFormat: { type: "string", enum: ["autolab_scores_line", "gradescope_results_json", "test_commands", "test_summary"] },
        timeoutSeconds: { type: "number" },
        needsNetwork: { type: "boolean" },
      },
    },
    points: NULLABLE_NUMBER,
    scoreCategories: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["name", "maxScore"], properties: { name: { type: "string" }, maxScore: NULLABLE_NUMBER } },
    },
    maxSubmissions: NULLABLE_NUMBER,
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    reviewNotes: STRING_ARRAY,
  },
};

function describeManifest(manifest: GraderManifest): string {
  const lines = [`Detected grader format (from file names, no guessing): ${manifest.format}`];
  if (manifest.graderFiles.length > 0) lines.push(`Grader files: ${manifest.graderFiles.join(", ")}`);
  if (manifest.testFiles.length > 0) lines.push(`Test files: ${manifest.testFiles.slice(0, 40).join(", ")}`);
  if (Object.keys(manifest.config).length > 0) lines.push(`Grader config: ${JSON.stringify(manifest.config)}`);
  lines.push(`Languages (extension: files): ${JSON.stringify(manifest.languages)}`);
  return lines.join("\n");
}

function isKeyFile(path: string, manifest: GraderManifest): boolean {
  const name = path.split("/").pop() ?? "";
  return (
    manifest.graderFiles.includes(path) ||
    /^readme(\.|$)/i.test(name) ||
    /^(Makefile|requirements\.txt|package\.json|setup\.sh|run_autograder|Dockerfile|pyproject\.toml|autograding\.json)$/i.test(name) ||
    /\.github\/workflows\//.test(path)
  );
}

async function keyFilesText(entries: ArchiveEntry[], manifest: GraderManifest): Promise<string> {
  const chosen = [
    ...entries.filter((e) => isKeyFile(e.path, manifest)),
    ...entries.filter((e) => manifest.testFiles.includes(e.path)).slice(0, 4),
  ].filter((e, i, all) => all.indexOf(e) === i && e.size < 512 * 1024 && !ARCHIVE_EXTENSIONS.test(e.path));
  const parts: string[] = [];
  let total = 0;
  for (const entry of chosen.sort((a, b) => a.path.split("/").length - b.path.split("/").length)) {
    if (total >= MAX_KEY_FILES_CHARS) break;
    const text = (await entry.read()).toString("utf-8").slice(0, MAX_KEY_FILE_CHARS);
    if (text.includes("\u0000")) continue; // binary
    parts.push(`--- ${entry.path} ---\n${text}`);
    total += text.length;
  }
  return parts.join("\n\n");
}

async function writeupContent(
  ctx: ImportContext,
  bundle: CodeBundle,
  filesById: Map<string, SourceFile>,
  stagedById: Map<string, StagedFile>
): Promise<ContentBlock[]> {
  const blocks: ContentBlock[] = [];
  for (const id of bundle.writeupFileIds.slice(0, 2)) {
    const file = filesById.get(id);
    if (!file) continue;
    const resolved = stagedById.get(id)?.resolved ?? (await resolveFile(ctx, file).catch(() => null));
    const content = resolved ? await classificationContent(ctx, file, resolved).catch(() => null) : null;
    blocks.push({ type: "text", text: `Candidate writeup, fileId "${id}", "${file.name}"${content ? ":" : " (couldn't be read)"}` });
    if (content) blocks.push(content);
  }
  return blocks;
}

export async function analyzeBundle(
  ctx: ImportContext,
  bundle: CodeBundle,
  entries: ArchiveEntry[],
  manifest: GraderManifest,
  writeups: ContentBlock[]
): Promise<Analysis> {
  const tree = entries.slice(0, MAX_TREE_PATHS).map((e) => `${e.path} (${e.size} B)`).join("\n");
  const repo = bundle.repo
    ? `Repository: ${bundle.name}; description: ${bundle.repo.description ?? "none"}; ${bundle.repo.stars} stars; ${bundle.repo.fork ? "a fork" : "not a fork"}.`
    : "";
  const instructions = `You are preparing a programming assignment for "${ctx.course.title}" so a grading engine can later grade student submissions in a sandboxed container with no network.

A code bundle was found ${bundle.kind === "archive" ? "as an archive" : bundle.kind === "file" ? "as a single code file" : "as a repository/folder"} named "${bundle.name}" (${bundle.url}), ${bundle.context}.
${repo}
${describeManifest(manifest)}

Decide:
- role: "starter_code" (what students start from), "autograder" (grader only), "starter_and_autograder" (both, e.g. a repo whose tests grade the student's code, or an Autolab export), "solution" (a reference solution), or "not_an_assignment" (a library, tool or demo the course merely mentions, or site tooling) - then explain in notAssignmentReason.
- writeupFileId: which candidate writeup (given below, by fileId) is this assignment's handout, or null if none fits.
- What students submit (submissionFiles with paths relative to the bundle; acceptedExtensions when it's a whole project). isLinkSubmission when students hand in a URL (a deployed service, their own repository) rather than files.
- hiddenPaths: grader internals and hidden tests students must not receive. solutionPaths: reference solutions. Everything else is the starter download. handoutArchivePath: a nested handout archive that is itself the starter (Autolab's <lab>-handout.tar), else null.
- runSpec: how to grade one submission in a container. Detected Autolab/Gradescope/GitHub Classroom formats will be filled in from their config - for those give your best reading anyway. Otherwise propose: a base image for the language (e.g. "python:3.12-slim", "gcc:13", "node:20-slim", "eclipse-temurin:21"), setup commands (installs from the bundle's requirements), workdir null, where submitted files are copied (submissionDestination, relative to the bundle root), and commands that run the tests: one per test with points ("test_commands") or one command whose pass/fail summary gives the score ("test_summary"). needsNetwork if grading can't work offline (calls an API, needs Kafka/a cluster, a deployed service).
- points / scoreCategories / maxSubmissions as stated by the writeup or config, else null / [] / null. Never invent point values.
- reviewNotes: anything an instructor must check before this can be autograded (no tests exist, grading is by hand/report, network needed, guessed commands). Empty when nothing.
- confidence in the whole reading.

Use only what the files and writeup say. Bundle file list:
${tree}${entries.length > MAX_TREE_PATHS ? `\n... and ${entries.length - MAX_TREE_PATHS} more` : ""}

Key files:
${await keyFilesText(entries, manifest)}`;

  return structuredCall<Analysis>({
    label: "programming-bundle",
    maxTokens: 8000,
    timeoutMs: 4 * 60 * 1000,
    schema: ANALYSIS_SCHEMA,
    content: [{ type: "text", text: instructions }, ...writeups],
  });
}

/** Without AI (DRIVE_IMPORT_SKIP_AI): a reading from file names only, always flagged for review. */
function guessWithoutAi(bundle: CodeBundle, manifest: GraderManifest): Analysis {
  const language = Object.entries(manifest.languages).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    role: manifest.format === "none" ? "starter_code" : "starter_and_autograder",
    notAssignmentReason: "",
    title: bundle.name,
    writeupFileId: bundle.writeupFileIds[0] ?? null,
    language,
    summary: "",
    submissionFiles: [],
    acceptedExtensions: language ? [`.${language}`] : [],
    isLinkSubmission: false,
    // A plain test suite usually ships to students; only real grader formats are hidden.
    hiddenPaths: manifest.format === "tests" ? [] : manifest.graderFiles,
    solutionPaths: [],
    handoutArchivePath: null,
    runSpec: { image: "", setup: [], workdir: null, submissionDestination: ".", commands: [], resultFormat: "test_summary", timeoutSeconds: 300, needsNetwork: false },
    points: manifest.points,
    scoreCategories: manifest.config.problems ?? [],
    maxSubmissions: manifest.config.maxSubmissions ?? null,
    confidence: "low",
    reviewNotes: ["Imported without AI: submission files and how to grade were not worked out."],
  };
}

/**
 * The run spec, from the grader's own format where there is one (no AI
 * guessing), else the AI's proposal. Paths are inside the container.
 */
export function buildRunSpec(manifest: GraderManifest, analysis: Analysis, primarySubmission: string | null): RunSpec {
  const proposed = analysis.runSpec;
  if (manifest.format === "autolab") {
    const autograder = manifest.graderFiles.find((p) => /autograde-Makefile$/i.test(p)) ?? "autograde-Makefile";
    const dir = autograder.replace(/[^/]*$/, "");
    return {
      // Autolab's own default image when the config doesn't name one.
      image: manifest.config.image ?? "autograding_image",
      setup: [],
      workdir: `/home/autograde/${dir}`.replace(/\/$/, ""),
      // Autolab copies the handin next to the Makefile under its handin name.
      submissionDestination: manifest.config.handinFile ?? primarySubmission ?? "handin",
      commands: [{ name: "autograde", run: "cp autograde-Makefile Makefile && make", points: manifest.points }],
      resultFormat: "autolab_scores_line",
      timeoutSeconds: manifest.config.timeoutSeconds ?? 180,
      needsNetwork: false,
    };
  }
  if (manifest.format === "gradescope") {
    const runner = manifest.graderFiles.find((p) => p.endsWith("run_autograder")) ?? "run_autograder";
    const dir = runner.replace(/[^/]*$/, "");
    return {
      image: "gradescope/autograder-base:ubuntu-22.04",
      // Gradescope unpacks the autograder to /autograder/source and runs setup.sh at build time.
      setup: manifest.graderFiles.some((p) => p.endsWith("setup.sh")) ? ["bash /autograder/source/setup.sh"] : [],
      workdir: `/autograder/source/${dir}`.replace(/\/$/, ""),
      submissionDestination: "/autograder/submission",
      commands: [{ name: "run_autograder", run: "bash /autograder/source/run_autograder", points: null }],
      resultFormat: "gradescope_results_json",
      timeoutSeconds: 600,
      needsNetwork: false,
    };
  }
  const resultFormat: ResultFormat =
    manifest.format === "github_classroom" ? "test_commands" : proposed.resultFormat === "autolab_scores_line" || proposed.resultFormat === "gradescope_results_json" ? "test_summary" : proposed.resultFormat;
  return {
    image: proposed.image,
    setup: proposed.setup,
    workdir: "/grader",
    submissionDestination: proposed.submissionDestination || ".",
    commands:
      manifest.format === "github_classroom" && manifest.config.tests?.length
        ? manifest.config.tests.map((t) => ({ name: t.name, run: t.run, points: t.points }))
        : proposed.commands,
    resultFormat,
    timeoutSeconds: Math.min(Math.max(proposed.timeoutSeconds || 300, 30), 1800),
    needsNetwork: proposed.needsNetwork,
  };
}

function reviewNotesFor(manifest: GraderManifest, analysis: Analysis, runSpec: RunSpec, lessonId: string | null, submission: SubmissionSpec): string[] {
  const notes = [...analysis.reviewNotes];
  if (manifest.format === "tests" || manifest.format === "none") notes.push("No ready-made autograder: the run commands were proposed by the import. Check them before enabling grading.");
  if (manifest.format === "none" && analysis.role !== "solution") notes.push("No tests were found in the code.");
  if (runSpec.commands.length === 0) notes.push("No grading command is known yet.");
  if (runSpec.needsNetwork) notes.push("Grading needs network access, which the grading sandbox does not allow.");
  if (submission.isLinkSubmission) notes.push("Students hand in a link, which can't be graded in a container.");
  if (!lessonId) notes.push("Its writeup isn't in the course, so students have no lesson for it yet.");
  if (analysis.confidence !== "high") notes.push(`The import's reading of this bundle has ${analysis.confidence} confidence.`);
  return [...new Set(notes)];
}

async function upload(path: string, bytes: Buffer, contentType: string): Promise<void> {
  const supabase = createServiceClient();
  const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: true });
  if (error) {
    throw new Error(
      /bucket not found/i.test(error.message)
        ? `Storage bucket "${BUCKET}" doesn't exist - run supabase/migrations/add-programming-assignments.sql.`
        : error.message
    );
  }
}

/** The lesson holding each writeup: a lesson, or a lesson block, recorded with the file's sourceRef. */
async function lessonsForWriteups(courseId: string, fileIds: string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (fileIds.length === 0) return found;
  const supabase = createServiceClient();
  const { data: units } = await supabase.from("units").select("id").eq("course_id", courseId);
  const unitIds = (units ?? []).map((u) => u.id as string);
  if (unitIds.length === 0) return found;
  const { data: lessons } = await supabase.from("lessons").select("id, source_drive_file_id").in("unit_id", unitIds);
  for (const lesson of lessons ?? []) {
    if (fileIds.includes(lesson.source_drive_file_id as string)) found.set(lesson.source_drive_file_id as string, lesson.id as string);
  }
  const lessonIds = (lessons ?? []).map((l) => l.id as string);
  if (lessonIds.length > 0) {
    const { data: blocks } = await supabase
      .from("lesson_blocks")
      .select("lesson_id, source_drive_file_id")
      .in("lesson_id", lessonIds)
      .in("source_drive_file_id", fileIds);
    for (const block of blocks ?? []) {
      if (!found.has(block.source_drive_file_id as string)) found.set(block.source_drive_file_id as string, block.lesson_id as string);
    }
  }
  return found;
}

/** Starter download: the nested handout archive, or the bundle minus hidden, grader and solution files. */
async function buildStarter(entries: ArchiveEntry[], analysis: Analysis, manifest: GraderManifest): Promise<{ bytes: Buffer; count: number } | null> {
  if (analysis.role === "autograder" || analysis.role === "solution") return null;
  if (analysis.handoutArchivePath) {
    const handout = entries.find((e) => e.path === analysis.handoutArchivePath);
    const inner = handout ? await readArchive(await handout.read()) : null;
    if (inner && inner.entries.length > 0) {
      return { bytes: await zipFiles(await Promise.all(inner.entries.map(async (e) => ({ path: e.path, bytes: await e.read() })))), count: inner.entries.length };
    }
  }
  const excluded = new Set([...analysis.hiddenPaths, ...analysis.solutionPaths, ...(manifest.format === "autolab" ? manifest.graderFiles : [])]);
  const isExcluded = (path: string) => excluded.has(path) || [...excluded].some((p) => p.endsWith("/") && path.startsWith(p));
  const starter = entries.filter((e) => !isExcluded(e.path));
  if (starter.length === 0) return null;
  return { bytes: await zipFiles(await Promise.all(starter.map(async (e) => ({ path: e.path, bytes: await e.read() })))), count: starter.length };
}

async function alreadyStored(courseId: string): Promise<Set<string>> {
  const supabase = createServiceClient();
  const { data, error } = await supabase.from("programming_assignments").select("source_ref").eq("course_id", courseId);
  if (error) {
    throw new Error(
      /relation .* does not exist|could not find the table/i.test(error.message)
        ? "Programming assignments need the database update in supabase/migrations/add-programming-assignments.sql."
        : error.message
    );
  }
  return new Set((data ?? []).map((r) => r.source_ref as string));
}

/**
 * The lesson that is an assignment's handout becomes a "programming" lesson
 * (handout + submission box). Only when the handout is the lesson's own file
 * - a lecture that merely holds it among other files stays as it is - and
 * never over a quiz or an LTI/Cogniterra activity.
 */
async function makeProgrammingLesson(lessonId: string, writeupRef: string): Promise<string | null> {
  const supabase = createServiceClient();
  const { data: lesson } = await supabase.from("lessons").select("type, source_drive_file_id").eq("id", lessonId).maybeSingle();
  if (!lesson || lesson.source_drive_file_id !== writeupRef || !["lesson", "external"].includes(lesson.type as string)) return null;
  const { count } = await supabase.from("lti_links").select("*", { count: "exact", head: true }).eq("lesson_id", lessonId);
  if (count) return null;
  const { error } = await supabase.from("lessons").update({ type: "programming" }).eq("id", lessonId);
  if (!error) return null;
  return /lessons_type_check/.test(error.message)
    ? "Assignments were saved as external lessons: run supabase/migrations/add-programming-lesson-type.sql, then import again to make them programming assignments."
    : `Couldn't make a lesson a programming assignment: ${error.message}`;
}

/**
 * Brings already-stored assignments up to date with the course's lessons:
 * one whose lesson was deleted (lesson_id set null) is re-linked to the
 * lesson now holding its writeup, and each linked handout lesson is made a
 * programming lesson. Returns a problem to report, if any.
 */
async function syncStoredAssignments(courseId: string): Promise<string | null> {
  const supabase = createServiceClient();
  const { data: stored } = await supabase
    .from("programming_assignments")
    .select("id, lesson_id, writeup_source_ref")
    .eq("course_id", courseId)
    .not("writeup_source_ref", "is", null);
  if (!stored || stored.length === 0) return null;
  const orphans = stored.filter((a) => !a.lesson_id);
  const relinked = await lessonsForWriteups(courseId, orphans.map((o) => o.writeup_source_ref as string));
  for (const assignment of stored) {
    let lessonId = assignment.lesson_id as string | null;
    if (!lessonId) {
      lessonId = relinked.get(assignment.writeup_source_ref as string) ?? null;
      if (!lessonId) continue;
      await supabase.from("programming_assignments").update({ lesson_id: lessonId }).eq("id", assignment.id);
    }
    const problem = await makeProgrammingLesson(lessonId, assignment.writeup_source_ref as string);
    if (problem) return problem;
  }
  return null;
}

export async function importProgrammingAssignments(input: {
  ctx: ImportContext;
  courseId: string;
  bundles: CodeBundle[];
  filesById: Map<string, SourceFile>;
  stagedById: Map<string, StagedFile>;
  skipAi: boolean;
}): Promise<ProgrammingImportResult> {
  const result: ProgrammingImportResult = { stored: 0, skippedExisting: 0, notAssignments: 0, warnings: [] };
  if (input.bundles.length === 0) return result;

  let existing: Set<string>;
  try {
    existing = await alreadyStored(input.courseId);
  } catch (error) {
    result.warnings.push(`Programming assignments were not imported: ${error instanceof Error ? error.message : error}`);
    return result;
  }
  const syncProblem = await syncStoredAssignments(input.courseId).catch((error) => {
    console.warn("programming: couldn't update stored assignments:", error);
    return null;
  });
  if (syncProblem) result.warnings.push(syncProblem);
  const fresh = input.bundles.filter((b) => !existing.has(b.id));
  result.skippedExisting = input.bundles.length - fresh.length;
  if (fresh.length > MAX_BUNDLES) result.warnings.push(`Only the first ${MAX_BUNDLES} of ${fresh.length} code bundles were looked at.`);
  const writeupLessons = await lessonsForWriteups(input.courseId, [...new Set(fresh.flatMap((b) => b.writeupFileIds))]);
  const supabase = createServiceClient();

  await mapWithConcurrencyLimit(fresh.slice(0, MAX_BUNDLES), BUNDLE_CONCURRENCY, async (bundle) => {
    try {
      const downloaded = await bundle.download();
      if (!downloaded) {
        result.warnings.push(`Couldn't download the code "${bundle.name}" (${bundle.url}).`);
        return;
      }
      const archive = await readArchive(downloaded.bytes);
      if (!archive) {
        result.warnings.push(`"${bundle.name}" isn't a zip or tar archive, so it wasn't read.`);
        return;
      }
      const byPath = new Map(archive.entries.map((e) => [e.path, e]));
      const manifest = await detectGrader(archive.entries, async (path) => {
        const entry = byPath.get(path);
        return entry && entry.size < 1024 * 1024 ? (await entry.read()).toString("utf-8") : null;
      });

      const analysis = input.skipAi
        ? guessWithoutAi(bundle, manifest)
        : await analyzeBundle(input.ctx, bundle, archive.entries, manifest, await writeupContent(input.ctx, bundle, input.filesById, input.stagedById));
      if (analysis.role === "not_an_assignment") {
        result.notAssignments += 1;
        console.log(`programming: "${bundle.name}" is not an assignment: ${analysis.notAssignmentReason}`);
        // Planned as a programming lesson from its handout; it's ordinary graded work after all.
        const handoutLesson = bundle.writeupFileIds[0] ? writeupLessons.get(bundle.writeupFileIds[0]) : undefined;
        if (handoutLesson) await supabase.from("lessons").update({ type: "external" }).eq("id", handoutLesson).eq("type", "programming");
        return;
      }

      const writeupId = analysis.writeupFileId && bundle.writeupFileIds.includes(analysis.writeupFileId) ? analysis.writeupFileId : (bundle.writeupFileIds[0] ?? null);
      const lessonId = writeupId ? (writeupLessons.get(writeupId) ?? null) : null;
      const submission: SubmissionSpec = {
        files: analysis.submissionFiles.filter((f) => f.path.trim()),
        acceptedExtensions: analysis.acceptedExtensions.map((e) => (e.startsWith(".") ? e : `.${e}`)),
        maxBytes: DEFAULT_SUBMISSION_BYTES,
        maxSubmissions: manifest.config.maxSubmissions ?? analysis.maxSubmissions ?? null,
        isLinkSubmission: analysis.isLinkSubmission,
      };
      const runSpec = buildRunSpec(manifest, analysis, submission.files[0]?.path ?? null);
      const reviewNotes = reviewNotesFor(manifest, analysis, runSpec, lessonId, submission);
      const ready =
        (manifest.format === "autolab" || manifest.format === "gradescope" || manifest.format === "github_classroom") &&
        analysis.confidence === "high" &&
        lessonId !== null &&
        !runSpec.needsNetwork &&
        !submission.isLinkSubmission;

      const sha256 = createHash("sha256").update(downloaded.bytes).digest("hex");
      const folder = `programming/${input.courseId}/${sha256.slice(0, 16)}`;
      const archiveExt = archive.format === "zip" ? "zip" : downloaded.fileName.match(/\.(tar\.gz|tgz|tar)$/i)?.[1]?.toLowerCase() ?? "tar";
      const graderPath = `${folder}/bundle.${archiveExt}`;
      await upload(graderPath, downloaded.bytes, archive.format === "zip" ? "application/zip" : "application/x-tar");
      const starter = await buildStarter(archive.entries, analysis, manifest);
      const starterPath = starter ? `${folder}/starter.zip` : null;
      if (starter && starterPath) await upload(starterPath, starter.bytes, "application/zip");

      const details: AssignmentDetails = {
        role: analysis.role,
        summary: analysis.summary,
        confidence: analysis.confidence,
        foundAt: bundle.context,
        commitSha: bundle.repo?.commitSha ?? null,
      };
      const scoreCategories = manifest.config.problems?.length ? manifest.config.problems : analysis.scoreCategories;
      const { data: assignment, error } = await supabase
        .from("programming_assignments")
        .insert({
          course_id: input.courseId,
          lesson_id: lessonId,
          title: analysis.title || bundle.name,
          source_ref: bundle.id,
          source_url: bundle.url,
          writeup_source_ref: writeupId,
          language: analysis.language,
          submission,
          points: manifest.points ?? analysis.points,
          score_categories: scoreCategories,
          starter_storage_path: starterPath,
          starter_file_count: starter?.count ?? null,
          status: ready ? "ready" : "needs_review",
          review_notes: ready ? [] : reviewNotes,
          details,
        })
        .select("id")
        .single();
      if (error || !assignment) throw new Error(error?.message ?? "insert failed");
      const retypeProblem = lessonId && writeupId ? await makeProgrammingLesson(lessonId, writeupId) : null;
      if (retypeProblem && !result.warnings.includes(retypeProblem)) result.warnings.push(retypeProblem);

      const { error: artifactError } = await supabase.from("autograder_artifacts").insert({
        assignment_id: assignment.id,
        format: manifest.format,
        storage_path: graderPath,
        archive_format: archive.format,
        sha256,
        size_bytes: downloaded.bytes.length,
        file_count: archive.entries.length,
        grader_files: [...new Set([...manifest.graderFiles, ...analysis.hiddenPaths])],
        test_files: manifest.testFiles,
        solution_files: analysis.solutionPaths,
        run_spec: runSpec,
      });
      if (artifactError) throw new Error(artifactError.message);
      result.stored += 1;
      console.log(`programming: stored "${analysis.title || bundle.name}" (${manifest.format}, ${ready ? "ready" : "needs review"})`);
    } catch (error) {
      result.warnings.push(`Couldn't store the code "${bundle.name}": ${error instanceof Error ? error.message : error}`);
    }
  });
  return result;
}
