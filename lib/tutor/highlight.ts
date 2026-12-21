// Finds where a retrieved chunk sits in its source document, so the tutor's
// source viewer can highlight it. Pure and alias-free: unit-tested with node's
// test runner and imported by the client viewer.
//
// PDF chunks were cut at ingestion from pdf.js text items joined with spaces,
// with animation-build pages dropped (see scripts/tutor-ingest-course.mts).
// The viewer hands us the same pdf.js items, so rebuilding the word sequence
// the same way lets us find the chunk's words and the items that hold them.

import { dropBuildPages, MAX_WORD_CHARS, splitWords } from "./course-content.ts";

/** One page's pdf.js text items, in order (textLayer.textContentItemsStr). */
export type PageItems = { page: number; items: string[] };
export type ItemRef = { page: number; item: number };

const cleanText = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, " ");
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * First exact occurrence of `needle` in `hay`; otherwise the longest
 * contiguous run of needle words found in hay (first on ties), if it is long
 * enough to be meaningful.
 */
function findRun(hay: string[], needle: string[]): { start: number; length: number; exact: boolean } | null {
  const n = needle.length;
  if (n === 0 || hay.length === 0) return null;
  outer: for (let i = 0; i + n <= hay.length; i++) {
    for (let j = 0; j < n; j++) if (hay[i + j] !== needle[j]) continue outer;
    return { start: i, length: n, exact: true };
  }
  // Longest common substring, one row of DP at a time.
  let best = { start: -1, length: 0 };
  let prev = new Array<number>(hay.length + 1).fill(0);
  for (let j = 1; j <= n; j++) {
    const cur = new Array<number>(hay.length + 1).fill(0);
    for (let i = 1; i <= hay.length; i++) {
      if (hay[i - 1] !== needle[j - 1]) continue;
      cur[i] = prev[i - 1] + 1;
      const start = i - cur[i];
      if (cur[i] > best.length || (cur[i] === best.length && start < best.start)) best = { start, length: cur[i] };
    }
    prev = cur;
  }
  if (best.length < Math.min(20, Math.ceil(n / 4))) return null;
  return { ...best, exact: false };
}

export function locateChunk(chunkText: string, pages: PageItems[]): { refs: ItemRef[]; exact: boolean } | null {
  const kept = new Set(
    dropBuildPages(pages.map((p) => ({ page: p.page, text: cleanText(p.items.join(" ")).replace(/\s+/g, " ").trim() }))).map(
      (p) => p.page,
    ),
  );
  const hay: { w: string; ref: ItemRef }[] = [];
  for (const p of pages) {
    if (!kept.has(p.page)) continue;
    p.items.forEach((s, item) => {
      for (const w of splitWords(cleanText(s))) {
        const n = norm(w);
        if (n) hay.push({ w: n, ref: { page: p.page, item } });
      }
    });
  }
  const needle = splitWords(chunkText).map(norm).filter(Boolean);
  const run = findRun(
    hay.map((h) => h.w),
    needle,
  );
  if (!run) return null;

  const refs: ItemRef[] = [];
  const seen = new Set<string>();
  for (const h of hay.slice(run.start, run.start + run.length)) {
    const key = `${h.ref.page}:${h.ref.item}`;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push(h.ref);
    }
  }
  return { refs, exact: run.exact };
}

/** Character range of the chunk inside a notes body (htmlToText output). */
export function locateInText(chunkText: string, fullText: string): { start: number; end: number } | null {
  const tokens: { w: string; start: number; end: number }[] = [];
  // Cut long words into MAX_WORD_CHARS pieces, as splitWords did at ingestion.
  for (const m of fullText.matchAll(/\S+/g)) {
    for (let i = 0; i < m[0].length; i += MAX_WORD_CHARS) {
      const piece = m[0].slice(i, i + MAX_WORD_CHARS);
      const w = norm(piece);
      if (w) tokens.push({ w, start: m.index + i, end: m.index + i + piece.length });
    }
  }
  const needle = splitWords(chunkText).map(norm).filter(Boolean);
  const run = findRun(
    tokens.map((t) => t.w),
    needle,
  );
  if (!run) return null;
  return { start: tokens[run.start].start, end: tokens[run.start + run.length - 1].end };
}
