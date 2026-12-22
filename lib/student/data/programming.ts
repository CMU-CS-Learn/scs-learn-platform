"use server";

import { getStarterDownloadUrl } from "@/lib/programming/load";
import { createServiceClient } from "@/lib/supabase/service";

// Student-side actions for programming assignments. Submitting isn't here
// yet: it arrives with the grading engine (lib/programming/types.ts).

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
