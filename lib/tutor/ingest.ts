// The lecture import recipe, shared by the laptop script
// (scripts/tutor-ingest.mts) and the Drive sync: transcript + publish info ->
// chunks -> embeddings -> lesson_embeddings rows.
//
// Neither file reading nor Drive access happens here; callers pass the text in.
// Keep sourceHash and contentHash formulas stable: stored rows are compared
// against them, and any change re-embeds every lecture.
//
// Alias-free on purpose: the ingestion script imports this file directly.

import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHUNKING, EMBEDDING } from "./config.ts";
import { estimateTokens, toVectorLiteral, type EmbedResult } from "./embeddings.ts";
import {
  chunkCues,
  courseTitleFromLectureTitle,
  courseTitleFromPath,
  lectureTitleFromPublishTitle,
  parseSrt,
  type Chapter,
  type LectureFile,
  type TranscriptChunk,
} from "./transcripts.ts";

export const EMBED_BATCH = 96;
export const WRITE_BATCH = 100;

export const usdFor = (tokens: number) => (tokens / 1_000_000) * EMBEDDING.pricePerMillion;

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

/** Thrown before an embedding call that the caller's spending limit refuses. */
export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

export type PublishInfo = { title?: string; topic?: string; lectureNumber?: number; chapters: Chapter[] };

/**
 * Reads the fields the tutor uses from a parsed <lecture>.publish.json.
 * Field order matters: the result is JSON-stringified into sourceHash.
 */
export function parsePublishJson(raw: unknown): PublishInfo | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  type Raw = {
    title?: unknown;
    chapters?: unknown;
    layers?: { lecture?: { chapters?: unknown; topic?: unknown; lecture_number?: unknown } };
  };
  const j = raw as Raw;
  const lecture = j.layers?.lecture;
  const list = lecture?.chapters ?? j.chapters ?? [];
  const chapters: Chapter[] = (Array.isArray(list) ? list : [])
    .filter((c: { seconds?: unknown; title?: unknown }) => typeof c?.seconds === "number" && typeof c?.title === "string")
    .map((c: { seconds: number; title: string }) => ({ seconds: c.seconds, title: c.title }));
  const title = j.title;
  const topic = lecture?.topic;
  const lectureNumber = lecture?.lecture_number;
  return {
    title: typeof title === "string" ? title : undefined,
    topic: typeof topic === "string" ? topic : undefined,
    lectureNumber: typeof lectureNumber === "number" ? lectureNumber : undefined,
    chapters,
  };
}

export type BuiltChunk = TranscriptChunk & { embedInput: string; contentHash: string };

export type BuiltLecture = {
  file: LectureFile;
  /** null when neither the publish title nor the folder name gives one */
  courseTitle: string | null;
  lectureTitle: string;
  lectureNumber: number;
  topic: string | null;
  sourceKey: string;
  sourceHash: string;
  chunks: BuiltChunk[];
  estTokens: number;
};

export function buildLecture(input: {
  file: LectureFile;
  srt: string;
  publish: PublishInfo | null;
  /** Course folder name ("10-605 Machine Learning ...") or a path containing it. */
  courseFolder?: string | null;
}): BuiltLecture {
  const { file, srt, publish: pub } = input;
  const courseTitle =
    (pub?.title && courseTitleFromLectureTitle(pub.title, file.courseNumber)) ||
    (input.courseFolder ? courseTitleFromPath(input.courseFolder, file.courseNumber) : null);
  const topic = pub?.topic ?? null;
  // Prefer the published title ("Lecture 2: Transformer Language Models"); its
  // number is the one students see, which can differ from the file's L-number.
  const published = pub?.title ? lectureTitleFromPublishTitle(pub.title) : null;
  const lectureNumber = published?.number ?? pub?.lectureNumber ?? file.lectureNumber;
  const lectureTitle = published?.title ?? `Lecture ${lectureNumber}${topic ? `: ${topic}` : ""}`;

  const raw = chunkCues(parseSrt(srt), {
    wordsPerChunk: CHUNKING.wordsPerChunk,
    overlap: CHUNKING.overlap,
    chapters: pub?.chapters ?? [],
  });
  const chunks = raw.map((c) => {
    // A one-line header tells the embedding which lecture and section the
    // words come from; the stored chunk_text stays the raw transcript.
    const header = [
      `${file.courseNumber}${courseTitle ? ` ${courseTitle}` : ""}, ${lectureTitle}`,
      c.chapter ? `Section: ${c.chapter}` : null,
    ]
      .filter(Boolean)
      .join(". ");
    const embedInput = `${header}\n${c.text}`;
    return { ...c, embedInput, contentHash: sha256(`${EMBEDDING.model}|${embedInput}`) };
  });
  return {
    file,
    courseTitle,
    lectureTitle,
    lectureNumber,
    topic,
    sourceKey: `caption:${file.lectureKey}`,
    sourceHash: sha256(`v${CHUNKING.version}|${EMBEDDING.model}|${JSON.stringify(pub ?? {})}|${srt}`),
    chunks,
    estTokens: chunks.reduce((n, c) => n + estimateTokens(c.embedInput), 0),
  };
}

/** Creates or updates the tutor course by code and returns its id. */
export async function upsertTutorCourse(
  db: SupabaseClient,
  c: { code: string; term: string; courseNumber: string; title: string },
): Promise<string> {
  const { data, error } = await db
    .from("tutor_courses")
    .upsert({ code: c.code, term: c.term, course_number: c.courseNumber, title: c.title }, { onConflict: "code" })
    .select("id")
    .single();
  if (error || !data) throw new Error(`tutor_courses upsert failed for ${c.code}: ${error?.message}`);
  return data.id as string;
}

/** Asked before each embedding batch; told what each batch actually cost. */
export type SpendGuard = { canSpend: (usd: number) => boolean; spent: (usd: number) => void };

export type WriteResult = { status: "unchanged" | "written"; embedded: number; reused: number; tokens: number };

/**
 * Stores one lecture. Skips it when every stored chunk has the same sourceHash,
 * reuses vectors whose contentHash is unchanged, embeds the rest, then upserts
 * by (source_key, chunk_index) and trims, so a lecture is never left empty
 * mid-update. Throws BudgetExceededError before a batch the guard refuses.
 */
export async function writeLecture(
  db: SupabaseClient,
  courseId: string,
  lec: BuiltLecture,
  embed: (texts: string[]) => Promise<EmbedResult>,
  guard: SpendGuard,
): Promise<WriteResult> {
  const { data: existing, error: exErr } = await db
    .from("lesson_embeddings")
    .select("chunk_index, content_hash, source_hash, embedding")
    .eq("source_key", lec.sourceKey);
  if (exErr) throw new Error(`read existing chunks failed: ${exErr.message}`);

  if (existing && existing.length === lec.chunks.length && existing.every((r) => r.source_hash === lec.sourceHash)) {
    return { status: "unchanged", embedded: 0, reused: existing.length, tokens: 0 };
  }

  const reuse = new Map<string, string>();
  for (const r of existing ?? []) if (r.embedding) reuse.set(r.content_hash, r.embedding as string);
  const toEmbed = lec.chunks.filter((c) => !reuse.has(c.contentHash));

  let tokensUsed = 0;
  const vectors = new Map<string, string>();
  for (let i = 0; i < toEmbed.length; i += EMBED_BATCH) {
    const batch = toEmbed.slice(i, i + EMBED_BATCH);
    const est = batch.reduce((n, c) => n + estimateTokens(c.embedInput), 0);
    if (!guard.canSpend(usdFor(est))) {
      throw new BudgetExceededError(`${lec.file.lectureKey}: the next embedding batch would pass the spending limit`);
    }
    const { vectors: vs, tokens } = await embed(batch.map((c) => c.embedInput));
    tokensUsed += tokens;
    guard.spent(usdFor(tokens));
    batch.forEach((c, j) => vectors.set(c.contentHash, toVectorLiteral(vs[j])));
  }

  const rows = lec.chunks.map((c) => ({
    tutor_course_id: courseId,
    source_type: "caption",
    source_key: lec.sourceKey,
    chunk_index: c.chunkIndex,
    chunk_text: c.text,
    metadata: {
      course_code: lec.file.courseCode,
      lecture_key: lec.file.lectureKey,
      lecture_number: lec.lectureNumber,
      lecture_title: lec.lectureTitle,
      topic: lec.topic,
      chapter: c.chapter,
      t0: c.t0,
      t1: c.t1,
    },
    content_hash: c.contentHash,
    source_hash: lec.sourceHash,
    embedding_model: EMBEDDING.model,
    embedding: vectors.get(c.contentHash) ?? reuse.get(c.contentHash)!,
  }));

  for (let i = 0; i < rows.length; i += WRITE_BATCH) {
    const { error } = await db
      .from("lesson_embeddings")
      .upsert(rows.slice(i, i + WRITE_BATCH), { onConflict: "source_key,chunk_index" });
    if (error) throw new Error(`write chunks failed for ${lec.file.lectureKey}: ${error.message}`);
  }
  const { error: trimErr } = await db
    .from("lesson_embeddings")
    .delete()
    .eq("source_key", lec.sourceKey)
    .gte("chunk_index", rows.length);
  if (trimErr) throw new Error(`trim failed for ${lec.file.lectureKey}: ${trimErr.message}`);

  return { status: "written", embedded: toEmbed.length, reused: rows.length - toEmbed.length, tokens: tokensUsed };
}

/** Deletes one lecture's transcript chunks. Never touches pdf, notes or quiz rows. */
export async function deleteCaptionSource(db: SupabaseClient, sourceKey: string): Promise<void> {
  if (!sourceKey.startsWith("caption:")) throw new Error(`not a caption source: ${sourceKey}`);
  const { error } = await db
    .from("lesson_embeddings")
    .delete()
    .eq("source_key", sourceKey)
    .eq("source_type", "caption");
  if (error) throw new Error(`delete failed for ${sourceKey}: ${error.message}`);
}
