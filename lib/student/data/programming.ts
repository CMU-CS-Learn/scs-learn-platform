"use server";

import { getStarterDownloadUrl } from "@/lib/programming/load";
import { assertUuid, getPublishedLesson } from "@/lib/student/data/learner-records";
import { createServiceClient } from "@/lib/supabase/service";

// Student-side actions for programming assignments. Submitting isn't here
// yet: it arrives with the grading engine (lib/programming/types.ts).

/**
 * A short-lived link to the assignment's starter files. Only for an
 * assignment whose lesson is published and readable by the signed-in user,
 * the same rule the course page uses to show the lesson at all.
 */
export async function getStarterFilesLink(assignmentId: string): Promise<string> {
  assertUuid(assignmentId, "assignment");
  const { data: assignment, error } = await createServiceClient()
    .from("programming_assignments")
    .select("lesson_id")
    .eq("id", assignmentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!assignment?.lesson_id) throw new Error("This assignment isn't available.");
  // Reads as the signed-in user, so this also turns away anyone signed out.
  await getPublishedLesson(assignment.lesson_id);
  const url = await getStarterDownloadUrl(assignmentId);
  if (!url) throw new Error("This assignment has no starter files.");
  return url;
}
