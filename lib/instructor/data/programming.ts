"use server";

import { requireCourseInstructor } from "@/lib/instructor/data/current-instructor";
import { getStarterDownloadUrl } from "@/lib/programming/load";
import { STUDENT_VISIBLE_COLUMNS, toStudentView } from "@/lib/programming/student-view";
import type { GraderFormat, RunSpec } from "@/lib/programming/types";
import type { ProgrammingAssignmentStatus } from "@/lib/student/types";
import { createServiceClient } from "@/lib/supabase/service";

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

/** The assignment's lesson must be in this course; anything else reads as "no assignment". */
async function assignmentRowForLesson(courseCode: string, lessonId: string) {
  await requireCourseInstructor(courseCode);
  const supabase = createServiceClient();
  const { data: lesson } = await supabase.from("lessons").select("units(courses(code))").eq("id", lessonId).maybeSingle();
  const code = (lesson as { units?: { courses?: { code?: string } } } | null)?.units?.courses?.code;
  if (code !== courseCode) return null;
  const { data } = await supabase
    .from("programming_assignments")
    .select(`${STUDENT_VISIBLE_COLUMNS}, status, review_notes, source_url, autograder_artifacts(format, file_count, grader_files, test_files, run_spec)`)
    .eq("lesson_id", lessonId)
    .maybeSingle();
  return data;
}

/** A lesson's programming assignment as the editor shows it, or null if none is linked. */
export async function getProgrammingAssignmentForEditor(courseCode: string, lessonId: string): Promise<InstructorProgrammingView | null> {
  const row = await assignmentRowForLesson(courseCode, lessonId).catch(() => null);
  if (!row) return null;
  const artifact = (row.autograder_artifacts as Record<string, unknown>[] | null)?.[0];
  return {
    student: toStudentView(row),
    status: row.status as InstructorProgrammingView["status"],
    reviewNotes: (row.review_notes as string[] | null) ?? [],
    sourceUrl: (row.source_url as string | null) ?? null,
    grader: artifact
      ? {
          format: artifact.format as GraderFormat,
          fileCount: artifact.file_count as number,
          graderFiles: (artifact.grader_files as string[]) ?? [],
          testFiles: (artifact.test_files as string[]) ?? [],
          runSpec: artifact.run_spec as RunSpec,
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
