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

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { embedTexts } from "../lib/tutor/embeddings.ts";
import {
  buildLecture,
  parsePublishJson,
  upsertTutorCourse,
  usdFor,
  writeLecture,
  type BuiltLecture,
  type PublishInfo,
} from "../lib/tutor/ingest.ts";
import {
  isExcludedPath,
  parseLectureFilename,
  pickCanonicalFiles,
  type CandidateFile,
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

function readPublishJson(srtPath: string, lectureKey: string): PublishInfo | null {
  const dir = dirname(srtPath);
  const raw = basename(srtPath).replace(/\.srt$/i, "");
  const candidates = [join(dir, `${raw}.publish.json`), join(dir, `${lectureKey}.publish.json`)];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const info = parsePublishJson(JSON.parse(readFileSync(p, "utf8")));
      if (info) return info;
    } catch {
      // fall through to the warning
    }
    console.warn(`  ! could not parse ${p}; continuing without it`);
  }
  return null;
}

type Lecture = BuiltLecture & { file: CandidateFile };

function loadLecture(file: CandidateFile): Lecture {
  const srt = readFileSync(file.path, "utf8");
  const publish = readPublishJson(file.path, file.lectureKey);
  return { ...buildLecture({ file, srt, publish, courseFolder: file.path }), file };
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

  const lectures = files.map(loadLecture).filter((l) => {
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
  let usedUsd = 0;
  const guard = {
    canSpend: (usd: number) => usedUsd + usd <= BUDGET_USD,
    spent: (usd: number) => {
      usedUsd += usd;
    },
  };

  for (const course of planned) {
    const first = course.lectures[0];
    const title = course.lectures.find((l) => l.courseTitle)?.courseTitle ?? first.file.courseNumber;
    const courseId = await upsertTutorCourse(db, {
      code: course.code,
      term: first.file.term,
      courseNumber: first.file.courseNumber,
      title,
    });
    console.log(`\n${course.code} ${title}`);

    for (const lec of course.lectures) {
      const r = await writeLecture(db, courseId, lec, embedTexts, guard);
      usedTokens += r.tokens;
      if (r.status === "unchanged") {
        skippedLectures++;
        console.log(`  = ${lec.file.lectureKey} unchanged (${r.reused} chunks)`);
        continue;
      }
      embeddedChunks += r.embedded;
      reusedChunks += r.reused;
      console.log(
        `  + ${lec.file.lectureKey} ${lec.lectureTitle.slice(0, 60)}: ${lec.chunks.length} chunks ` +
          `(${r.embedded} embedded, ${r.reused} reused)`,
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
