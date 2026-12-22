import { createServiceClient } from "@/lib/supabase/service";

export type SignInContext = {
  courseCode: string;
  courseTitle: string;
  /** The lesson the visitor is heading to after signing in. */
  next: { code: string; title: string };
  /** The free preview lesson, shown as already seen (when it isn't the next one). */
  preview: { code: string; title: string } | null;
};

/**
 * When sign-in was asked for from a course's lesson page
 * (/student/<code>/learn?lesson=<id>), the course and lesson to show beside
 * the form. Anything else (or an unknown lesson) gives null.
 */
export async function getSignInContext(nextPath: string): Promise<SignInContext | null> {
  const match = nextPath.match(/^\/student\/([^/?#]+)\/learn\/?(?:\?(.*))?$/);
  if (!match) return null;
  const courseCode = decodeURIComponent(match[1]!);
  const lessonId = new URLSearchParams(match[2] ?? "").get("lesson");

  try {
    const { data } = await createServiceClient()
      .from("courses")
      .select("code, title, units(position, lessons(id, code, title, position, is_published))")
      .eq("code", courseCode)
      .maybeSingle();
    if (!data) return null;
    type Row = { position: number; lessons: { id: string; code: string; title: string; position: number; is_published: boolean }[] };
    const lessons = [...(data.units as Row[])]
      .sort((a, b) => a.position - b.position)
      .flatMap((u) => [...u.lessons].filter((l) => l.is_published).sort((a, b) => a.position - b.position));
    const free = lessons[0];
    if (!free) return null;
    const next = lessons.find((l) => l.id === lessonId) ?? lessons[1] ?? free;
    return {
      courseCode: data.code as string,
      courseTitle: data.title as string,
      next: { code: next.code, title: next.title },
      preview: next.id === free.id ? null : { code: free.code, title: free.title },
    };
  } catch {
    return null;
  }
}
