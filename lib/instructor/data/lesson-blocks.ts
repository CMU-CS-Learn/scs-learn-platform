"use server";

import { requireCourseInstructor, requireInstructor } from "@/lib/instructor/data/current-instructor";
import { parseCheckpoints, serializeCheckpoints, type VideoCheckpoint } from "@/lib/lesson/checkpoints";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

export type LessonBlockKind = "slide_file" | "video" | "question_group" | "course_notes";
export type SlideFileRenderMode = "pdf_embed" | "slide_card_images" | "slide_rendered_images";

export type LessonBlockPatch =
  | {
      kind: "slide_file";
      position: number;
      title: string | null;
      sourceDriveFileId: string;
      renderMode: SlideFileRenderMode;
      bodyHtml: string | null;
      /** Ordered, durable PNG URLs - only set for renderMode "slide_rendered_images". */
      renderedImageUrls?: string[] | null;
    }
  | {
      kind: "video";
      position: number;
      title: string | null;
      sourceDriveFileId: string | null;
      videoUrl: string;
      /** Video checkpoints (lib/lesson/checkpoints.ts), stored in body_html. */
      checkpointsJson?: string | null;
    }
  | {
      kind: "question_group";
      position: number;
      title: string | null;
      sourceDriveFileId: string | null;
      questionGroupId: string;
    }
  | {
      kind: "course_notes";
      position: number;
      title: string | null;
      sourceDriveFileId: string | null;
      bodyHtml: string;
    };

export type LessonBlock = {
  id: string;
  lessonId: string;
  kind: LessonBlockKind;
  position: number;
  title: string | null;
  sourceDriveFileId: string | null;
  renderMode: SlideFileRenderMode | null;
  bodyHtml: string | null;
  renderedImageUrls: string[] | null;
  videoUrl: string | null;
  questionGroupId: string | null;
};

const BLOCK_COLUMNS =
  "id, lesson_id, kind, position, title, source_drive_file_id, render_mode, body_html, rendered_image_urls, video_url, question_group_id";

function toLessonBlock(row: {
  id: string;
  lesson_id: string;
  kind: LessonBlockKind;
  position: number;
  title: string | null;
  source_drive_file_id: string | null;
  render_mode: SlideFileRenderMode | null;
  body_html: string | null;
  rendered_image_urls: string[] | null;
  video_url: string | null;
  question_group_id: string | null;
}): LessonBlock {
  return {
    id: row.id,
    lessonId: row.lesson_id,
    kind: row.kind,
    position: row.position,
    title: row.title,
    sourceDriveFileId: row.source_drive_file_id,
    renderMode: row.render_mode,
    bodyHtml: row.body_html,
    renderedImageUrls: row.rendered_image_urls,
    videoUrl: row.video_url,
    questionGroupId: row.question_group_id,
  };
}

export async function addLessonBlock(lessonId: string, patch: LessonBlockPatch): Promise<LessonBlock> {
  await requireInstructor();
  const supabase = await createClient();

  const insert = {
    lesson_id: lessonId,
    position: patch.position,
    kind: patch.kind,
    title: patch.title,
    source_drive_file_id: patch.sourceDriveFileId,
    render_mode: patch.kind === "slide_file" ? patch.renderMode : null,
    body_html:
      patch.kind === "slide_file"
        ? patch.bodyHtml
        : patch.kind === "course_notes"
          ? patch.bodyHtml
          : patch.kind === "video"
            ? (patch.checkpointsJson ?? null)
            : null,
    rendered_image_urls: patch.kind === "slide_file" ? patch.renderedImageUrls ?? null : null,
    video_url: patch.kind === "video" ? patch.videoUrl : null,
    question_group_id: patch.kind === "question_group" ? patch.questionGroupId : null,
  };

  const { data, error } = await supabase.from("lesson_blocks").insert(insert).select(BLOCK_COLUMNS).single();
  if (error || !data) throw new Error(error?.message ?? "Failed to create lesson block");

  return toLessonBlock(data);
}

export async function getLessonBlocks(lessonId: string): Promise<LessonBlock[]> {
  await requireInstructor();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("lesson_blocks")
    .select(BLOCK_COLUMNS)
    .eq("lesson_id", lessonId)
    .order("position");
  if (error) throw new Error(error.message);

  return (data ?? []).map(toLessonBlock);
}

// ---------------------------------------------------------------------------
// Editing blocks in the course editor (imported lessons are made of blocks).
// Every action checks that the block's lesson belongs to a course the caller
// teaches, then writes with the service client.

async function lessonCourseCode(lessonId: string): Promise<string | null> {
  const { data } = await createServiceClient().from("lessons").select("units(courses(code))").eq("id", lessonId).maybeSingle();
  return (data as { units?: { courses?: { code?: string } } } | null)?.units?.courses?.code ?? null;
}

async function requireLessonInCourse(courseCode: string, lessonId: string): Promise<void> {
  await requireCourseInstructor(courseCode);
  if ((await lessonCourseCode(lessonId)) !== courseCode) throw new Error("That lesson isn't in this course.");
}

async function requireBlockInCourse(courseCode: string, blockId: string): Promise<{ lessonId: string; kind: LessonBlockKind }> {
  await requireCourseInstructor(courseCode);
  const { data } = await createServiceClient().from("lesson_blocks").select("lesson_id, kind").eq("id", blockId).maybeSingle();
  if (!data || (await lessonCourseCode(data.lesson_id as string)) !== courseCode) throw new Error("That block isn't in this course.");
  return { lessonId: data.lesson_id as string, kind: data.kind as LessonBlockKind };
}

async function touchLesson(lessonId: string): Promise<void> {
  await createServiceClient().from("lessons").update({ updated_at: new Date().toISOString() }).eq("id", lessonId);
}

export type LessonBlockEdit = {
  title?: string | null;
  /** Text blocks (course notes, handouts). */
  bodyHtml?: string;
  /** Video blocks. */
  videoUrl?: string;
  /** Video blocks: null or [] removes the checkpoints. */
  checkpoints?: VideoCheckpoint[] | null;
};

export async function updateLessonBlockForEditor(courseCode: string, blockId: string, edit: LessonBlockEdit): Promise<void> {
  const { lessonId, kind } = await requireBlockInCourse(courseCode, blockId);
  const update: Record<string, unknown> = {};
  if (edit.title !== undefined) update.title = edit.title?.trim() || null;
  if (edit.bodyHtml !== undefined) {
    if (kind !== "course_notes") throw new Error("Only text blocks have editable text.");
    update.body_html = edit.bodyHtml;
  }
  if (edit.videoUrl !== undefined || edit.checkpoints !== undefined) {
    if (kind !== "video") throw new Error("Only video blocks have a video.");
    if (edit.videoUrl !== undefined) {
      const url = edit.videoUrl.trim();
      if (!/^https?:\/\//i.test(url)) throw new Error("The video link must start with http:// or https://.");
      update.video_url = url;
    }
    if (edit.checkpoints !== undefined) {
      // Round-trip through the parser so only well-formed checkpoints are stored.
      const clean = edit.checkpoints?.length ? parseCheckpoints(serializeCheckpoints(edit.checkpoints)) : null;
      update.body_html = clean?.length ? serializeCheckpoints(clean) : null;
    }
  }
  if (Object.keys(update).length === 0) return;
  const { error } = await createServiceClient().from("lesson_blocks").update(update).eq("id", blockId);
  if (error) throw new Error(error.message);
  await touchLesson(lessonId);
}

export async function deleteLessonBlockForEditor(courseCode: string, blockId: string): Promise<void> {
  const { lessonId, kind } = await requireBlockInCourse(courseCode, blockId);
  if (kind === "question_group") throw new Error("Delete questions from the quiz editor instead.");
  const { error } = await createServiceClient().from("lesson_blocks").delete().eq("id", blockId);
  if (error) throw new Error(error.message);
  await touchLesson(lessonId);
}

/** A new text or video block at the end of a lesson. */
export async function addLessonBlockForEditor(
  courseCode: string,
  lessonId: string,
  block: { kind: "course_notes"; bodyHtml?: string; title?: string | null } | { kind: "video"; videoUrl: string; title?: string | null }
): Promise<LessonBlock> {
  await requireLessonInCourse(courseCode, lessonId);
  const supabase = createServiceClient();
  const { data: last } = await supabase.from("lesson_blocks").select("position").eq("lesson_id", lessonId).order("position", { ascending: false }).limit(1).maybeSingle();
  const position = ((last?.position as number | undefined) ?? -1) + 1;
  if (block.kind === "video" && !/^https?:\/\//i.test(block.videoUrl.trim())) throw new Error("The video link must start with http:// or https://.");
  const { data, error } = await supabase
    .from("lesson_blocks")
    .insert({
      lesson_id: lessonId,
      position,
      kind: block.kind,
      title: block.title?.trim() || null,
      source_drive_file_id: null,
      body_html: block.kind === "course_notes" ? (block.bodyHtml ?? "<p></p>") : null,
      video_url: block.kind === "video" ? block.videoUrl.trim() : null,
    })
    .select(BLOCK_COLUMNS)
    .single();
  if (error || !data) throw new Error(error?.message ?? "Couldn't add the block.");
  await touchLesson(lessonId);
  return toLessonBlock(data);
}
