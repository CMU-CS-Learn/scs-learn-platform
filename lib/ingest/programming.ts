import { createHash } from "node:crypto";
import type { ContentBlock } from "@/lib/ingest/ai";
import { structuredCall } from "@/lib/ingest/ai";
import { readArchive, zipFiles, ARCHIVE_EXTENSIONS, type ArchiveEntry } from "@/lib/ingest/code/archive";
import { detectGrader, type GraderManifest, type RubricAssignment } from "@/lib/ingest/code/detect";
import { missingDataFiles, TRUSTED_TEST_HELPER, trustedTestCommands } from "@/lib/ingest/code/embedded-tests";
import { autogradedScoring } from "@/lib/ingest/code/scoring";
import { Groups, matchByName } from "@/lib/ingest/code/match";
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
//
// One assignment's code is often spread over several links: the starter repo
// on GitHub, the grader in a Drive folder, the handout on the course site. So
// bundles are read first, then matched into assignments - by shared handout,
// then by the assignment's name ("Individual Assignment 4" = "i4"), then by AI
// for graders still unplaced - including assignments and lessons an earlier
// import already created. Each group is stored as one assignment.

const BUCKET = "course-private";
const MAX_BUNDLES = 60;
const BUNDLE_CONCURRENCY = 3;
const DEFAULT_SUBMISSION_BYTES = 20 * 1024 * 1024;
/** Text of key files shown to the AI: READMEs, grader configs, a few tests. */
const MAX_KEY_FILE_CHARS = 4000;
const MAX_KEY_FILES_CHARS = 30_000;
const MAX_TREE_PATHS = 400;

export type ProgrammingImportResult = {
  stored: number;
  /** Bundles (a grader, a starter) added to an assignment that was already stored. */
  attachedToExisting?: number;
  skippedExisting: number;
  notAssignments: number;
  warnings: string[];
};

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
 * A rubric grader's reading of one assignment, straight from its config (no
 * AI): its checks and points, and the command that grades one repository.
 */
function rubricAnalysis(bundle: CodeBundle, manifest: GraderManifest, assignment: RubricAssignment, usesModel: boolean): Analysis {
  const checksTotal = assignment.problems.reduce((n, p) => n + (p.maxScore ?? 0), 0);
  const total = assignment.totalPoints ?? (checksTotal || null);
  const entrypoint = manifest.config.entrypoint;
  const python = (manifest.languages.py ?? 0) > 0;
  const notes = [
    "A rubric grader: its scores are drafts for course staff to review before students see them, not final autograded scores.",
    total !== null && checksTotal < total
      ? `Its checks cover ${checksTotal} of ${total} points. The other ${total - checksTotal} (graded by course staff, e.g. office hours) were left out of the total, so learners aren't marked down for points nobody can grade.`
      : null,
    entrypoint ? null : "How to run the grader wasn't found; set the grading command.",
    usesModel ? "It calls an AI model, so grading needs network access and an API key." : null,
  ].filter((n): n is string => Boolean(n));
  return {
    role: "autograder",
    notAssignmentReason: "",
    title: assignment.name,
    writeupFileId: null,
    language: python ? "py" : (Object.entries(manifest.languages).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null),
    summary: `${assignment.problems.length} rubric checks (${checksTotal} points) graded from the student's repository by "${bundle.name}".`,
    submissionFiles: [],
    acceptedExtensions: [],
    // It grades a repository at a commit, which students hand in as a link.
    isLinkSubmission: true,
    hiddenPaths: [],
    solutionPaths: [],
    handoutArchivePath: null,
    runSpec: {
      image: python ? "python:3.12-slim" : "node:20-slim",
      setup: python ? ["pip install ."] : ["npm install"],
      workdir: null,
      submissionDestination: "/submission",
      commands: entrypoint ? [{ name: assignment.key, run: `${entrypoint} --assignment ${assignment.key} --repo-path /submission`, points: checksTotal || null }] : [],
      resultFormat: "rubric_report",
      timeoutSeconds: 1800,
      needsNetwork: usesModel,
    },
    // Only what the checks grade: staff-graded points would be a permanent loss without staff.
    points: checksTotal || total,
    scoreCategories: assignment.problems,
    maxSubmissions: null,
    confidence: "high",
    reviewNotes: notes,
  };
}

/** Whether a grader's dependencies include an AI model client. */
async function callsAiModel(entries: ArchiveEntry[]): Promise<boolean> {
  const manifests = entries.filter((e) => /(^|\/)(pyproject\.toml|requirements\.txt|package\.json)$/.test(e.path) && e.size < 256 * 1024);
  for (const entry of manifests) {
    if (/\b(litellm|anthropic|openai|langchain|google-generativeai)\b/i.test((await entry.read()).toString("utf-8"))) return true;
  }
  return false;
}

/**
 * The run spec, from the grader's own format where there is one (no AI
 * guessing), else the AI's proposal. Paths are inside the container.
 */
export function buildRunSpec(
  manifest: GraderManifest,
  analysis: Analysis,
  primarySubmission: string | null,
  /** The instructor's version of the submitted file, when it carries its own tests (15-110 style). */
  embeddedTests?: { path: string; source: string } | null
): RunSpec {
  const proposed = analysis.runSpec;
  if (manifest.format === "rubric") return { ...proposed, workdir: "/grader" };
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
  if (manifest.format === "tests" && embeddedTests && /\.py$/.test(embeddedTests.path)) {
    // Tests live in the file students submit: run them from the instructor's copy instead.
    const trusted = trustedTestCommands(embeddedTests.path, embeddedTests.source, proposed.commands, analysis.scoreCategories);
    return {
      image: proposed.image || "python:3.12-slim",
      setup: [...proposed.setup, ...trusted.setup],
      workdir: "/grader",
      submissionDestination: embeddedTests.path,
      commands: trusted.commands,
      resultFormat: "test_commands",
      timeoutSeconds: Math.min(Math.max(proposed.timeoutSeconds || 300, 30), 1800),
      needsNetwork: proposed.needsNetwork,
      helpers: [TRUSTED_TEST_HELPER],
    };
  }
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
  const { data, error } = await supabase.from("programming_assignments").select("source_ref, details").eq("course_id", courseId);
  if (error) {
    throw new Error(
      /relation .* does not exist|could not find the table/i.test(error.message)
        ? "Programming assignments need the database update in supabase/migrations/add-programming-assignments.sql."
        : error.message
    );
  }
  return new Set((data ?? []).flatMap((r) => [r.source_ref as string, ...((r.details as AssignmentDetails | null)?.sourceRefs ?? [])]));
}

/**
 * The lesson that is an assignment's handout becomes a "programming" lesson
 * (handout + submission box). Only when the handout is the lesson's own file
 * - a lecture that merely holds it among other files stays as it is - and
 * never over a quiz or an LTI/Cogniterra activity.
 */
async function makeProgrammingLesson(lessonId: string, writeupRef: string | null): Promise<string | null> {
  const supabase = createServiceClient();
  const { data: lesson } = await supabase.from("lessons").select("type, source_drive_file_id").eq("id", lessonId).maybeSingle();
  // writeupRef null: the assignment was matched to the lesson as a whole (by name), not through one of its files.
  if (!lesson || (writeupRef !== null && lesson.source_drive_file_id !== writeupRef) || !["lesson", "external"].includes(lesson.type as string)) return null;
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

/** One assignment's worth of code read from one bundle (a rubric grader yields one per assignment it grades). */
type Found = {
  bundle: CodeBundle;
  /** What a re-import recognizes: the bundle id, plus "#<key>" for one assignment of a rubric grader. */
  sourceRef: string;
  bytes: Buffer;
  fileName: string;
  archive: NonNullable<Awaited<ReturnType<typeof readArchive>>>;
  manifest: GraderManifest;
  analysis: Analysis;
  rubric: RubricAssignment | null;
  writeupId: string | null;
  lessonId: string | null;
  /** How it was matched to its assignment, for the instructor's review. */
  matchNotes: string[];
};

type CourseLesson = { id: string; title: string; type: string; sourceRef: string | null };
type StoredAssignment = { id: string; title: string; lessonId: string | null };

const GRADER_RANK: Record<string, number> = { autolab: 3, gradescope: 3, github_classroom: 3, rubric: 3, tests: 1, none: 0 };

/** How good a grader a bundle is: a real grader format beats a test suite beats nothing; a solution isn't one. */
function graderRank(format: string, role: string | undefined): number {
  return (GRADER_RANK[format] ?? 0) + (role === "solution" ? -2 : role === "autograder" || role === "starter_and_autograder" ? 0.5 : 0);
}

const isStarter = (f: Found) => f.analysis.role === "starter_code" || f.analysis.role === "starter_and_autograder";
const describe = (f: Found) => (f.rubric ? `"${f.rubric.key}" of ${f.bundle.context}` : f.bundle.context);
const matchTexts = (f: Found) => [f.analysis.title, f.bundle.name, ...(f.rubric ? [f.rubric.name, f.rubric.key] : [])].filter(Boolean);

async function courseTargets(courseId: string): Promise<{ lessons: CourseLesson[]; assignments: StoredAssignment[] }> {
  const supabase = createServiceClient();
  const { data: units } = await supabase.from("units").select("id").eq("course_id", courseId);
  const unitIds = (units ?? []).map((u) => u.id as string);
  const { data: lessons } = unitIds.length
    ? await supabase.from("lessons").select("id, title, type, source_drive_file_id").in("unit_id", unitIds)
    : { data: [] };
  const { data: assignments } = await supabase.from("programming_assignments").select("id, title, lesson_id").eq("course_id", courseId);
  return {
    lessons: (lessons ?? []).map((l) => ({ id: l.id as string, title: (l.title as string) ?? "", type: l.type as string, sourceRef: (l.source_drive_file_id as string | null) ?? null })),
    assignments: (assignments ?? []).map((a) => ({ id: a.id as string, title: (a.title as string) ?? "", lessonId: (a.lesson_id as string | null) ?? null })),
  };
}

const AI_MATCH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["matches"],
  properties: {
    matches: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["item", "candidate", "confidence"],
        properties: {
          item: { type: "number" },
          candidate: { type: ["string", "null"] },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
        },
      },
    },
  },
};

/** Last resort for graders no handout or name placed: one AI call pairing each with an assignment lesson, or none. */
async function matchWithAi(
  ctx: ImportContext,
  items: { index: number; found: Found }[],
  candidates: { id: string; title: string }[]
): Promise<Map<number, string>> {
  const matched = new Map<number, string>();
  if (items.length === 0 || candidates.length === 0) return matched;
  const text = `These code bundles from "${ctx.course.title}" are graders or solutions that weren't matched to an assignment by handout or name. For each, pick the course item (lesson or stored assignment) it grades, or null when none clearly fits. Don't guess: "high" only when the bundle's own name, title or summary identifies that assignment.

Bundles:
${items.map(({ index, found }) => `${index}. "${found.analysis.title || found.bundle.name}" (${describe(found)}): ${found.analysis.summary}`).join("\n")}

Course items (id: title):
${candidates.slice(0, 400).map((c) => `${c.id}: ${c.title}`).join("\n")}`;
  const result = await structuredCall<{ matches: { item: number; candidate: string | null; confidence: "high" | "medium" | "low" }[] }>({
    label: "programming-match",
    maxTokens: 4000,
    timeoutMs: 2 * 60 * 1000,
    schema: AI_MATCH_SCHEMA,
    content: [{ type: "text", text }],
  }).catch((error) => {
    console.warn("programming: AI matching failed:", error);
    return null;
  });
  const valid = new Set(candidates.map((c) => c.id));
  for (const m of result?.matches ?? []) {
    if (m.candidate && valid.has(m.candidate) && m.confidence !== "low" && items.some((i) => i.index === m.item)) matched.set(m.item, m.candidate);
  }
  return matched;
}

export async function importProgrammingAssignments(input: {
  ctx: ImportContext;
  courseId: string;
  bundles: CodeBundle[];
  filesById: Map<string, SourceFile>;
  stagedById: Map<string, StagedFile>;
  skipAi: boolean;
}): Promise<ProgrammingImportResult> {
  const result: ProgrammingImportResult = { stored: 0, attachedToExisting: 0, skippedExisting: 0, notAssignments: 0, warnings: [] };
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

  // 1. Read every bundle.
  const found: Found[] = [];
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
      const base = { bundle, bytes: downloaded.bytes, fileName: downloaded.fileName, archive, manifest, matchNotes: [] as string[] };

      // A rubric grader grades several assignments: one per assignment config, each matched on its own.
      if (manifest.format === "rubric") {
        const usesModel = await callsAiModel(archive.entries);
        for (const assignment of manifest.config.assignments ?? []) {
          const sourceRef = `${bundle.id}#${assignment.key}`;
          if (existing.has(sourceRef)) {
            result.skippedExisting += 1;
            continue;
          }
          // Each assignment gets its own notes array; spreading base alone would share one between them.
          found.push({ ...base, matchNotes: [], sourceRef, analysis: rubricAnalysis(bundle, manifest, assignment, usesModel), rubric: assignment, writeupId: null, lessonId: null });
        }
        return;
      }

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
      found.push({ ...base, sourceRef: bundle.id, analysis, rubric: null, writeupId, lessonId });
    } catch (error) {
      result.warnings.push(`Couldn't read the code "${bundle.name}": ${error instanceof Error ? error.message : error}`);
    }
  });
  if (found.length === 0) return result;

  // 2. Match bundles into assignments, across links and with what earlier imports stored.
  const { lessons, assignments } = await courseTargets(input.courseId);
  const lessonTitle = new Map(lessons.map((l) => [l.id, l.title]));
  const assignmentById = new Map(assignments.map((a) => [a.id, a]));
  const groups = new Groups();
  found.forEach((f, i) => {
    groups.find(`f:${i}`);
    if (f.lessonId) groups.union(`f:${i}`, `l:${f.lessonId}`);
  });
  for (const a of assignments) if (a.lessonId) groups.union(`a:${a.id}`, `l:${a.lessonId}`);

  const targetTitle = (id: string) =>
    id.startsWith("l:") ? lessonTitle.get(id.slice(2)) : id.startsWith("a:") ? assignmentById.get(id.slice(2))?.title : found[Number(id.slice(2))]?.analysis.title;
  const courseCandidates = [
    ...lessons.filter((l) => l.type !== "quiz").map((l) => ({ id: `l:${l.id}`, texts: [l.title] })),
    ...assignments.filter((a) => !a.lessonId).map((a) => ({ id: `a:${a.id}`, texts: [a.title] })),
  ];
  const unplaced: { index: number; found: Found }[] = [];
  found.forEach((f, i) => {
    if (f.lessonId) return;
    const loose = found.flatMap((o, j) => (j !== i && !o.lessonId ? [{ id: `f:${j}`, texts: matchTexts(o) }] : []));
    // The course's own lessons and stored assignments first; another unplaced bundle only when neither names it.
    const hit = matchByName(matchTexts(f), courseCandidates) ?? matchByName(matchTexts(f), loose);
    if (hit) {
      groups.union(`f:${i}`, hit.id);
      f.matchNotes.push(`${describe(f)} was matched to "${targetTitle(hit.id)}" by its name (${hit.key}).`);
    } else if (f.analysis.role === "autograder" || f.analysis.role === "solution") {
      unplaced.push({ index: i, found: f });
    }
  });
  if (!input.skipAi && unplaced.length > 0) {
    const aiCandidates = [
      ...lessons.filter((l) => l.type !== "quiz").map((l) => ({ id: `l:${l.id}`, title: l.title })),
      ...assignments.filter((a) => !a.lessonId).map((a) => ({ id: `a:${a.id}`, title: a.title })),
    ];
    for (const [index, candidate] of await matchWithAi(input.ctx, unplaced, aiCandidates)) {
      groups.union(`f:${index}`, candidate);
      found[index]!.matchNotes.push(`${describe(found[index]!)} was matched to "${targetTitle(candidate)}" by AI; check that it's the right assignment.`);
    }
  }

  // 3. Store each group as one assignment.
  const uploaded = new Map<string, { path: string; sha256: string }>();
  const storeArchive = async (f: Found) => {
    const sha256 = createHash("sha256").update(f.bytes).digest("hex");
    const known = uploaded.get(sha256);
    if (known) return known;
    const ext = f.archive.format === "zip" ? "zip" : f.fileName.match(/\.(tar\.gz|tgz|tar)$/i)?.[1]?.toLowerCase() ?? "tar";
    const stored = { path: `programming/${input.courseId}/${sha256.slice(0, 16)}/bundle.${ext}`, sha256 };
    await upload(stored.path, f.bytes, f.archive.format === "zip" ? "application/zip" : "application/x-tar");
    uploaded.set(sha256, stored);
    return stored;
  };
  const artifactRow = async (f: Found, runSpec: RunSpec) => {
    const stored = await storeArchive(f);
    return {
      format: f.manifest.format,
      storage_path: stored.path,
      archive_format: f.archive.format,
      sha256: stored.sha256,
      size_bytes: f.bytes.length,
      file_count: f.archive.entries.length,
      grader_files: [...new Set([...f.manifest.graderFiles, ...f.analysis.hiddenPaths])],
      test_files: f.manifest.testFiles,
      solution_files: f.analysis.solutionPaths,
      run_spec: runSpec,
    };
  };
  const storeStarter = async (f: Found) => {
    const starter = await buildStarter(f.archive.entries, f.analysis, f.manifest);
    if (!starter) return null;
    const path = `programming/${input.courseId}/${(await storeArchive(f)).sha256.slice(0, 16)}/starter.zip`;
    await upload(path, starter.bytes, "application/zip");
    return { path, count: starter.count };
  };
  const submissionFor = (grader: Found, lead: Found): SubmissionSpec => {
    // A rubric grader reads the student's repository; otherwise the starter says what students hand in.
    const a = grader.manifest.format === "rubric" ? grader.analysis : lead.analysis;
    return {
      files: a.submissionFiles.filter((f) => f.path.trim()),
      acceptedExtensions: a.acceptedExtensions.map((e) => (e.startsWith(".") ? e : `.${e}`)),
      maxBytes: DEFAULT_SUBMISSION_BYTES,
      maxSubmissions: grader.manifest.config.maxSubmissions ?? grader.analysis.maxSubmissions ?? lead.analysis.maxSubmissions ?? null,
      isLinkSubmission: a.isLinkSubmission,
    };
  };

  for (const members of groups.components((id) => id.startsWith("f:"))) {
    const items = members.filter((m) => m.startsWith("f:")).map((m) => found[Number(m.slice(2))]!);
    const label = items.map((f) => f.analysis.title || f.bundle.name).join(" + ");
    try {
      const lessonId = items.find((f) => f.lessonId)?.lessonId ?? members.find((m) => m.startsWith("l:"))?.slice(2) ?? null;
      const assignmentId = members.find((m) => m.startsWith("a:"))?.slice(2) ?? null;
      const grader = [...items].sort((x, y) => graderRank(y.manifest.format, y.analysis.role) - graderRank(x.manifest.format, x.analysis.role))[0]!;
      const starterItem = items.filter(isStarter).sort((x, y) => Number(Boolean(y.lessonId)) - Number(Boolean(x.lessonId)))[0] ?? null;
      const lead = starterItem ?? grader;
      const writeupItem = items.find((f) => f.writeupId && f.lessonId === lessonId) ?? null;
      const submission = submissionFor(grader, lead);
      const embedded = await embeddedTestsFor(grader, submission);
      const runSpec = buildRunSpec(grader.manifest, grader.analysis, submission.files[0]?.path ?? null, embedded);
      const matchNotes = items.flatMap((f) => f.matchNotes);
      const extraGraders = items.filter((f) => f !== grader && graderRank(f.manifest.format, f.analysis.role) >= 3);
      const groupNotes = [
        ...matchNotes,
        ...extraGraders.map((f) => `Another grader was found in ${describe(f)}; ${describe(grader)} is the one stored.`),
      ];
      const reviewNotes = [...new Set([...reviewNotesFor(grader.manifest, grader.analysis, runSpec, lessonId, submission), ...(lead !== grader ? lead.analysis.reviewNotes : []), ...groupNotes])];
      const ready =
        (grader.manifest.format === "autolab" || grader.manifest.format === "gradescope" || grader.manifest.format === "github_classroom") &&
        grader.analysis.confidence === "high" &&
        lessonId !== null &&
        !runSpec.needsNetwork &&
        !submission.isLinkSubmission &&
        groupNotes.length === 0;
      const sourceRefs = items.map((f) => f.sourceRef);
      const gradingNotes = [
        ...(embedded && runSpec.helpers?.includes(TRUSTED_TEST_HELPER)
          ? [
              `The tests in ${embedded.path} run from the instructor's copy, so a student editing them changes nothing.`,
              ...trustedTestCommands(embedded.path, embedded.source, grader.analysis.runSpec.commands, grader.analysis.scoreCategories).notes,
            ]
          : []),
      ];
      let scoreCategories = grader.manifest.config.problems?.length
        ? grader.manifest.config.problems
        : grader.analysis.scoreCategories.length
          ? grader.analysis.scoreCategories
          : lead.analysis.scoreCategories;
      const missingData = await missingDataFor(grader);
      if (missingData.length > 0) {
        gradingNotes.push(
          `The tests read ${missingData.join(", ")}, which ${missingData.length === 1 ? "isn't" : "aren't"} in the code that was imported, so the tests that use ${missingData.length === 1 ? "it" : "them"} fail for everyone. Add ${missingData.length === 1 ? "the file" : "the files"} to the grader before turning on grading.`
        );
      }
      let points = grader.manifest.points ?? grader.analysis.points ?? lead.analysis.points;
      // Learners are scored only on what's autograded; staff-graded parts are left out of the total.
      const scoring = autogradedScoring({ resultFormat: runSpec.resultFormat, commands: runSpec.commands, categories: scoreCategories, points });
      scoreCategories = scoring.categories;
      points = scoring.points;
      if (scoring.note) gradingNotes.push(scoring.note);
      reviewNotes.push(...gradingNotes.filter((n) => !reviewNotes.includes(n)));
      const role: AssignmentDetails["role"] =
        starterItem && grader !== starterItem && graderRank(grader.manifest.format, grader.analysis.role) >= 1
          ? "starter_and_autograder"
          : (lead.analysis.role as AssignmentDetails["role"]);

      if (!assignmentId) {
        const starter = starterItem ? await storeStarter(starterItem) : null;
        const details: AssignmentDetails = {
          role,
          summary: lead.analysis.summary,
          confidence: items.some((f) => f.analysis.confidence === "low") ? "low" : items.some((f) => f.analysis.confidence === "medium") ? "medium" : "high",
          foundAt: items.map(describe).join(" + "),
          commitSha: lead.bundle.repo?.commitSha ?? null,
          sourceRefs,
          matchNotes,
        };
        const { data: assignment, error } = await supabase
          .from("programming_assignments")
          .insert({
            course_id: input.courseId,
            lesson_id: lessonId,
            title: lead.analysis.title || (lessonId ? lessonTitle.get(lessonId) : null) || lead.bundle.name,
            source_ref: lead.sourceRef,
            source_url: lead.bundle.url,
            writeup_source_ref: writeupItem?.writeupId ?? null,
            language: lead.analysis.language ?? grader.analysis.language,
            submission,
            points,
            score_categories: scoreCategories,
            starter_storage_path: starter?.path ?? null,
            starter_file_count: starter?.count ?? null,
            status: ready ? "ready" : "needs_review",
            review_notes: ready ? [] : reviewNotes,
            details,
          })
          .select("id")
          .single();
        if (error || !assignment) throw new Error(error?.message ?? "insert failed");
        const { error: artifactError } = await supabase.from("autograder_artifacts").insert({ assignment_id: assignment.id, ...(await artifactRow(grader, runSpec)) });
        if (artifactError) {
          // Don't leave an assignment without its grader: its source refs would make the next import skip it.
          await supabase.from("programming_assignments").delete().eq("id", assignment.id);
          throw new Error(formatProblem(artifactError.message));
        }
        result.stored += 1;
        console.log(`programming: stored "${label}" (${grader.manifest.format}, ${ready ? "ready" : "needs review"})`);
      } else {
        // Add to what an earlier import stored: a missing starter, a better grader, the lesson.
        const { data: row, error: loadError } = await supabase
          .from("programming_assignments")
          .select("id, source_ref, lesson_id, starter_storage_path, submission, points, score_categories, review_notes, details, autograder_artifacts(id, format)")
          .eq("id", assignmentId)
          .single();
        if (loadError || !row) throw new Error(loadError?.message ?? "assignment not found");
        const details = (row.details ?? {}) as AssignmentDetails;
        const current = ((row.autograder_artifacts ?? []) as { id: string; format: string }[])[0] ?? null;
        const update: Record<string, unknown> = {};
        if (!row.lesson_id && lessonId) update.lesson_id = lessonId;
        if (!row.starter_storage_path && starterItem) {
          const starter = await storeStarter(starterItem);
          if (starter) Object.assign(update, { starter_storage_path: starter.path, starter_file_count: starter.count });
        }
        const replaceGrader = !current || graderRank(grader.manifest.format, grader.analysis.role) > graderRank(current.format, details.role);
        const notes = [...matchNotes];
        if (replaceGrader) {
          const artifact = await artifactRow(grader, runSpec);
          const { error: artifactError } = current
            ? await supabase.from("autograder_artifacts").update(artifact).eq("id", current.id)
            : await supabase.from("autograder_artifacts").insert({ assignment_id: assignmentId, ...artifact });
          if (artifactError) throw new Error(formatProblem(artifactError.message));
          const kept = row.submission as SubmissionSpec;
          Object.assign(update, {
            points: points ?? row.points,
            score_categories: scoreCategories.length ? scoreCategories : row.score_categories,
            submission: grader.manifest.format === "rubric" ? { ...kept, isLinkSubmission: true } : kept,
            status: "needs_review",
          });
          notes.push(`The grader from ${describe(grader)} was added by a later import.`);
        } else if (graderRank(grader.manifest.format, grader.analysis.role) >= 3) {
          notes.push(`Another grader was found in ${describe(grader)}; the one already stored was kept.`);
        }
        const reviewed = [...new Set([...((row.review_notes as string[] | null) ?? []), ...(replaceGrader ? reviewNotes : []), ...notes])];
        Object.assign(update, {
          review_notes: reviewed,
          details: {
            ...details,
            role: replaceGrader && row.starter_storage_path ? "starter_and_autograder" : details.role,
            sourceRefs: [...new Set([...(details.sourceRefs ?? [row.source_ref as string]), ...sourceRefs])],
            matchNotes: [...new Set([...(details.matchNotes ?? []), ...notes])],
          } satisfies AssignmentDetails,
        });
        const { error } = await supabase.from("programming_assignments").update(update).eq("id", assignmentId);
        if (error) throw new Error(error.message);
        result.attachedToExisting = (result.attachedToExisting ?? 0) + items.length;
        console.log(`programming: added "${label}" to a stored assignment${replaceGrader ? " (new grader)" : ""}`);
      }
      // The lesson becomes the assignment's programming lesson (handout + submission box; links are fine).
      if (lessonId) {
        const retypeProblem = await makeProgrammingLesson(lessonId, writeupItem?.writeupId ?? null);
        if (retypeProblem && !result.warnings.includes(retypeProblem)) result.warnings.push(retypeProblem);
      }
    } catch (error) {
      result.warnings.push(`Couldn't store the code "${label}": ${error instanceof Error ? error.message : error}`);
    }
  }
  return result;
}

/**
 * The instructor's version of the file students submit, when that file holds
 * its own tests (15-110 style), so grading can run the tests from it.
 */
async function embeddedTestsFor(grader: Found, submission: SubmissionSpec): Promise<{ path: string; source: string } | null> {
  if (grader.manifest.format !== "tests") return null;
  const submitted = new Set(submission.files.map((f) => f.path.replace(/^.*\//, "")));
  const entry = grader.archive.entries.find(
    (e) => grader.manifest.testFiles.includes(e.path) && e.path.endsWith(".py") && submitted.has(e.path.replace(/^.*\//, ""))
  );
  if (!entry || entry.size > 1024 * 1024) return null;
  return { path: entry.path, source: (await entry.read()).toString("utf-8") };
}

/** Data files a "tests" grader's tests read but its bundle doesn't include. */
async function missingDataFor(grader: Found): Promise<string[]> {
  if (grader.manifest.format !== "tests") return [];
  const sources = await Promise.all(
    grader.archive.entries
      .filter((e) => grader.manifest.testFiles.includes(e.path) && e.size < 1024 * 1024)
      .map(async (e) => ({ path: e.path, text: (await e.read()).toString("utf-8") }))
  );
  return missingDataFiles(sources, grader.archive.entries.map((e) => e.path));
}

/** A clearer message when the database predates the rubric grader format. */
function formatProblem(message: string): string {
  return /autograder_artifacts_format_check/.test(message)
    ? "Rubric graders need the database update in supabase/migrations/add-rubric-grader-format.sql; run it and import again."
    : message;
}
