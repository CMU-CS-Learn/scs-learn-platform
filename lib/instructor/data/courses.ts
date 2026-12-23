"use server";

import { parseCheckpoints } from "@/lib/lesson/checkpoints";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getTaughtCourseIds, requireCourseInstructor, requireInstructor } from "@/lib/instructor/data/current-instructor";
import { createAdminClient } from "@/lib/supabase/admin";
import { cogniterraLessonUrl } from "@/lib/cogniterra/client";
import { sanitizeLessonHtml } from "@/lib/html/sanitize-lesson-html";
import type {
  InstructorCourse,
  InstructorCourseListItem,
  InstructorCourseOutline,
  Unit,
  LessonItem,
  LessonType,
  LessonContentSource,
  LessonBlockView,
  QuestionView,
  Attachment,
} from "@/lib/instructor/mock-data";
import { DEFAULT_QUIZ_COMPLETION_THRESHOLD } from "@/lib/quiz/types";
import type { QuestionChoices } from "@/lib/quiz/types";

type AttachmentRow = {
  id: string;
  name: string;
  url: string | null;
  lesson_block_id: string | null;
  storage_path: string | null;
};

type QuestionRow = {
  id: string;
  position: number;
  prompt_text: string;
  choices: QuestionChoices;
  answer_key: string | null;
  question_type: string;
  points: number;
  needs_review: boolean;
};

type LessonBlockRow = {
  id: string;
  kind: "slide_file" | "video" | "question_group" | "course_notes";
  position: number;
  title: string | null;
  render_mode: "pdf_embed" | "slide_card_images" | "slide_rendered_images" | null;
  body_html: string | null;
  rendered_image_urls: string[] | null;
  video_url: string | null;
  question_groups: { id: string; questions: QuestionRow[] } | null;
};

type LessonRow = {
  id: string;
  code: string;
  title: string;
  type: string;
  category: string | null;
  position: number;
  content_html: string;
  content_source: string;
  is_published: boolean;
  quiz_completion_threshold: number;
  show_reference_answers: boolean;
  updated_at: string;
  attachments: AttachmentRow[];
  lesson_blocks: LessonBlockRow[];
};

type UnitRow = {
  id: string;
  code: string;
  title: string;
  position: number;
  lessons: LessonRow[];
};

type CourseRow = {
  code: string;
  title: string;
  department: string;
  track: string;
  student_count: number;
  units: UnitRow[];
};

function toAttachment(row: AttachmentRow): Attachment {
  return { id: row.id, name: row.name, url: row.url ?? "" };
}

function toQuestionView(row: QuestionRow): QuestionView {
  return {
    id: row.id,
    promptText: row.prompt_text,
    choices: row.choices,
    answerKey: row.answer_key,
    questionType: row.question_type,
    points: row.points,
    needsReview: row.needs_review,
  };
}

function isHostedPdfAttachment(attachment: AttachmentRow): boolean {
  if (!attachment.url || !attachment.storage_path) return false;
  if (attachment.url.includes("drive.google.com") || attachment.url.includes("docs.google.com")) {
    return false;
  }
  return attachment.name.toLowerCase().endsWith(".pdf");
}

function pdfUrlForBlock(block: LessonBlockRow, attachments: AttachmentRow[]): string | null {
  const linked = attachments.find((a) => a.lesson_block_id === block.id && isHostedPdfAttachment(a));
  if (linked?.url) return linked.url;

  if (block.render_mode !== "pdf_embed") return null;

  // Only use copies uploaded to Supabase Storage — never embed a Drive webViewLink.
  const lessonPdf = attachments.find((a) => !a.lesson_block_id && isHostedPdfAttachment(a));
  return lessonPdf?.url ?? null;
}

function toLessonItem(row: LessonRow): LessonItem {
  // A lesson_blocks-linked attachment (the durable copy of a slide file/image
  // uploaded at import time) renders inline inside its block instead of the
  // generic attachment list - only an attachment with no lesson_block_id
  // (e.g. the original Drive link) belongs in the sidebar's list.
  const visibleAttachments = row.attachments.filter((a) => !a.lesson_block_id).map(toAttachment);

  const blocks: LessonBlockView[] = [...row.lesson_blocks]
    .sort((a, b) => a.position - b.position)
    .map((block) => ({
      id: block.id,
      kind: block.kind,
      title: block.title,
      renderMode: block.render_mode,
      bodyHtml: block.kind === "video" ? null : sanitizeLessonHtml(block.body_html),
      renderedImageUrls: block.rendered_image_urls,
      pdfUrl: pdfUrlForBlock(block, row.attachments),
      videoUrl: block.video_url,
      checkpoints: block.kind === "video" ? parseCheckpoints(block.body_html) : null,
      questionGroupId: block.question_groups?.id ?? null,
      questions: block.question_groups
        ? [...block.question_groups.questions].sort((a, b) => a.position - b.position).map(toQuestionView)
        : null,
    }));

  return {
    id: row.id,
    code: row.code,
    title: row.title,
    type: row.type as LessonType,
    category: row.category as "assignment" | "homework" | null,
    contentHtml: sanitizeLessonHtml(row.content_html),
    contentSource: row.content_source as LessonContentSource,
    blocks,
    isPublished: row.is_published,
    quizCompletionThreshold: row.quiz_completion_threshold ?? DEFAULT_QUIZ_COMPLETION_THRESHOLD,
    showReferenceAnswers: row.show_reference_answers ?? false,
    updatedAt: row.updated_at,
    attachments: visibleAttachments,
    ltiLinkId: null,
    ltiDirectUrl: null,
  };
}

function toUnit(row: UnitRow): Unit {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    lessons: [...row.lessons].sort((a, b) => a.position - b.position).map(toLessonItem),
  };
}

function toInstructorCourse(row: CourseRow): InstructorCourse {
  return {
    code: row.code,
    title: row.title,
    department: row.department,
    track: row.track,
    studentCount: row.student_count,
    units: [...row.units].sort((a, b) => a.position - b.position).map(toUnit),
  };
}

const COURSE_WITH_CONTENT_SELECT =
  "code, title, department, track, student_count, units(id, code, title, position, lessons(id, code, title, type, category, position, content_html, content_source, is_published, quiz_completion_threshold, show_reference_answers, updated_at, attachments(id, name, url, storage_path, lesson_block_id), lesson_blocks(id, kind, position, title, render_mode, body_html, rendered_image_urls, video_url, question_groups(id, questions(id, position, prompt_text, choices, answer_key, question_type, points, needs_review)))))";

export async function getInstructorCourseList(): Promise<InstructorCourseListItem[]> {
  const { id: instructorId } = await requireInstructor();
  const courseIds = await getTaughtCourseIds(instructorId);
  if (courseIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("courses")
    .select("code, title, student_count, units(lessons(is_published))")
    .in("id", courseIds)
    .order("code");
  if (error) throw new Error(error.message);

  return (data ?? []).map((row) => {
    const lessons = row.units.flatMap((unit) => unit.lessons);
    return {
      code: row.code,
      title: row.title,
      studentCount: row.student_count,
      lessonCount: lessons.length,
      draftCount: lessons.filter((lesson) => !lesson.is_published).length,
    };
  });
}

export async function getInstructorCourseOutline(courseCode: string): Promise<InstructorCourseOutline | null> {
  const { id: instructorId } = await requireInstructor();
  const courseIds = await getTaughtCourseIds(instructorId);
  if (courseIds.length === 0) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("courses")
    .select("id, code, title, department, track, units(id, code, title, lessons(id, code, title, type, is_published))")
    .eq("code", courseCode)
    .in("id", courseIds)
    .order("position", { referencedTable: "units" })
    .order("position", { referencedTable: "units.lessons" })
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    ...data,
    units: data.units.map((unit) => ({
      ...unit,
      lessons: unit.lessons.map(({ id, code, title, type, is_published }) => ({
        id, code, title, type: type as LessonType, isPublished: is_published,
      })),
    })),
  };
}

export async function getInstructorCourseTitle(courseCode: string): Promise<Pick<InstructorCourse, "code" | "title"> | null> {
  const { id: instructorId } = await requireInstructor();
  const courseIds = await getTaughtCourseIds(instructorId);
  if (courseIds.length === 0) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("courses")
    .select("code, title")
    .eq("code", courseCode)
    .in("id", courseIds)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

export async function getCourseWithContent(courseCode: string): Promise<InstructorCourse | null> {
  const { id: instructorId } = await requireInstructor();
  const courseIds = await getTaughtCourseIds(instructorId);
  if (courseIds.length === 0) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("courses")
    .select(COURSE_WITH_CONTENT_SELECT)
    .eq("code", courseCode)
    .in("id", courseIds)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;

  const course = toInstructorCourse(data as unknown as CourseRow);
  const lessonIds = course.units.flatMap((unit) => unit.lessons.map((lesson) => lesson.id));
  if (lessonIds.length === 0) return course;

  try {
    const { data: links, error: linkError } = await supabase
      .from("lti_links")
      .select("id, lesson_id, custom_params")
      .in("lesson_id", lessonIds);
    if (linkError) throw linkError;
    const linkIdByLesson = new Map((links ?? []).map((link) => [link.lesson_id, link.id]));
    // Fallback link alongside the LTI iframe - see cogniterraLessonUrl.
    const directUrlByLesson = new Map(
      (links ?? [])
        .map((link) => {
          const cogniterraLessonId = (link.custom_params as { lesson?: string } | null)?.lesson;
          return cogniterraLessonId ? ([link.lesson_id, cogniterraLessonUrl(cogniterraLessonId)] as const) : null;
        })
        .filter((entry): entry is readonly [string, string] => entry !== null)
    );
    return {
      ...course,
      units: course.units.map((unit) => ({
        ...unit,
        lessons: unit.lessons.map((lesson) => ({
          ...lesson,
          ltiLinkId: linkIdByLesson.get(lesson.id) ?? null,
          ltiDirectUrl: directUrlByLesson.get(lesson.id) ?? null,
        })),
      })),
    };
  } catch {
    return course;
  }
}

export type CreateCourseInput = {
  code: string;
  title: string;
};

export async function createCourse(input: CreateCourseInput): Promise<{ code: string }> {
  const { id: instructorId } = await requireInstructor();
  const code = input.code.trim();
  const title = input.title.trim();

  if (!code || !title) {
    throw new Error("All fields are required.");
  }
  // The code is the course's URL segment (/instructor/<code>/edit): a "/"
  // splits it into extra path segments and the course's pages 404.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(code)) {
    throw new Error(
      'Courseware codes can use letters, numbers, dots and dashes only, since the code appears in links. For a cross-listed course, use one number (e.g. "17-445") and put the rest in the title.'
    );
  }

  const supabase = await createClient();

  const { data: existing } = await supabase
    .from("courses")
    .select("id")
    .eq("code", code)
    .maybeSingle();
  if (existing) throw new Error("Courseware with this code already exists.");

  const { data: created, error } = await supabase
    .from("courses")
    .insert({
      code,
      title,
      department: "",
      track: "",
      instructor_id: instructorId,
      student_count: 0,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);

  // The owner is also listed as course staff (see add-admins-and-course-instructors.sql).
  // A missing table (migration not run yet) is fine: ownership alone grants access.
  const admin = createAdminClient();
  if (admin && created) {
    const { error: staffError } = await admin
      .from("course_instructors")
      .insert({ course_id: created.id, instructor_id: instructorId });
    if (staffError && !["42P01", "PGRST205"].includes(staffError.code)) console.error("createCourse: course_instructors:", staffError.message);
  }

  revalidatePath("/instructor");
  return { code };
}

export async function deleteCourse(courseCode: string) {
  const { id: instructorId } = await requireCourseInstructor(courseCode);
  const supabase = await createClient();
  // Owner-only: instructors an admin added to the course can teach it but not delete it.
  const { data: deleted, error } = await supabase
    .from("courses")
    .delete()
    .eq("code", courseCode)
    .eq("instructor_id", instructorId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!deleted || deleted.length === 0) {
    throw new Error(`Only the courseware owner can delete ${courseCode}. Ask an admin to remove you from it instead.`);
  }

  revalidatePath("/instructor");
}
