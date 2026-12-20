// Pure helpers for turning pipeline transcripts (.srt) into tutor chunks.
//
// No imports beyond node built-ins, and no "@/" aliases, so the offline
// ingestion script (run with node --experimental-strip-types) and the node
// test runner can import this file directly.

export type Cue = { start: number; end: number; text: string };

export type LectureFile = {
  /** e.g. "F26_10-423_L04" */
  lectureKey: string;
  /** e.g. "F26_10-423" */
  courseCode: string;
  term: string;
  courseNumber: string;
  lectureNumber: number;
  /** _v3 / _v4 suffix, or 0 when the file has none */
  version: number;
};

export type Chapter = { seconds: number; title: string };

export type TranscriptChunk = {
  chunkIndex: number;
  text: string;
  /** seconds into the lecture where the chunk starts / ends */
  t0: number;
  t1: number;
  chapter: string | null;
};

// F26_10-423_L04.srt, F26_10-423_L04_v4.srt, and cross-listed codes such as
// F26_10-301-601_L02.srt. Anything else (translations such as
// F26_10-423_L04.es.srt, timeline/final/publish JSON) does not match.
const LECTURE_FILE = /^([FSM]\d{2})_(\d{2}-\d{3})((?:-\d{3})*)_L(\d+)(?:_v(\d+))?\.srt$/i;

export function parseLectureFilename(fileName: string): LectureFile | null {
  const m = LECTURE_FILE.exec(fileName);
  if (!m) return null;
  const term = m[1].toUpperCase();
  // A cross-listed course keeps its full code (10-301-601) in keys; the first
  // number is the one platform courses and titles use.
  const courseNumber = m[2];
  const fullNumber = `${m[2]}${m[3]}`;
  const lectureNumber = Number(m[4]);
  return {
    lectureKey: `${term}_${fullNumber}_L${m[4].padStart(2, "0")}`,
    courseCode: `${term}_${fullNumber}`,
    term,
    courseNumber,
    lectureNumber,
    version: m[5] ? Number(m[5]) : 0,
  };
}

function srtTime(s: string): number {
  const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(s.trim());
  if (!m) return NaN;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

/** Parses SRT text into cues. Tolerates CRLF, a BOM, missing index lines and blank cues. */
export function parseSrt(raw: string): Cue[] {
  const text = raw.replace(/^﻿/, "").replace(/\r/g, "");
  const cues: Cue[] = [];
  for (const block of text.trim().split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;
    const [a, b] = lines[timeIdx].split("-->");
    const start = srtTime(a);
    const end = srtTime(b);
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    const body = lines
      .slice(timeIdx + 1)
      .map((l) => l.trim())
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (body) cues.push({ start, end, text: body });
  }
  return cues;
}

/**
 * Splits a lecture into overlapping word windows (the scheme the retrieval eval
 * scored best with: ~250 words, 15% overlap). Each word gets a timestamp
 * interpolated inside its cue, so every chunk knows where in the video it is.
 * A short tail (< 30% of a window) is dropped because the previous window
 * already covers most of it.
 */
export function chunkCues(
  cues: Cue[],
  opts: { wordsPerChunk?: number; overlap?: number; chapters?: Chapter[] } = {},
): TranscriptChunk[] {
  const wordsPer = opts.wordsPerChunk ?? 250;
  const overlap = opts.overlap ?? 0.15;
  const chapters = [...(opts.chapters ?? [])].sort((x, y) => x.seconds - y.seconds);

  const words: { w: string; t0: number; t1: number }[] = [];
  for (const cue of cues) {
    const ws = cue.text.split(/\s+/).filter(Boolean);
    const span = Math.max(0, cue.end - cue.start);
    ws.forEach((w, i) => {
      words.push({ w, t0: cue.start + (span * i) / ws.length, t1: cue.start + (span * (i + 1)) / ws.length });
    });
  }

  const step = Math.max(1, Math.floor(wordsPer * (1 - overlap)));
  const out: TranscriptChunk[] = [];
  for (let i = 0; i < words.length; i += step) {
    const seg = words.slice(i, i + wordsPer);
    if (seg.length < wordsPer * 0.3 && out.length > 0) break;
    const t0 = seg[0].t0;
    out.push({
      chunkIndex: out.length,
      text: seg.map((s) => s.w).join(" "),
      t0: Math.round(t0 * 10) / 10,
      t1: Math.round(seg[seg.length - 1].t1 * 10) / 10,
      chapter: chapterAt(chapters, t0),
    });
    if (i + wordsPer >= words.length) break;
  }
  return out;
}

function chapterAt(chapters: Chapter[], seconds: number): string | null {
  let title: string | null = null;
  for (const c of chapters) {
    if (c.seconds <= seconds + 1) title = c.title;
    else break;
  }
  return title;
}

/** 3725 -> "1:02:05", 95 -> "1:35". */
export function formatTimestamp(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export type CandidateFile = LectureFile & { path: string; mtimeMs: number };

/**
 * Directories that hold superseded or unreviewed copies. The pipeline's Drive
 * layout keeps old renders under "Archive", and "First cut" / "Review previews"
 * are pre-QA. Only "Final (after QA)" content is ingested.
 */
export function isExcludedPath(path: string): boolean {
  const parts = path.split(/[\\/]/).map((p) => p.toLowerCase());
  return parts.some(
    (p) => p === "archive" || p.startsWith("first cut") || p.startsWith("review previews") || p === "__macosx",
  );
}

/**
 * One file per lecture: a path under "Final (after QA)" wins, then an
 * unsuffixed file over _vN copies, then the highest _vN, then the newest.
 */
export function pickCanonicalFiles(files: CandidateFile[]): CandidateFile[] {
  const rank = (f: CandidateFile): [number, number, number, number] => [
    /final \(after qa\)/i.test(f.path) ? 1 : 0,
    f.version === 0 ? 1 : 0,
    f.version,
    f.mtimeMs,
  ];
  const best = new Map<string, CandidateFile>();
  for (const f of files) {
    const cur = best.get(f.lectureKey);
    if (!cur) {
      best.set(f.lectureKey, f);
      continue;
    }
    const a = rank(f);
    const b = rank(cur);
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        if (a[i] > b[i]) best.set(f.lectureKey, f);
        break;
      }
    }
  }
  return [...best.values()].sort((x, y) => x.lectureKey.localeCompare(y.lectureKey));
}

/** "10-423 Generative AI, Lecture 4: Pretraining ..." -> "Generative AI". */
export function courseTitleFromLectureTitle(title: string, courseNumber: string): string | null {
  const head = title.split(/,\s*Lecture\b/i)[0]?.trim();
  if (!head) return null;
  const stripped = head.startsWith(courseNumber) ? head.slice(courseNumber.length).trim() : head;
  return stripped || null;
}

/**
 * "10-423 Generative AI, Lecture 2: Transformer Language Models" ->
 * { number: 2, title: "Lecture 2: Transformer Language Models" }. The published
 * number can differ from the file's L-number (e.g. a skipped first session),
 * and it is the one students see on YouTube, so citations use it.
 */
export function lectureTitleFromPublishTitle(title: string): { number: number; title: string } | null {
  const m = /\bLecture\s+(\d+)\s*(?::\s*(.*))?$/i.exec(title.trim());
  if (!m) return null;
  const number = Number(m[1]);
  const rest = m[2]?.trim();
  return { number, title: rest ? `Lecture ${number}: ${rest}` : `Lecture ${number}` };
}

/** A folder such as "10-423 Generative AI" anywhere in the path -> "Generative AI". */
export function courseTitleFromPath(path: string, courseNumber: string): string | null {
  for (const part of path.split(/[\\/]/)) {
    if (part.startsWith(`${courseNumber} `)) return part.slice(courseNumber.length + 1).trim() || null;
  }
  return null;
}
