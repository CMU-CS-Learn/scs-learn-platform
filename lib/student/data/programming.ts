"use server";

import { getLaunchingUser } from "@/lib/lti/config";
import { gradeOnce, type TestRunResult } from "@/lib/programming/grade-once";
import { getStarterDownloadUrl } from "@/lib/programming/load";
import { createServiceClient } from "@/lib/supabase/service";

// Student-side actions for programming assignments.

/**
 * A short-lived link to the assignment's starter files. Only for an
 * assignment whose lesson is published, the same rule the course page uses
 * to show the lesson at all.
 */
export async function getStarterFilesLink(assignmentId: string): Promise<string> {
  const supabase = createServiceClient();
  const { data: assignment } = await supabase.from("programming_assignments").select("lesson_id").eq("id", assignmentId).maybeSingle();
  const lessonId = assignment?.lesson_id as string | undefined;
  const { data: lesson } = lessonId ? await supabase.from("lessons").select("is_published").eq("id", lessonId).maybeSingle() : { data: null };
  if (!lesson?.is_published) throw new Error("This assignment isn't available.");
  const url = await getStarterDownloadUrl(assignmentId);
  if (!url) throw new Error("This assignment has no starter files.");
  return url;
}

/**
 * Grades a student's submission and returns the result. For now nothing is
 * saved (no submission row, files or score): it's graded and shown once.
 * Only for a signed-in learner, on a published lesson whose assignment an
 * instructor has marked ready to autograde.
 */
export async function submitProgrammingAssignment(assignmentId: string, formData: FormData): Promise<TestRunResult> {
  await getLaunchingUser(); // outside the try: its sign-in redirect must not be caught
  try {
    const supabase = createServiceClient();
    const { data: assignment } = await supabase.from("programming_assignments").select("lesson_id, status").eq("id", assignmentId).maybeSingle();
    const lessonId = assignment?.lesson_id as string | undefined;
    const { data: lesson } = lessonId ? await supabase.from("lessons").select("is_published").eq("id", lessonId).maybeSingle() : { data: null };
    if (!lesson?.is_published) return { ok: false, error: "This assignment isn't available." };
    if (assignment?.status !== "ready") return { ok: false, error: "Autograding isn't switched on for this assignment yet." };
    return await gradeOnce(assignmentId, formData);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Grading failed." };
  }
}
