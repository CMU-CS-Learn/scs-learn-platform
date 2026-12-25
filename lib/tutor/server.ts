import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { logAnthropicUsage } from "@/lib/anthropic/usage";
import { createAdminClient } from "@/lib/supabase/admin";
import { CIRCLE, EMBEDDING, TUTOR } from "./config.ts";
import { embedOne, toVectorLiteral } from "./embeddings.ts";
import type { RetrievedChunk } from "./prompt.ts";
import { pdfSourceKey } from "./source-key.ts";

export type TutorCourse = {
  id: string;
  code: string;
  term: string;
  courseNumber: string;
  title: string;
  lectureCount: number;
  /** Code of the linked platform course (e.g. "17-445"), if any. */
  platformCourseCode: string | null;
};

export class TutorNotConfiguredError extends Error {}

function db() {
  const client = createAdminClient();
  if (!client) throw new TutorNotConfiguredError("SUPABASE_SERVICE_ROLE_KEY is not set");
  return client;
}

/** Courses with ingested material, newest term first. */
// The embedded courses(code) relation comes back as an object or a one-item array.
function platformCode(rel: unknown): string | null {
  const row = Array.isArray(rel) ? rel[0] : rel;
  const code = (row as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

export async function listTutorCourses(): Promise<TutorCourse[]> {
  const { data, error } = await db()
    .from("tutor_courses")
    .select("id, code, term, course_number, title, lecture_count, courses(code)")
    .gt("lecture_count", 0);
  if (error) throw new Error(`tutor_courses: ${error.message}`);
  const termRank = (t: string) => Number(t.slice(1)) * 10 + ({ S: 1, M: 2, F: 3 }[t[0]] ?? 0);
  return (data ?? [])
    .map((r) => ({
      id: r.id as string,
      code: r.code as string,
      term: r.term as string,
      courseNumber: r.course_number as string,
      title: r.title as string,
      lectureCount: r.lecture_count as number,
      platformCourseCode: platformCode(r.courses),
    }))
    .sort((a, b) => termRank(b.term) - termRank(a.term) || a.courseNumber.localeCompare(b.courseNumber));
}

export async function getTutorCourse(id: string): Promise<TutorCourse | null> {
  const courses = await listTutorCourses();
  return courses.find((c) => c.id === id) ?? null;
}

export type LimitCheck =
  | { ok: true }
  | { ok: false; reason: "per_minute" | "per_day" | "budget"; message: string };

/**
 * Burst limit counts every request; the daily quota counts only answered
 * questions (refusals and "not covered" are free, per the agreed policy).
 * The global budget switch sums today's recorded cost across all users.
 */
export async function checkLimits(userId: string): Promise<LimitCheck> {
  const client = db();
  const now = Date.now();
  const minuteAgo = new Date(now - 60_000).toISOString();
  const dayStart = new Date();
  dayStart.setUTCHours(0, 0, 0, 0);

  const [burst, daily, spend] = await Promise.all([
    client.from("tutor_usage").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", minuteAgo),
    client
      .from("tutor_usage")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("outcome", "answered")
      .gte("created_at", dayStart.toISOString()),
    client.from("tutor_usage").select("cost_usd").gte("created_at", dayStart.toISOString()),
  ]);
  for (const r of [burst, daily, spend]) if (r.error) throw new Error(`tutor_usage: ${r.error.message}`);

  if ((burst.count ?? 0) >= TUTOR.perUserPerMinute) {
    return { ok: false, reason: "per_minute", message: "You're asking quickly. Please wait a minute and try again." };
  }
  if ((daily.count ?? 0) >= TUTOR.perUserPerDay) {
    return {
      ok: false,
      reason: "per_day",
      message: `You've reached today's limit of ${TUTOR.perUserPerDay} questions. It resets at midnight UTC.`,
    };
  }
  const spent = (spend.data ?? []).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
  if (spent >= TUTOR.dailyBudgetUsd) {
    return { ok: false, reason: "budget", message: "The tutor is unavailable for the rest of today. Please try again tomorrow." };
  }
  return { ok: true };
}

export async function retrieve(
  tutorCourseId: string,
  text: string,
  matchCount: number = TUTOR.matchCount,
): Promise<{ chunks: RetrievedChunk[]; embeddingTokens: number }> {
  const { vector, tokens } = await embedOne(text);
  const { data, error } = await db().rpc("match_tutor_chunks", {
    query_embedding: toVectorLiteral(vector),
    filter_tutor_course_id: tutorCourseId,
    match_count: matchCount,
  });
  if (error) throw new Error(`match_tutor_chunks: ${error.message}`);
  return { chunks: (data ?? []) as RetrievedChunk[], embeddingTokens: tokens };
}

// An embedded to-one relation, which comes back as an object or a one-item array.
function one<T>(rel: T | T[] | null | undefined): T | null {
  return (Array.isArray(rel) ? rel[0] : rel) ?? null;
}

type CircleBlockRow = {
  id: string;
  kind: string;
  render_mode: string | null;
  lesson_id: string;
  lessons: unknown;
};
type CircleLesson = { title: string; units: unknown };

/**
 * The lesson a circled block sits in, and the source_key its chunks are stored
 * under (null if it has none). Null when the block is not part of the platform
 * course linked to this tutor course.
 */
export async function resolveCircleSource(
  course: TutorCourse,
  lessonBlockId: string,
): Promise<{ sourceKey: string | null; lessonTitle: string } | null> {
  const code = course.platformCourseCode;
  if (!code) return null;
  const client = db();
  const { data, error } = await client
    .from("lesson_blocks")
    .select("id, kind, render_mode, lesson_id, lessons(title, unit_id, units(course_id, courses(code)))")
    .eq("id", lessonBlockId)
    .maybeSingle();
  if (error) throw new Error(`lesson_blocks: ${error.message}`);
  const block = data as CircleBlockRow | null;
  const lesson = one(block?.lessons as CircleLesson | CircleLesson[] | null);
  const unit = one(lesson?.units as { courses: unknown } | { courses: unknown }[] | null);
  if (!block || !lesson || platformCode(unit?.courses) !== code) return null;
  const lessonTitle = lesson.title;

  // Only slides and notes have a Circle button.
  if (block.kind !== "slide_file" && block.kind !== "course_notes") return null;
  if (block.kind === "course_notes") return { sourceKey: `notes:${block.id}`, lessonTitle };

  // Pick the PDF the same way the lesson page does (pdfUrlForBlock in
  // lib/student/data/course.ts): the block's own, then the lesson-level one.
  const { data: attachments, error: aErr } = await client
    .from("attachments")
    .select("lesson_block_id, name, url, storage_path")
    .eq("lesson_id", block.lesson_id);
  if (aErr) throw new Error(`attachments: ${aErr.message}`);
  const hosted = (attachments ?? []).filter(
    (a) =>
      a.storage_path &&
      a.url &&
      !/drive\.google\.com|docs\.google\.com/.test(a.url as string) &&
      (a.name as string).toLowerCase().endsWith(".pdf"),
  );
  const file =
    hosted.find((a) => a.lesson_block_id === block.id) ??
    (block.render_mode === "pdf_embed" ? hosted.find((a) => !a.lesson_block_id) : undefined);
  return { sourceKey: file ? pdfSourceKey(code, file.storage_path as string) : null, lessonTitle };
}

/**
 * Words to search with when the circled area has too little text: a short
 * description of the picture. The caller supplies the Anthropic client.
 */
export async function describeCircleImage(
  client: Anthropic,
  image: string,
  lessonTitle: string,
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const msg = await client.messages.create({
    model: TUTOR.model,
    max_tokens: CIRCLE.describeMaxTokens,
    thinking: { type: "disabled" },
    system:
      "Describe what this cropped image from a lesson slide shows in about 60 words, using its subject's technical terms, so it can be used as a search query. Do not answer or explain anything.",
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          { type: "text", text: `Lesson: ${lessonTitle}` },
        ],
      },
    ],
  });
  logAnthropicUsage("tutor_circle_describe", msg);
  return {
    text: msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ").trim(),
    inputTokens: msg.usage.input_tokens,
    outputTokens: msg.usage.output_tokens,
  };
}

export function costUsd(u: { inputTokens: number; outputTokens: number; embeddingTokens: number }): number {
  return (
    (u.inputTokens / 1e6) * TUTOR.inputPricePerMillion +
    (u.outputTokens / 1e6) * TUTOR.outputPricePerMillion +
    (u.embeddingTokens / 1e6) * EMBEDDING.pricePerMillion
  );
}

/** Numbers only: never the question or answer text. Failures are logged, not thrown. */
export async function logUsage(row: {
  userId: string;
  tutorCourseId: string | null;
  outcome: "answered" | "not_covered" | "refused" | "error";
  model?: string | null;
  inputTokens?: number;
  outputTokens?: number;
  embeddingTokens?: number;
  topSimilarity?: number | null;
  latencyMs?: number;
}): Promise<void> {
  const inputTokens = row.inputTokens ?? 0;
  const outputTokens = row.outputTokens ?? 0;
  const embeddingTokens = row.embeddingTokens ?? 0;
  const { error } = await db()
    .from("tutor_usage")
    .insert({
      user_id: row.userId,
      tutor_course_id: row.tutorCourseId,
      outcome: row.outcome,
      model: row.model ?? null,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      embedding_tokens: embeddingTokens,
      cost_usd: costUsd({ inputTokens, outputTokens, embeddingTokens }).toFixed(6),
      top_similarity: row.topSimilarity ?? null,
      latency_ms: row.latencyMs ?? null,
    });
  if (error) console.error(JSON.stringify({ tag: "tutor_usage_log_failed", message: error.message }));
}
