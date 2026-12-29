import type { ProgrammingAssignmentStatus } from "@/lib/student/types";

/** Columns of programming_assignments a student may see: never grader files or storage paths. */
export const STUDENT_VISIBLE_COLUMNS = "id, lesson_id, title, language, submission, points, score_categories, starter_storage_path, status";

export function toStudentView(row: Record<string, unknown>): ProgrammingAssignmentStatus {
  return {
    id: row.id as string,
    title: row.title as string,
    language: (row.language as string | null) ?? null,
    submission: row.submission as ProgrammingAssignmentStatus["submission"],
    points: (row.points as number | null) ?? null,
    scoreCategories: (row.score_categories as ProgrammingAssignmentStatus["scoreCategories"]) ?? [],
    hasStarterFiles: Boolean(row.starter_storage_path),
    // On once an instructor marks the assignment "Ready to autograde".
    acceptingSubmissions: row.status === "ready",
  };
}
