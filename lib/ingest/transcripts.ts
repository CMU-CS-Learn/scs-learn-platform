// Lecture transcripts (pure: no AI, no I/O, so transcripts.test.ts runs under
// plain node). Parses .srt/.vtt captions and turns the segment boundaries the
// model proposes into clean, contiguous clips.

export type Cue = { startSec: number; endSec: number; text: string };

/** Timestamped text the model reads: one line per ~chunkSec of speech. */
export type TranscriptChunk = { startSec: number; text: string };

export type Clip = { title: string; keyIdea: string; startSec: number; endSec: number };

/** Clip lengths the template asks for (seconds). */
export const CLIP_SECONDS = { min: 3 * 60, max: 15 * 60, mergeBelow: 2 * 60 } as const;

function toSeconds(stamp: string): number | null {
  const m = stamp.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number((m[4] ?? "0").padEnd(3, "0")) / 1000;
}

/** Cues from an .srt or .vtt file, in time order. Tags and blank cues are dropped. */
export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/^﻿/, "").replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const timing = lines.findIndex((line) => line.includes("-->"));
    if (timing < 0) continue;
    const [from, to] = lines[timing]!.split("-->").map((part) => part.trim().split(/\s+/)[0] ?? "");
    const startSec = toSeconds(from ?? "");
    const endSec = toSeconds(to ?? "");
    const body = lines
      .slice(timing + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (startSec === null || endSec === null || !body) continue;
    cues.push({ startSec, endSec, text: body });
  }
  return cues.sort((a, b) => a.startSec - b.startSec);
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, "0");
  return `${h ? `${h}:` : ""}${mm}:${String(s % 60).padStart(2, "0")}`;
}

export function transcriptEnd(cues: Cue[]): number {
  return cues.reduce((end, cue) => Math.max(end, cue.endSec), 0);
}

/** Cues grouped into ~chunkSec lines, so a 50-minute lecture is ~70 timestamped lines. */
export function chunkTranscript(cues: Cue[], chunkSec = 45): TranscriptChunk[] {
  const chunks: TranscriptChunk[] = [];
  for (const cue of cues) {
    const last = chunks.at(-1);
    if (last && cue.startSec - last.startSec < chunkSec) last.text += ` ${cue.text}`;
    else chunks.push({ startSec: cue.startSec, text: cue.text });
  }
  return chunks;
}

/** What was said between two times. */
export function transcriptText(cues: Cue[], startSec: number, endSec: number): string {
  return cues
    .filter((cue) => cue.startSec >= startSec - 0.5 && cue.startSec < endSec)
    .map((cue) => cue.text)
    .join(" ");
}

/** Recording files named "(first cut)" may not match the final upload's timing. */
export function isFirstCut(fileName: string): boolean {
  return /first[\s_-]*cut/i.test(fileName);
}

const digits = (text: string) => text.replace(/\D/g, "");

/**
 * The transcript files for this course out of a shared folder that may hold
 * several courses' (one subfolder each): files whose name or folder carries
 * the course code. Every subtitle file when none do.
 */
export function transcriptFilesForCourse<F extends { name: string; folderPath: string[] }>(files: F[], courseCode: string): F[] {
  const subtitles = files.filter((f) => /\.(srt|vtt)$/i.test(f.name));
  const code = digits(courseCode);
  if (code.length < 3) return subtitles;
  const mine = subtitles.filter((f) => [f.name, ...f.folderPath].some((part) => digits(part).includes(code)));
  return mine.length > 0 ? mine : subtitles;
}

/**
 * The model's proposed clip starts -> contiguous clips covering [first start,
 * lecture end]. Starts snap to the nearest chunk start (a real sentence
 * boundary), duplicates and out-of-range starts go, and a clip shorter than
 * CLIP_SECONDS.mergeBelow folds into the one before it. Logistics clips the
 * model marked are dropped (their time is simply skipped).
 */
export function cleanClips(
  proposed: { title: string; keyIdea: string; startSec: number; isLogistics: boolean }[],
  chunks: TranscriptChunk[],
  endSec: number
): Clip[] {
  if (chunks.length === 0 || endSec <= 0) return [];
  const snap = (sec: number) =>
    chunks.reduce((best, chunk) => (Math.abs(chunk.startSec - sec) < Math.abs(best - sec) ? chunk.startSec : best), chunks[0]!.startSec);

  const starts: { title: string; keyIdea: string; startSec: number; isLogistics: boolean }[] = [];
  for (const p of [...proposed].filter((p) => Number.isFinite(p.startSec)).sort((a, b) => a.startSec - b.startSec)) {
    if (p.startSec < 0 || p.startSec >= endSec) continue;
    const startSec = snap(p.startSec);
    if (starts.some((s) => s.startSec === startSec)) continue;
    starts.push({ ...p, title: p.title.trim(), keyIdea: p.keyIdea.trim(), startSec });
  }

  const withEnds = starts.map((s, i) => ({ ...s, endSec: starts[i + 1]?.startSec ?? endSec }));
  const clips: (Clip & { isLogistics: boolean })[] = [];
  for (const clip of withEnds) {
    const prev = clips.at(-1);
    if (prev && !prev.isLogistics && !clip.isLogistics && clip.endSec - clip.startSec < CLIP_SECONDS.mergeBelow) {
      prev.endSec = clip.endSec;
      continue;
    }
    clips.push(clip);
  }
  // A too-short first clip folds forward instead.
  if (clips.length > 1 && !clips[0]!.isLogistics && !clips[1]!.isLogistics && clips[0]!.endSec - clips[0]!.startSec < CLIP_SECONDS.mergeBelow) {
    clips[1]!.startSec = clips[0]!.startSec;
    clips.shift();
  }
  return clips.filter((c) => !c.isLogistics && c.title).map(({ title, keyIdea, startSec, endSec }) => ({ title, keyIdea, startSec, endSec }));
}

/** A YouTube watch URL that plays only [startSec, endSec) in the lesson player. */
export function clipUrl(watchUrl: string, startSec: number, endSec: number): string {
  const url = new URL(watchUrl);
  url.searchParams.set("start", String(Math.floor(startSec)));
  url.searchParams.set("end", String(Math.ceil(endSec)));
  return url.toString();
}

/** Clips longer than this are cut evenly, without the AI. */
export const FALLBACK_SPLIT_SECONDS = CLIP_SECONDS.max * 1.5;

/**
 * Cuts any clip over FALLBACK_SPLIT_SECONDS into even parts of about 10
 * minutes, at chunk starts (the transcript's pauses). The last resort when
 * the AI leaves a lecture uncut: "While loops (part 2 of 6)".
 */
export function splitLongClips(clips: Clip[], chunks: TranscriptChunk[]): Clip[] {
  const target = (CLIP_SECONDS.min + CLIP_SECONDS.max) / 2 + 60; // ~10 min
  return clips.flatMap((clip) => {
    const length = clip.endSec - clip.startSec;
    if (length <= FALLBACK_SPLIT_SECONDS) return [clip];
    const parts = Math.max(2, Math.round(length / target));
    const starts = [clip.startSec];
    for (let i = 1; i < parts; i++) {
      const ideal = clip.startSec + (length * i) / parts;
      const inside = chunks.map((c) => c.startSec).filter((s) => s > starts.at(-1)! + CLIP_SECONDS.min && s < clip.endSec - CLIP_SECONDS.min);
      if (inside.length === 0) break;
      starts.push(inside.reduce((best, s) => (Math.abs(s - ideal) < Math.abs(best - ideal) ? s : best)));
    }
    return starts.map((startSec, i) => ({
      title: starts.length > 1 ? `${clip.title} (part ${i + 1} of ${starts.length})` : clip.title,
      keyIdea: clip.keyIdea,
      startSec,
      endSec: starts[i + 1] ?? clip.endSec,
    }));
  });
}
