import type { LessonType, StudentLesson } from "@/lib/student/types";

export type LessonKind = "video" | "reading" | "quiz" | "coding" | "activity";

export const LESSON_KIND_LABEL: Record<LessonKind, string> = {
  video: "Video",
  reading: "Reading",
  quiz: "Quiz",
  coding: "Coding",
  activity: "Assignment",
};

/** What the learner does in a lesson, for the outline's meta line and Learn/Practice grouping. */
export function lessonKind(lesson: Pick<StudentLesson, "type" | "blocks" | "lti" | "hasVideo">): LessonKind {
  if (lesson.type === "programming") return "coding";
  if (lesson.type === "external" || lesson.lti) return "activity";
  if (lesson.type === "quiz" || lesson.blocks.some((b) => (b.questions?.length ?? 0) > 0)) return "quiz";
  if (lesson.hasVideo || lesson.blocks.some((b) => b.kind === "video" && b.videoUrl)) return "video";
  return "reading";
}

/** Same, from a lesson type alone (summaries that don't load blocks). */
export function lessonKindFromType(type: LessonType | string): LessonKind {
  if (type === "programming") return "coding";
  if (type === "external") return "activity";
  if (type === "quiz") return "quiz";
  return "reading";
}

export function isPracticeKind(kind: LessonKind): boolean {
  return kind === "quiz" || kind === "coding" || kind === "activity";
}
