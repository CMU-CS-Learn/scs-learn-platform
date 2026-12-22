import { createServiceClient } from "@/lib/supabase/service";
import type { GradableAssignment, GraderFormat, RunSpec, SubmissionSpec } from "@/lib/programming/types";

// Reads stored programming assignments for the grading engine and, later, the
// student page. Service role only: the tables have RLS with no policies, and
// the course-private bucket is reachable only through the signed URLs made
// here. Callers are responsible for checking who is asking.

const BUCKET = "course-private";
/** Long enough to start a build or a download, short enough not to leak. */
const SIGNED_URL_SECONDS = 10 * 60;

type AssignmentRow = {
  id: string;
  course_id: string;
  lesson_id: string | null;
  title: string;
  language: string | null;
  submission: SubmissionSpec;
  points: number | null;
  score_categories: { name: string; maxScore: number | null }[];
  status: "ready" | "needs_review";
  review_notes: string[];
  starter_storage_path: string | null;
  autograder_artifacts: {
    id: string;
    format: GraderFormat;
    storage_path: string;
    archive_format: "zip" | "tar";
    sha256: string;
    grader_files: string[];
    test_files: string[];
    solution_files: string[];
    run_spec: RunSpec;
    image_ref: string | null;
  }[];
};

const SELECT =
  "id, course_id, lesson_id, title, language, submission, points, score_categories, status, review_notes, starter_storage_path, autograder_artifacts(id, format, storage_path, archive_format, sha256, grader_files, test_files, solution_files, run_spec, image_ref)";

async function signedUrl(path: string): Promise<string> {
  const { data, error } = await createServiceClient().storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data) throw new Error(`Couldn't sign ${path}: ${error?.message ?? "no URL"}`);
  return data.signedUrl;
}

async function toGradable(row: AssignmentRow): Promise<GradableAssignment> {
  const artifact = row.autograder_artifacts[0] ?? null;
  return {
    id: row.id,
    courseId: row.course_id,
    lessonId: row.lesson_id,
    title: row.title,
    language: row.language,
    submission: row.submission,
    points: row.points,
    scoreCategories: row.score_categories,
    status: row.status,
    reviewNotes: row.review_notes,
    grader: artifact
      ? {
          id: artifact.id,
          format: artifact.format,
          archiveUrl: await signedUrl(artifact.storage_path),
          archiveFormat: artifact.archive_format,
          sha256: artifact.sha256,
          graderFiles: artifact.grader_files,
          testFiles: artifact.test_files,
          solutionFiles: artifact.solution_files,
          runSpec: artifact.run_spec,
          imageRef: artifact.image_ref,
        }
      : null,
  };
}

/** One assignment with everything the grading engine needs. Null when it doesn't exist. */
export async function getGradableAssignment(assignmentId: string): Promise<GradableAssignment | null> {
  const { data, error } = await createServiceClient().from("programming_assignments").select(SELECT).eq("id", assignmentId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toGradable(data as unknown as AssignmentRow) : null;
}

/** The programming assignment attached to a lesson, if any. */
export async function getGradableAssignmentForLesson(lessonId: string): Promise<GradableAssignment | null> {
  const { data, error } = await createServiceClient().from("programming_assignments").select(SELECT).eq("lesson_id", lessonId).limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? toGradable(data as unknown as AssignmentRow) : null;
}

/** A course's assignments, without signing anything: for an instructor overview. */
export async function listProgrammingAssignments(courseId: string): Promise<
  { id: string; title: string; lessonId: string | null; status: "ready" | "needs_review"; reviewNotes: string[]; format: string | null }[]
> {
  const { data, error } = await createServiceClient()
    .from("programming_assignments")
    .select("id, title, lesson_id, status, review_notes, autograder_artifacts(format)")
    .eq("course_id", courseId)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: row.id as string,
    title: row.title as string,
    lessonId: row.lesson_id as string | null,
    status: row.status as "ready" | "needs_review",
    reviewNotes: row.review_notes as string[],
    format: ((row.autograder_artifacts as { format: string }[] | null) ?? [])[0]?.format ?? null,
  }));
}

/** Signed download of the starter files, for a student who may see the assignment. */
/** Signed link to the whole stored bundle (starter, tests, grader), for instructors. */
export async function getGraderArchiveUrl(storagePath: string): Promise<string> {
  return signedUrl(storagePath);
}

/** The stored bundle's bytes, for reading single files out of it. */
export async function downloadGraderArchive(storagePath: string): Promise<Buffer> {
  const { data, error } = await createServiceClient().storage.from(BUCKET).download(storagePath);
  if (error || !data) throw new Error(`Couldn't download ${storagePath}: ${error?.message ?? "no data"}`);
  return Buffer.from(await data.arrayBuffer());
}

export async function getStarterDownloadUrl(assignmentId: string): Promise<string | null> {
  const { data, error } = await createServiceClient().from("programming_assignments").select("starter_storage_path").eq("id", assignmentId).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.starter_storage_path ? signedUrl(data.starter_storage_path as string) : null;
}
