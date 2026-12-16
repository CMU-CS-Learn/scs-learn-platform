// Offline ingestion for the AI tutor: lecture transcripts -> chunks -> OpenAI
// embeddings -> Supabase (lesson_embeddings).
//
//   npm run tutor:ingest -- --dir ../transcripts            # embed and store
//   npm run tutor:ingest -- --dir ../transcripts --dry-run  # plan and cost only
//   options: --budget 10 (USD cap)  --only F26_10-423,F26_17-445
//
// Reads every .srt under --dir, skips Archive / First cut / Review previews
// folders and translated or old-version copies, keeps one canonical file per
// lecture, and uses a sibling <lecture>.publish.json (if present) for the
// lecture title, topic and chapter names.
//
// Incremental and resumable: a lecture whose source hash is unchanged is
// skipped, and only chunks whose content hash is new are embedded, so re-runs
// cost nothing for unchanged material. Courses are taken whole, smallest first,
// until the budget would be exceeded; the run also stops hard if actual usage
// reaches the budget.
//
// Needs OPENAI_API_KEY, NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
// (loaded from .env.local by the npm script). Never prints any of them.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { CHUNKING, EMBEDDING } from "../lib/tutor/config.ts";
import { embedTexts, estimateTokens, toVectorLiteral } from "../lib/tutor/embeddings.ts";
import {
  chunkCues,
  courseTitleFromLectureTitle,
  courseTitleFromPath,
  lectureTitleFromPublishTitle,
  isExcludedPath,
  parseLectureFilename,
  parseSrt,
  pickCanonicalFiles,
  type CandidateFile,
  type Chapter,
  type TranscriptChunk,
} from "../lib/tutor/transcripts.ts";

// ---------- args ----------
const args = process.argv.slice(2);
function arg(name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}
const DIR = resolve(arg("dir") ?? "../transcripts");
const DRY_RUN = args.includes("--dry-run");
const BUDGET_USD = Number(arg("budget") ?? "10");
const ONLY = new Set((arg("only") ?? "").split(",").map((s) => s.trim()).filter(Boolean));
const EMBED_BATCH = 96;
const WRITE_BATCH = 100;

const usdFor = (tokens: number) => (tokens / 1_000_000) * EMBEDDING.pricePerMillion;

// ---------- discover files ----------
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.toLowerCase().endsWith(".srt")) out.push(p);
  }
  return out;
}

type PublishInfo = { title?: string; topic?: string; lectureNumber?: number; chapters: Chapter[] };

function readPublishJson(srtPath: string, lectureKey: string): PublishInfo | null {
  const dir = dirname(srtPath);
  const raw = basename(srtPath).replace(/\.srt$/i, "");
  const candidates = [join(dir, `${raw}.publish.json`), join(dir, `${lectureKey}.publish.json`)];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const j = JSON.parse(readFileSync(p, "utf8"));
      const chapters: Chapter[] = (j.layers?.lecture?.chapters ?? j.chapters ?? [])
        .filter((c: { seconds?: unknown; title?: unknown }) => typeof c?.seconds === "number" && typeof c?.title === "string")
        .map((c: { seconds: number; title: string }) => ({ seconds: c.seconds, title: c.title }));
      return {
        title: typeof j.title === "string" ? j.title : undefined,
        topic: typeof j.layers?.lecture?.topic === "string" ? j.layers.lecture.topic : undefined,
        lectureNumber: typeof j.layers?.lecture?.lecture_number === "number" ? j.layers.lecture.lecture_number : undefined,
        chapters,
      };
    } catch {
      console.warn(`  ! could not parse ${p}; continuing without it`);
    }
  }
  return null;
}

type Lecture = {
  file: CandidateFile;
  courseTitle: string | null;
  lectureTitle: string;
  lectureNumber: number;
  topic: string | null;
  sourceKey: string;
  sourceHash: string;
  chunks: (TranscriptChunk & { embedInput: string; contentHash: string })[];
  estTokens: number;
};

function sha256(s: string) {
  return createHash("sha256").update(s).digest("hex");
}

function buildLecture(file: CandidateFile): Lecture {
  const srt = readFileSync(file.path, "utf8");
  const pub = readPublishJson(file.path, file.lectureKey);
  const courseTitle =
    (pub?.title && courseTitleFromLectureTitle(pub.title, file.courseNumber)) ||
    courseTitleFromPath(file.path, file.courseNumber);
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

// ---------- main ----------
async function main() {
  if (!existsSync(DIR)) {
    console.error(`No transcripts folder at ${DIR}. Download the "Final (after QA)" folders there first.`);
    process.exit(1);
  }

  const candidates: CandidateFile[] = [];
  let skipped = 0;
  for (const p of walk(DIR)) {
    const rel = p.slice(DIR.length + 1);
    if (isExcludedPath(rel)) {
      skipped++;
      continue;
    }
    const parsed = parseLectureFilename(basename(p));
    if (!parsed) {
      skipped++;
      continue;
    }
    if (ONLY.size && !ONLY.has(parsed.courseCode)) continue;
    candidates.push({ ...parsed, path: p, mtimeMs: statSync(p).mtimeMs });
  }
  const files = pickCanonicalFiles(candidates);
  console.log(
    `Found ${candidates.length} candidate transcripts (${skipped} skipped: archive, pre-QA, translations, other), ` +
      `${files.length} distinct lectures.`,
  );

  const lectures = files.map(buildLecture).filter((l) => {
    if (l.chunks.length === 0) console.warn(`  ! ${l.file.lectureKey}: transcript is empty, skipping`);
    return l.chunks.length > 0;
  });

  // Group by course; plan within the budget (whole courses, smallest first).
  const byCourse = new Map<string, Lecture[]>();
  for (const l of lectures) byCourse.set(l.file.courseCode, [...(byCourse.get(l.file.courseCode) ?? []), l]);
  const courses = [...byCourse.entries()]
    .map(([code, ls]) => ({ code, lectures: ls, est: ls.reduce((n, l) => n + l.estTokens, 0) }))
    .sort((a, b) => a.est - b.est);

  let plannedTokens = 0;
  const planned: typeof courses = [];
  for (const c of courses) {
    if (usdFor(plannedTokens + c.est) > BUDGET_USD) {
      console.log(`  - ${c.code}: left out, would exceed the $${BUDGET_USD} budget`);
      continue;
    }
    plannedTokens += c.est;
    planned.push(c);
  }

  console.log("\nPlan (upper bound; unchanged chunks already stored cost nothing):");
  for (const c of planned.sort((a, b) => a.code.localeCompare(b.code))) {
    const chunks = c.lectures.reduce((n, l) => n + l.chunks.length, 0);
    console.log(
      `  ${c.code.padEnd(12)} ${String(c.lectures.length).padStart(3)} lectures  ${String(chunks).padStart(5)} chunks  ` +
        `~${c.est.toLocaleString()} tokens  ~$${usdFor(c.est).toFixed(4)}`,
    );
  }
  console.log(`  TOTAL ~${plannedTokens.toLocaleString()} tokens, ~$${usdFor(plannedTokens).toFixed(4)} (budget $${BUDGET_USD})`);
  if (DRY_RUN) return;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (.env.local).");
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY must be set (.env.local).");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  let usedTokens = 0;
  let embeddedChunks = 0;
  let reusedChunks = 0;
  let skippedLectures = 0;

  for (const course of planned) {
    const first = course.lectures[0];
    const title = course.lectures.find((l) => l.courseTitle)?.courseTitle ?? first.file.courseNumber;
    const { data: courseRow, error: courseErr } = await db
      .from("tutor_courses")
      .upsert(
        { code: course.code, term: first.file.term, course_number: first.file.courseNumber, title },
        { onConflict: "code" },
      )
      .select("id")
      .single();
    if (courseErr || !courseRow) throw new Error(`tutor_courses upsert failed for ${course.code}: ${courseErr?.message}`);
    const courseId = courseRow.id as string;
    console.log(`\n${course.code} ${title}`);

    for (const lec of course.lectures) {
      // Existing chunks for this source: skip entirely if the source is unchanged,
      // otherwise reuse vectors for chunks whose content hash is unchanged.
      const { data: existing, error: exErr } = await db
        .from("lesson_embeddings")
        .select("chunk_index, content_hash, source_hash, embedding")
        .eq("source_key", lec.sourceKey);
      if (exErr) throw new Error(`read existing chunks failed: ${exErr.message}`);

      if (
        existing &&
        existing.length === lec.chunks.length &&
        existing.every((r) => r.source_hash === lec.sourceHash)
      ) {
        skippedLectures++;
        console.log(`  = ${lec.file.lectureKey} unchanged (${existing.length} chunks)`);
        continue;
      }

      const reuse = new Map<string, string>();
      for (const r of existing ?? []) if (r.embedding) reuse.set(r.content_hash, r.embedding as string);
      const toEmbed = lec.chunks.filter((c) => !reuse.has(c.contentHash));

      const vectors = new Map<string, string>();
      for (let i = 0; i < toEmbed.length; i += EMBED_BATCH) {
        const batch = toEmbed.slice(i, i + EMBED_BATCH);
        const est = batch.reduce((n, c) => n + estimateTokens(c.embedInput), 0);
        if (usdFor(usedTokens + est) > BUDGET_USD) {
          throw new Error(`Stopping: the next batch would pass the $${BUDGET_USD} budget (used ${usedTokens} tokens).`);
        }
        const { vectors: vs, tokens } = await embedTexts(batch.map((c) => c.embedInput));
        usedTokens += tokens;
        batch.forEach((c, j) => vectors.set(c.contentHash, toVectorLiteral(vs[j])));
      }
      embeddedChunks += toEmbed.length;
      reusedChunks += lec.chunks.length - toEmbed.length;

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

      // Upsert by (source_key, chunk_index), then trim chunks past the new end,
      // so a source is never left empty mid-update.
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

      console.log(
        `  + ${lec.file.lectureKey} ${lec.lectureTitle.slice(0, 60)}: ${rows.length} chunks ` +
          `(${toEmbed.length} embedded, ${rows.length - toEmbed.length} reused)`,
      );
    }

    await db.from("tutor_courses").update({ lecture_count: course.lectures.length }).eq("id", courseId);
  }

  console.log(
    `\nDone. ${embeddedChunks} chunks embedded, ${reusedChunks} reused, ${skippedLectures} lectures unchanged. ` +
      `OpenAI usage: ${usedTokens.toLocaleString()} tokens, ~$${usdFor(usedTokens).toFixed(4)}.`,
  );
}

main().catch((err) => {
  console.error(`\nIngestion failed: ${(err as Error).message}`);
  process.exit(1);
});
