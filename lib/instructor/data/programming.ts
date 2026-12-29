"use server";

import { createHash, randomUUID } from "node:crypto";
import { readArchive, zipFiles } from "@/lib/ingest/code/archive";
import { TRUSTED_TEST_HELPER } from "@/lib/ingest/code/embedded-tests";
import { requireCourseInstructor } from "@/lib/instructor/data/current-instructor";
import { courseEngineName, defaultEngineName, ENGINE_OPTIONS, type EngineName } from "@/lib/programming/engines";
import { gradeOnce, type TestRunResult } from "@/lib/programming/grade-once";
import { downloadGraderArchive, getGraderArchiveUrl, getStarterDownloadUrl } from "@/lib/programming/load";
import { STUDENT_VISIBLE_COLUMNS, toStudentView } from "@/lib/programming/student-view";
import type { GraderFormat, ResultFormat, RunSpec, SubmissionSpec } from "@/lib/programming/types";
import type { ProgrammingAssignmentStatus } from "@/lib/student/types";
import { createServiceClient } from "@/lib/supabase/service";

const BUCKET = "course-private";

export type InstructorProgrammingView = {
  /** Exactly what students see. */
  student: ProgrammingAssignmentStatus;
  status: "ready" | "needs_review";
  reviewNotes: string[];
  sourceUrl: string | null;
  grader: {
    format: GraderFormat;
    fileCount: number;
    graderFiles: string[];
    testFiles: string[];
    runSpec: RunSpec;
  } | null;
};

const ARTIFACT_COLUMNS = "id, format, file_count, grader_files, test_files, solution_files, run_spec, storage_path";

type ArtifactRow = {
  id: string;
  format: GraderFormat;
  file_count: number;
  grader_files: string[];
  test_files: string[];
  solution_files: string[];
  run_spec: RunSpec;
  storage_path: string;
};

/** The assignment's lesson must be in this course; anything else reads as "no assignment". */
async function assignmentRowForLesson(courseCode: string, lessonId: string) {
  await requireCourseInstructor(courseCode);
  const supabase = createServiceClient();
  const { data: lesson } = await supabase.from("lessons").select("units(courses(code))").eq("id", lessonId).maybeSingle();
  const code = (lesson as { units?: { courses?: { code?: string } } } | null)?.units?.courses?.code;
  if (code !== courseCode) return null;
  const { data } = await supabase
    .from("programming_assignments")
    .select(`${STUDENT_VISIBLE_COLUMNS}, course_id, review_notes, source_url, autograder_artifacts(${ARTIFACT_COLUMNS})`)
    .eq("lesson_id", lessonId)
    .maybeSingle();
  return data;
}

async function requireAssignment(courseCode: string, lessonId: string) {
  const row = await assignmentRowForLesson(courseCode, lessonId);
  if (!row) throw new Error("This lesson has no programming assignment.");
  const artifact = (row.autograder_artifacts as ArtifactRow[] | null)?.[0];
  if (!artifact) throw new Error("No files are stored for this assignment.");
  return { row, artifact };
}

/** A lesson's programming assignment as the editor shows it, or null if none is linked. */
export async function getProgrammingAssignmentForEditor(courseCode: string, lessonId: string): Promise<InstructorProgrammingView | null> {
  const row = await assignmentRowForLesson(courseCode, lessonId).catch(() => null);
  if (!row) return null;
  const artifact = (row.autograder_artifacts as ArtifactRow[] | null)?.[0];
  return {
    student: toStudentView(row),
    status: row.status as InstructorProgrammingView["status"],
    reviewNotes: (row.review_notes as string[] | null) ?? [],
    sourceUrl: (row.source_url as string | null) ?? null,
    grader: artifact
      ? {
          format: artifact.format,
          fileCount: artifact.file_count,
          graderFiles: artifact.grader_files ?? [],
          testFiles: artifact.test_files ?? [],
          runSpec: artifact.run_spec,
        }
      : null,
  };
}

/** Starter download for the instructor preview: works while the lesson is still a draft. */
export async function getStarterFilesLinkForEditor(courseCode: string, lessonId: string): Promise<string> {
  const row = await assignmentRowForLesson(courseCode, lessonId);
  const url = row ? await getStarterDownloadUrl(row.id as string) : null;
  if (!url) throw new Error("This assignment has no starter files.");
  return url;
}

// ---------------------------------------------------------------------------
// Test runs

export type { TestRunResult } from "@/lib/programming/grade-once";

/** An instructor's one-off test run of an assignment's grading. Saves nothing. */
export async function testRunForEditor(courseCode: string, lessonId: string, formData: FormData): Promise<TestRunResult> {
  try {
    const row = await assignmentRowForLesson(courseCode, lessonId);
    if (!row) return { ok: false, error: "This lesson has no programming assignment." };
    return await gradeOnce(row.id as string, formData);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "The test run failed." };
  }
}

// ---------------------------------------------------------------------------
// Grading engine (per course)

export type GradingEngineChoice = {
  /** The course's choice, or null for the server default. */
  selected: EngineName | null;
  /** What grading actually uses now. */
  effective: EngineName;
  serverDefault: EngineName;
  options: typeof ENGINE_OPTIONS;
  /** False until supabase/migrations/add-course-grading-engine.sql has run. */
  canSave: boolean;
};

async function courseIdForCode(courseCode: string): Promise<string> {
  await requireCourseInstructor(courseCode);
  const { data } = await createServiceClient().from("courses").select("id").eq("code", courseCode).maybeSingle();
  if (!data) throw new Error(`Course ${courseCode} not found.`);
  return data.id as string;
}

/** Which engine grades this course's programming assignments, for the Submit tab's switch. */
export async function getGradingEngineForEditor(courseCode: string): Promise<GradingEngineChoice> {
  const courseId = await courseIdForCode(courseCode);
  const { error } = await createServiceClient().from("courses").select("grading_engine").eq("id", courseId).maybeSingle();
  const selected = error ? null : await courseEngineName(courseId);
  const serverDefault = defaultEngineName();
  return { selected, effective: selected ?? serverDefault, serverDefault, options: ENGINE_OPTIONS, canSave: !error };
}

/** Switch the course's grading engine (null: back to the server default). */
export async function setGradingEngineForEditor(courseCode: string, engine: EngineName | null): Promise<GradingEngineChoice> {
  const courseId = await courseIdForCode(courseCode);
  const option = ENGINE_OPTIONS.find((o) => o.name === engine);
  if (engine !== null && !option) throw new Error("Unknown grading engine.");
  if (option && !option.available) throw new Error(`${option.label} isn't available yet.`);
  const { error } = await createServiceClient().from("courses").update({ grading_engine: engine }).eq("id", courseId);
  if (error) {
    throw new Error(
      /grading_engine/.test(error.message) ? "Run supabase/migrations/add-course-grading-engine.sql to save the grading engine." : error.message
    );
  }
  return getGradingEngineForEditor(courseCode);
}

// ---------------------------------------------------------------------------
// Stored files

/** Largest file shown in the editor's viewer; bigger ones are cut off. */
const VIEWER_MAX_BYTES = 200 * 1024;

/** Download link for everything stored: starter, tests and grader. */
export async function getGraderBundleLinkForEditor(courseCode: string, lessonId: string): Promise<string> {
  const { artifact } = await requireAssignment(courseCode, lessonId);
  return getGraderArchiveUrl(artifact.storage_path);
}

/** One file's text from the stored bundle (binary files and huge files are flagged, not shown). */
export async function readGraderBundleFileForEditor(
  courseCode: string,
  lessonId: string,
  path: string
): Promise<{ text: string | null; truncated: boolean; binary: boolean; size: number }> {
  const { artifact } = await requireAssignment(courseCode, lessonId);
  const archive = await readArchive(await downloadGraderArchive(artifact.storage_path));
  const entry = archive?.entries.find((e) => e.path === path);
  if (!entry) throw new Error(`${path} isn't in the stored bundle.`);
  const bytes = await entry.read();
  const head = bytes.subarray(0, VIEWER_MAX_BYTES);
  if (head.includes(0)) return { text: null, truncated: false, binary: true, size: bytes.length };
  return { text: head.toString("utf-8"), truncated: bytes.length > VIEWER_MAX_BYTES, binary: false, size: bytes.length };
}

/**
 * What a file is for:
 * - starter: students get it and edit it.
 * - visible_test: a test or grader file students also get (most course test files).
 * - hidden: grader or test file students never see.
 * - solution: a reference solution, never shown to students.
 */
export type GraderFileRole = "starter" | "visible_test" | "hidden" | "solution";

export type GraderFileListing = {
  files: { path: string; size: number; role: GraderFileRole }[];
  /**
   * False when students download a separate handout (an Autolab export's
   * handout archive) instead of a copy of these files; roles then don't change
   * what students get.
   */
  starterFromBundle: boolean;
};

async function starterPaths(starterPath: string | null): Promise<string[] | null> {
  if (!starterPath) return null;
  const { data } = await createServiceClient().storage.from(BUCKET).download(starterPath);
  if (!data) return null;
  const archive = await readArchive(Buffer.from(await data.arrayBuffer()));
  return archive ? archive.entries.map((e) => e.path) : null;
}

function rolesFor(paths: string[], starter: string[] | null, artifact: ArtifactRow): { roles: Map<string, GraderFileRole>; starterFromBundle: boolean } {
  const visible = new Set(starter ?? []);
  const starterFromBundle = starter === null || starter.length === 0 || paths.some((p) => visible.has(p));
  const solution = new Set(artifact.solution_files ?? []);
  const grading = new Set([...(artifact.grader_files ?? []), ...(artifact.test_files ?? [])]);
  const roles = new Map<string, GraderFileRole>();
  for (const path of paths) {
    const shown = starterFromBundle ? visible.has(path) : !grading.has(path);
    roles.set(path, solution.has(path) ? "solution" : grading.has(path) ? (shown ? "visible_test" : "hidden") : shown || starter === null ? "starter" : "hidden");
  }
  return { roles, starterFromBundle };
}

export async function listGraderFilesForEditor(courseCode: string, lessonId: string): Promise<GraderFileListing> {
  const { row, artifact } = await requireAssignment(courseCode, lessonId);
  const archive = await readArchive(await downloadGraderArchive(artifact.storage_path));
  if (!archive) throw new Error("The stored bundle couldn't be opened.");
  const paths = archive.entries.map((e) => e.path);
  const { roles, starterFromBundle } = rolesFor(paths, await starterPaths(row.starter_storage_path as string | null), artifact);
  return {
    files: archive.entries.map((e) => ({ path: e.path, size: e.size, role: roles.get(e.path)! })).sort((a, b) => a.path.localeCompare(b.path)),
    starterFromBundle,
  };
}

const MAX_UPLOADS = 300;

function cleanRelativePath(path: string): string | null {
  const parts = path.replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
  if (parts.length === 0 || parts.some((p) => p === "..")) return null;
  return parts.join("/");
}

/**
 * Signed upload slots for new files. The browser uploads straight to private
 * storage (no request-size limits), then saveGraderFilesForEditor folds them
 * into the bundle.
 */
export async function createGraderUploadSlotsForEditor(
  courseCode: string,
  lessonId: string,
  count: number
): Promise<{ path: string; token: string }[]> {
  const { row } = await requireAssignment(courseCode, lessonId);
  if (count < 1 || count > MAX_UPLOADS) throw new Error(`Upload between 1 and ${MAX_UPLOADS} files at a time.`);
  const storage = createServiceClient().storage.from(BUCKET);
  const batch = randomUUID();
  return Promise.all(
    Array.from({ length: count }, async (_, i) => {
      const path = `programming/${row.course_id}/uploads/${batch}/${i}`;
      const { data, error } = await storage.createSignedUploadUrl(path);
      if (error || !data) throw new Error(`Couldn't prepare an upload: ${error?.message ?? "no token"}`);
      return { path, token: data.token };
    })
  );
}

export type GraderFileChanges = {
  /** Files uploaded to slots from createGraderUploadSlotsForEditor. */
  uploads: { slotPath: string; relativePath: string; role: GraderFileRole; unzip: boolean }[];
  deletes: string[];
  /** New roles for files already stored. */
  roles: Record<string, GraderFileRole>;
};

/** Rebuilds the stored bundle (and the students' starter download) with the changes. */
export async function saveGraderFilesForEditor(courseCode: string, lessonId: string, changes: GraderFileChanges): Promise<GraderFileListing> {
  const { row, artifact } = await requireAssignment(courseCode, lessonId);
  const supabase = createServiceClient();
  const storage = supabase.storage.from(BUCKET);
  const slotPrefix = `programming/${row.course_id}/uploads/`;

  const archive = await readArchive(await downloadGraderArchive(artifact.storage_path));
  if (!archive) throw new Error("The stored bundle couldn't be opened.");
  const files = new Map<string, Buffer>();
  for (const entry of archive.entries) files.set(entry.path, await entry.read());
  const { roles, starterFromBundle } = rolesFor([...files.keys()], await starterPaths(row.starter_storage_path as string | null), artifact);

  for (const path of changes.deletes) {
    files.delete(path);
    roles.delete(path);
  }
  for (const [path, role] of Object.entries(changes.roles)) if (files.has(path)) roles.set(path, role);

  for (const upload of changes.uploads) {
    if (!upload.slotPath.startsWith(slotPrefix)) throw new Error("That upload isn't from this course.");
    const { data, error } = await storage.download(upload.slotPath);
    if (error || !data) throw new Error(`An upload didn't arrive (${upload.relativePath}). Try again.`);
    const bytes = Buffer.from(await data.arrayBuffer());
    const unpacked = upload.unzip ? await readArchive(bytes) : null;
    if (unpacked) {
      // A zip with everything in one top folder is unpacked without that folder.
      const top = new Set(unpacked.entries.map((e) => e.path.split("/")[0]));
      const strip = top.size === 1 && unpacked.entries.every((e) => e.path.includes("/")) ? `${[...top][0]}/` : "";
      for (const entry of unpacked.entries) {
        const path = cleanRelativePath(entry.path.slice(strip.length));
        if (!path) continue;
        files.set(path, await entry.read());
        roles.set(path, upload.role);
      }
    } else {
      const path = cleanRelativePath(upload.relativePath);
      if (!path) throw new Error(`"${upload.relativePath}" isn't a usable file name.`);
      files.set(path, bytes);
      roles.set(path, upload.role);
    }
  }

  const all = [...files.entries()].map(([path, bytes]) => ({ path, bytes }));
  const bundle = await zipFiles(all);
  const sha256 = createHash("sha256").update(bundle).digest("hex");
  const folder = artifact.storage_path.replace(/[^/]*$/, "");
  const stamp = Date.now();
  const bundlePath = `${folder}bundle-${stamp}.zip`;
  const { error: bundleError } = await storage.upload(bundlePath, bundle, { contentType: "application/zip", upsert: true });
  if (bundleError) throw new Error(`Couldn't store the files: ${bundleError.message}`);

  const pick = (...wanted: GraderFileRole[]) => all.map((f) => f.path).filter((p) => wanted.includes(roles.get(p) ?? "starter"));
  const grading = pick("visible_test", "hidden");

  let starterUpdate: Record<string, unknown> = {};
  const oldStarter = row.starter_storage_path as string | null;
  if (starterFromBundle) {
    const shown = new Set(pick("starter", "visible_test"));
    const starterFiles = all.filter((f) => shown.has(f.path));
    if (starterFiles.length > 0) {
      const starterPath = `${folder}starter-${stamp}.zip`;
      const { error } = await storage.upload(starterPath, await zipFiles(starterFiles), { contentType: "application/zip", upsert: true });
      if (error) throw new Error(`Couldn't store the starter files: ${error.message}`);
      starterUpdate = { starter_storage_path: starterPath, starter_file_count: starterFiles.length };
    } else {
      starterUpdate = { starter_storage_path: null, starter_file_count: null };
    }
  }

  const { error: artifactError } = await supabase
    .from("autograder_artifacts")
    .update({
      storage_path: bundlePath,
      archive_format: "zip",
      sha256,
      size_bytes: bundle.length,
      file_count: all.length,
      grader_files: grading,
      test_files: grading,
      solution_files: pick("solution"),
      format: artifact.format === "none" && grading.length > 0 ? "tests" : artifact.format,
    })
    .eq("id", artifact.id);
  if (artifactError) throw new Error(artifactError.message);
  const { error: assignmentError } = await supabase
    .from("programming_assignments")
    .update({ ...starterUpdate, updated_at: new Date().toISOString() })
    .eq("id", row.id as string);
  if (assignmentError) throw new Error(assignmentError.message);

  // Old copies and the upload slots are no longer referenced.
  const stale = [artifact.storage_path, ...(starterFromBundle && oldStarter ? [oldStarter] : []), ...changes.uploads.map((u) => u.slotPath)];
  await storage.remove(stale.filter((p) => p !== bundlePath && p !== starterUpdate.starter_storage_path));

  return {
    files: all.map((f) => ({ path: f.path, size: f.bytes.length, role: roles.get(f.path) ?? "starter" })).sort((a, b) => a.path.localeCompare(b.path)),
    starterFromBundle,
  };
}

// ---------------------------------------------------------------------------
// Settings and creating an assignment by hand

export type ProgrammingSettings = {
  runSpec: RunSpec;
  submission: SubmissionSpec;
  points: number | null;
  status: "ready" | "needs_review";
};

const RESULT_FORMATS: ResultFormat[] = ["autolab_scores_line", "gradescope_results_json", "test_commands", "test_summary", "rubric_report"];

function cleanSettings(settings: ProgrammingSettings): ProgrammingSettings {
  const r = settings.runSpec;
  const s = settings.submission;
  const lines = (list: string[]) => list.map((x) => x.trim()).filter(Boolean);
  const whole = (n: unknown, fallback: number) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : fallback);
  return {
    runSpec: {
      image: r.image.trim(),
      setup: lines(r.setup),
      workdir: r.workdir.trim() || "/grader",
      submissionDestination: r.submissionDestination.trim() || ".",
      commands: r.commands
        .map((c) => ({ name: c.name.trim(), run: c.run.trim(), points: typeof c.points === "number" && Number.isFinite(c.points) ? c.points : null }))
        .filter((c) => c.run),
      resultFormat: RESULT_FORMATS.includes(r.resultFormat) ? r.resultFormat : "test_commands",
      timeoutSeconds: Math.min(whole(r.timeoutSeconds, 300), 3600),
      needsNetwork: Boolean(r.needsNetwork),
      // Only helpers the platform ships (lib/programming/runners/).
      ...(r.helpers?.length ? { helpers: r.helpers.filter((h) => h === TRUSTED_TEST_HELPER) } : {}),
    },
    submission: {
      files: s.files.map((f) => ({ path: f.path.trim(), required: Boolean(f.required) })).filter((f) => f.path),
      acceptedExtensions: lines(s.acceptedExtensions).map((e) => (e.startsWith(".") ? e : `.${e}`)),
      maxBytes: whole(s.maxBytes, 20 * 1024 * 1024),
      maxSubmissions: s.maxSubmissions === null ? null : whole(s.maxSubmissions, 1),
      isLinkSubmission: Boolean(s.isLinkSubmission),
    },
    points: typeof settings.points === "number" && Number.isFinite(settings.points) && settings.points >= 0 ? settings.points : null,
    status: settings.status === "ready" ? "ready" : "needs_review",
  };
}

export async function saveProgrammingSettingsForEditor(courseCode: string, lessonId: string, settings: ProgrammingSettings): Promise<void> {
  const { row, artifact } = await requireAssignment(courseCode, lessonId);
  const clean = cleanSettings(settings);
  if (clean.status === "ready" && clean.runSpec.commands.length === 0) throw new Error("Add at least one grading command before marking it ready.");
  const supabase = createServiceClient();
  const { error } = await supabase
    .from("programming_assignments")
    .update({
      submission: clean.submission,
      points: clean.points,
      status: clean.status,
      // Marking it ready is the instructor signing off on the import's notes.
      ...(clean.status === "ready" ? { review_notes: [] } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", row.id as string);
  if (error) throw new Error(error.message);
  const { error: artifactError } = await supabase.from("autograder_artifacts").update({ run_spec: clean.runSpec }).eq("id", artifact.id);
  if (artifactError) throw new Error(artifactError.message);
}

/** Makes a lesson a programming assignment with no imported code: an empty bundle to upload into. */
export async function createProgrammingAssignmentForEditor(courseCode: string, lessonId: string): Promise<void> {
  await requireCourseInstructor(courseCode);
  const supabase = createServiceClient();
  const { data: lesson } = await supabase.from("lessons").select("title, units(course_id, courses(code))").eq("id", lessonId).maybeSingle();
  const unit = (lesson as { units?: { course_id?: string; courses?: { code?: string } } } | null)?.units;
  if (!lesson || unit?.courses?.code !== courseCode || !unit.course_id) throw new Error("That lesson isn't in this course.");
  if (await assignmentRowForLesson(courseCode, lessonId)) throw new Error("This lesson already has a programming assignment.");

  const bundle = await zipFiles([]);
  const folder = `programming/${unit.course_id}/manual-${randomUUID()}`;
  const { error: uploadError } = await supabase.storage.from(BUCKET).upload(`${folder}/bundle.zip`, bundle, { contentType: "application/zip", upsert: true });
  if (uploadError) throw new Error(`Couldn't create storage for the files: ${uploadError.message}`);

  const { data: assignment, error } = await supabase
    .from("programming_assignments")
    .insert({
      course_id: unit.course_id,
      lesson_id: lessonId,
      title: (lesson.title as string) || "Programming assignment",
      source_ref: `manual:${lessonId}`,
      source_url: null,
      language: null,
      submission: { files: [], acceptedExtensions: [], maxBytes: 20 * 1024 * 1024, maxSubmissions: null, isLinkSubmission: false } satisfies SubmissionSpec,
      points: null,
      score_categories: [],
      starter_storage_path: null,
      status: "needs_review",
      review_notes: ["Created by hand: upload the starter and grader files, set the grading commands, then mark it ready."],
      details: { role: "starter_and_autograder", summary: "Created in the course editor.", confidence: "high", foundAt: "course editor", commitSha: null },
    })
    .select("id")
    .single();
  if (error || !assignment) throw new Error(error?.message ?? "Couldn't create the assignment.");

  const runSpec: RunSpec = {
    image: "python:3.12-slim",
    setup: [],
    workdir: "/grader",
    submissionDestination: ".",
    commands: [],
    resultFormat: "test_commands",
    timeoutSeconds: 300,
    needsNetwork: false,
  };
  const { error: artifactError } = await supabase.from("autograder_artifacts").insert({
    assignment_id: assignment.id,
    format: "none",
    storage_path: `${folder}/bundle.zip`,
    archive_format: "zip",
    sha256: createHash("sha256").update(bundle).digest("hex"),
    size_bytes: bundle.length,
    file_count: 0,
    grader_files: [],
    test_files: [],
    solution_files: [],
    run_spec: runSpec,
  });
  if (artifactError) throw new Error(artifactError.message);
  await supabase.from("lessons").update({ type: "programming", updated_at: new Date().toISOString() }).eq("id", lessonId);
}
