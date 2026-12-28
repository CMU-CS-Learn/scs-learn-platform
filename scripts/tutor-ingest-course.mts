// Offline ingestion for the AI tutor from a course that already lives on the
// platform: slide PDFs (from Supabase storage), course notes (body_html) and a
// per-unit outline of lesson titles -> chunks -> OpenAI embeddings ->
// lesson_embeddings, linked to the platform course through tutor_courses.
//
//   npm run tutor:ingest-course -- --course 02-180            # embed and store
//   npm run tutor:ingest-course -- --course 02-180 --dry-run  # plan and cost only
//   options: --budget 1 (USD cap)
//
// Reads published lessons only, skips units named like a test unit, skips
// answer-key, solution and exercise-walkthrough files, and embeds each distinct PDF once even when it
// is attached to several lessons. Lecture videos are YouTube links with no
// words in the database, so they contribute only their lesson titles (outline).
// Quiz questions are not embedded here.
//
// Incremental like the transcript script: unchanged sources are skipped and
// unchanged chunks reuse their stored vectors.
//
// Needs OPENAI_API_KEY, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
// (loaded from .env.local by the npm script). Never prints any of them.

import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import Anthropic from "@anthropic-ai/sdk";
import { createCanvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { CHUNKING, EMBEDDING } from "../lib/tutor/config.ts";
import { embedTexts, estimateTokens, toVectorLiteral } from "../lib/tutor/embeddings.ts";
import { pdfSourceKey } from "../lib/tutor/source-key.ts";
import {
  chunkPages,
  displayFileName,
  htmlToText,
  isAnswerFile,
  pageLabel,
  dropBuildPages,
  type PageText,
} from "../lib/tutor/course-content.ts";

const args = process.argv.slice(2);
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const COURSE = arg("course");
const DRY_RUN = args.includes("--dry-run");
const BUDGET_USD = Number(arg("budget") ?? "1");
const BUCKET = "lesson-media";
const EMBED_BATCH = 96;
const WRITE_BATCH = 100;
const usdFor = (tokens: number) => (tokens / 1_000_000) * EMBEDDING.pricePerMillion;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

type Chunk = { chunkIndex: number; text: string; embedInput: string; contentHash: string; meta: Record<string, unknown> };
type Source = {
  key: string;
  type: "pdf" | "notes";
  label: string;
  lessonId: string | null;
  blockId: string | null;
  hash: string;
  chunks: Chunk[];
};

async function pdfPages(data: Uint8Array): Promise<PageText[]> {
  const doc = await getDocument({ data, verbosity: 0 }).promise;
  const pages: PageText[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const content = await (await doc.getPage(i)).getTextContent();
    const text = content.items
      .map((it) => ("str" in it ? it.str : ""))
      .join(" ")
      // Postgres text cannot hold NUL; other control characters are noise.
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    pages.push({ page: i, text });
  }
  await doc.loadingTask?.destroy?.();
  return pages;
}

// Fallback for scanned or handwritten PDFs with no text layer: render each
// page and have Claude transcribe it (far better than OCR on handwriting).
// Returns [] without ANTHROPIC_API_KEY, so ingestion skips the file as before.
const TRANSCRIBE_MODEL = "claude-haiku-5-5";
async function ocrPages(data: Uint8Array): Promise<PageText[]> {
  if (!process.env.ANTHROPIC_API_KEY) return [];
  const client = new Anthropic();
  const doc = await getDocument({ data, verbosity: 0 }).promise;
  const pages: PageText[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(2.5, 1568 / Math.max(base.width, base.height)) });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await page.render({ canvasContext: ctx as any, viewport, canvas: canvas as any }).promise;
    const msg = await client.messages.create({
      model: TRANSCRIBE_MODEL,
      max_tokens: 2000,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: canvas.toBuffer("image/png").toString("base64") } },
          { type: "text", text: "Transcribe this page of course notes exactly as written, in reading order. Write math in plain LaTeX-style text (e.g. D_{i,j}, (D_{i,k} + D_{j,k} - D_{i,j})/2). Describe any diagram in one short bracketed line. Output only the transcription." },
        ],
      }],
    });
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join(" ")
      .replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
    pages.push({ page: i, text });
  }
  await doc.loadingTask?.destroy?.();
  return pages;
}

async function main() {
  if (!COURSE) throw new Error("Pass --course <platform course code>, e.g. --course 02-180");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (.env.local).");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  // ---------- read the course ----------
  const { data: course, error: cErr } = await db.from("courses").select("id, code, title").eq("code", COURSE).single();
  if (cErr || !course) throw new Error(`course ${COURSE} not found: ${cErr?.message}`);

  const { data: unitsRaw, error: uErr } = await db
    .from("units")
    .select("id, title, position")
    .eq("course_id", course.id)
    .order("position");
  if (uErr) throw new Error(`units: ${uErr.message}`);
  const units = (unitsRaw ?? []).filter((u) => !/\btest unit\b/i.test(u.title ?? ""));

  const { data: lessonsRaw, error: lErr } = await db
    .from("lessons")
    .select("id, unit_id, title, position, is_published")
    .in(
      "unit_id",
      units.map((u) => u.id),
    )
    .eq("is_published", true)
    .order("position");
  if (lErr) throw new Error(`lessons: ${lErr.message}`);
  const lessons = lessonsRaw ?? [];

  const { data: blocks, error: bErr } = await db
    .from("lesson_blocks")
    .select("id, lesson_id, kind, title, body_html, render_mode, position")
    .in(
      "lesson_id",
      lessons.map((l) => l.id),
    )
    .order("position");
  if (bErr) throw new Error(`lesson_blocks: ${bErr.message}`);

  const { data: attachments, error: aErr } = await db
    .from("attachments")
    .select("id, lesson_block_id, name, storage_path, content_type")
    .in(
      "lesson_block_id",
      (blocks ?? []).filter((b) => b.kind === "slide_file").map((b) => b.id),
    )
    .not("storage_path", "is", null);
  if (aErr) throw new Error(`attachments: ${aErr.message}`);

  const lessonById = new Map(lessons.map((l) => [l.id, l]));
  const unitById = new Map(units.map((u) => [u.id, u]));
  const blockById = new Map((blocks ?? []).map((b) => [b.id, b]));
  const unitOf = (lessonId: string) => unitById.get(lessonById.get(lessonId)!.unit_id);

  const header = (lessonTitle: string, where: string) => `${course.code}. Lesson: ${lessonTitle}. ${where}`;
  const finish = (embedInput: string) => sha256(`${EMBEDDING.model}|${embedInput}`);
  const sources: Source[] = [];
  let skippedAnswer = 0;
  let skippedEmpty = 0;

  // ---------- slide PDFs (each distinct file once) ----------
  const seenPaths = new Set<string>();
  for (const a of attachments ?? []) {
    const path = a.storage_path as string;
    if (seenPaths.has(path) || !/\.pdf$/i.test(path)) continue;
    seenPaths.add(path);
    if (isAnswerFile(a.name ?? "") || isAnswerFile(path)) {
      skippedAnswer++;
      continue;
    }
    const block = blockById.get(a.lesson_block_id)!;
    const lesson = lessonById.get(block.lesson_id)!;
    const fileName = displayFileName(a.name ?? path.split("/").pop()!);

    const { data: blob, error: dErr } = await db.storage.from(BUCKET).download(path);
    if (dErr || !blob) {
      console.warn(`  ! could not download ${fileName}: ${dErr?.message}`);
      continue;
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let pages: PageText[];
    try {
      pages = dropBuildPages(await pdfPages(bytes.slice()));
    } catch (e) {
      console.warn(`  ! could not read ${fileName}: ${(e as Error).message}`);
      continue;
    }
    let raw = chunkPages(pages, { wordsPerChunk: CHUNKING.wordsPerChunk, overlap: CHUNKING.overlap });
    let ocr = false;
    if (raw.length === 0) {
      console.log(`  … ${fileName}: no text layer, transcribing with Claude`);
      pages = dropBuildPages(await ocrPages(bytes.slice()));
      raw = chunkPages(pages, { wordsPerChunk: CHUNKING.wordsPerChunk, overlap: CHUNKING.overlap });
      ocr = raw.length > 0;
    }
    if (raw.length === 0) {
      skippedEmpty++;
      console.warn(`  ! ${fileName}: no extractable text (image-only slides?), skipping`);
      continue;
    }
    const chunks = raw.map((c) => {
      const where = `Slides "${fileName}", ${pageLabel(c.pageStart, c.pageEnd)}`;
      const embedInput = `${header(lesson.title, where)}\n${c.text}`;
      return {
        chunkIndex: c.chunkIndex,
        text: c.text,
        embedInput,
        contentHash: finish(embedInput),
        meta: { page_start: c.pageStart, page_end: c.pageEnd, chapter: where, ...(ocr ? { transcribed: true } : {}) },
      };
    });
    sources.push({
      key: pdfSourceKey(course.code, path),
      type: "pdf",
      label: `${lesson.title} — ${fileName} (${pages.length} pages)`,
      lessonId: lesson.id,
      blockId: block.id,
      hash: sha256(`v${CHUNKING.version}|${EMBEDDING.model}|${lesson.title}|${JSON.stringify(pages)}`),
      chunks,
    });
  }

  // ---------- course notes and any block with text in body_html ----------
  for (const b of blocks ?? []) {
    if (!b.body_html || b.kind === "question_group") continue;
    const text = htmlToText(b.body_html);
    if (!text) continue;
    const lesson = lessonById.get(b.lesson_id)!;
    const raw = chunkPages([{ page: 1, text }], { wordsPerChunk: CHUNKING.wordsPerChunk, overlap: CHUNKING.overlap });
    const where = b.kind === "course_notes" ? "Course notes" : `Slide notes${b.title ? ` "${b.title}"` : ""}`;
    sources.push({
      key: `notes:${b.id}`,
      type: "notes",
      label: `${lesson.title} — ${where}`,
      lessonId: lesson.id,
      blockId: b.id,
      hash: sha256(`v${CHUNKING.version}|${EMBEDDING.model}|${lesson.title}|${text}`),
      chunks: raw.map((c) => {
        const embedInput = `${header(lesson.title, where)}\n${c.text}`;
        return { chunkIndex: c.chunkIndex, text: c.text, embedInput, contentHash: finish(embedInput), meta: { chapter: where } };
      }),
    });
  }

  // ---------- outline: one source per unit listing its lessons ----------
  for (const u of units) {
    const ls = lessons.filter((l) => l.unit_id === u.id);
    if (ls.length === 0) continue;
    const text = `Unit: ${u.title}. Lessons in this unit, in order: ${ls.map((l) => l.title).join("; ")}.`;
    const embedInput = `${course.code} course outline. ${text}`;
    sources.push({
      key: `outline:${u.id}`,
      type: "notes",
      label: `Outline — ${u.title}`,
      lessonId: ls[0].id,
      blockId: null,
      hash: sha256(`v${CHUNKING.version}|${EMBEDDING.model}|${embedInput}`),
      chunks: [{ chunkIndex: 0, text, embedInput, contentHash: finish(embedInput), meta: { chapter: "Course outline", outline: true } }],
    });
  }

  // ---------- plan ----------
  const estTokens = sources.reduce((n, s) => n + s.chunks.reduce((m, c) => m + estimateTokens(c.embedInput), 0), 0);
  console.log(`\n${course.code}: ${units.length} units, ${lessons.length} published lessons.`);
  for (const s of sources) console.log(`  ${s.type.padEnd(5)} ${String(s.chunks.length).padStart(3)} chunks  ${s.label}`);
  console.log(
    `\n${sources.length} sources, ${sources.reduce((n, s) => n + s.chunks.length, 0)} chunks, ` +
      `~${estTokens.toLocaleString()} tokens, ~$${usdFor(estTokens).toFixed(4)} (budget $${BUDGET_USD}). ` +
      `Skipped: ${skippedAnswer} answer files, ${skippedEmpty} PDFs without text.`,
  );
  if (usdFor(estTokens) > BUDGET_USD) throw new Error("Estimated cost is over the budget; raise --budget to continue.");
  if (DRY_RUN) return;
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY must be set (.env.local).");

  // ---------- write ----------
  const lessonCount = new Set(sources.filter((s) => s.type === "pdf" || !s.key.startsWith("outline:")).map((s) => s.lessonId)).size;
  const { data: tc, error: tcErr } = await db
    .from("tutor_courses")
    .upsert(
      { code: course.code, term: "", course_number: course.code, title: course.title, platform_course_id: course.id },
      { onConflict: "code" },
    )
    .select("id")
    .single();
  if (tcErr || !tc) throw new Error(`tutor_courses upsert failed: ${tcErr?.message}`);

  let usedTokens = 0;
  let embedded = 0;
  let unchanged = 0;
  for (const s of sources) {
    const { data: existing, error: exErr } = await db
      .from("lesson_embeddings")
      .select("chunk_index, content_hash, source_hash, embedding")
      .eq("source_key", s.key);
    if (exErr) throw new Error(`read existing chunks failed: ${exErr.message}`);
    if (existing && existing.length === s.chunks.length && existing.every((r) => r.source_hash === s.hash)) {
      unchanged++;
      continue;
    }
    const reuse = new Map<string, string>();
    for (const r of existing ?? []) if (r.embedding) reuse.set(r.content_hash, r.embedding as string);
    const toEmbed = s.chunks.filter((c) => !reuse.has(c.contentHash));
    const vectors = new Map<string, string>();
    for (let i = 0; i < toEmbed.length; i += EMBED_BATCH) {
      const batch = toEmbed.slice(i, i + EMBED_BATCH);
      if (usdFor(usedTokens + batch.reduce((n, c) => n + estimateTokens(c.embedInput), 0)) > BUDGET_USD) {
        throw new Error(`Stopping: the next batch would pass the $${BUDGET_USD} budget.`);
      }
      const { vectors: vs, tokens } = await embedTexts(batch.map((c) => c.embedInput));
      usedTokens += tokens;
      batch.forEach((c, j) => vectors.set(c.contentHash, toVectorLiteral(vs[j])));
    }
    embedded += toEmbed.length;

    const rows = s.chunks.map((c) => {
      const lesson = s.lessonId ? lessonById.get(s.lessonId) : null;
      return {
        tutor_course_id: tc.id,
        lesson_id: s.lessonId,
        lesson_block_id: s.blockId,
        source_type: s.type,
        source_key: s.key,
        chunk_index: c.chunkIndex,
        chunk_text: c.text,
        metadata: {
          course_code: course.code,
          // lecture_title / chapter are what the chat shows as the citation.
          lecture_title: c.meta.outline ? `Unit: ${unitOf(s.lessonId!)?.title}` : lesson?.title,
          unit_title: s.lessonId ? unitOf(s.lessonId)?.title : null,
          lesson_id: s.lessonId,
          ...c.meta,
        },
        content_hash: c.contentHash,
        source_hash: s.hash,
        embedding_model: EMBEDDING.model,
        embedding: vectors.get(c.contentHash) ?? reuse.get(c.contentHash)!,
      };
    });
    for (let i = 0; i < rows.length; i += WRITE_BATCH) {
      const { error } = await db.from("lesson_embeddings").upsert(rows.slice(i, i + WRITE_BATCH), { onConflict: "source_key,chunk_index" });
      if (error) throw new Error(`write chunks failed for ${s.label}: ${error.message}`);
    }
    const { error: trimErr } = await db.from("lesson_embeddings").delete().eq("source_key", s.key).gte("chunk_index", rows.length);
    if (trimErr) throw new Error(`trim failed for ${s.label}: ${trimErr.message}`);
    console.log(`  + ${s.label}: ${rows.length} chunks (${toEmbed.length} embedded)`);
  }
  await db.from("tutor_courses").update({ lecture_count: lessonCount }).eq("id", tc.id);

  console.log(
    `\nDone. ${embedded} chunks embedded, ${unchanged} sources unchanged. ` +
      `OpenAI usage: ${usedTokens.toLocaleString()} tokens, ~$${usdFor(usedTokens).toFixed(4)}.`,
  );
}

main().catch((err) => {
  console.error(`\nIngestion failed: ${(err as Error).message}`);
  process.exit(1);
});
