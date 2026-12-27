// Mark tags the tutor writes into its answer, and where a quoted phrase sits
// on a page. Shared by the browser and the server, so it stays alias-free and
// DOM-free.

import type { WordBox } from "./circle.ts";
import { MARKUP } from "./config.ts";

export type MarkStyle = "highlight" | "underline" | "circle" | "arrow";
/** Fractions (0 to 1) of the page image, from its top-left corner. */
export type Box = { x0: number; y0: number; x1: number; y1: number };
/** Exactly one of `words` and `box` is set. */
export type Mark = { n: number; style: MarkStyle; words?: string; box?: Box };

const MAX_PHRASE_WORDS = 12;
const NUM = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
const PARSE = new RegExp(
  String.raw`^⟦mark\s+(\d+)(?:\s+(highlight|underline|circle|arrow))?\s+(?:"([\s\S]*)"|box=${NUM},${NUM},${NUM},${NUM}(?:\s+"[^"]*")?)\s*⟧$`,
);

/**
 * One whole tag, `⟦` to `⟧`; malformed ones are null. A missing style defaults
 * (highlight for words, circle for a box), and words after a box are ignored.
 */
export function parseMarkTag(tag: string): Mark | null {
  const m = PARSE.exec(tag);
  if (!m) return null;
  const n = Number(m[1]);
  const words3 = m[3];
  const style = (m[2] ?? (words3 !== undefined ? "highlight" : "circle")) as MarkStyle;
  if (words3 !== undefined) {
    const words = words3.trim();
    // Only tokens with a letter count: pdf text splits math into "O(", "n", "2", ")".
    const count = words.split(/\s+/).filter((t) => /\p{L}/u.test(t)).length;
    return words && count <= MAX_PHRASE_WORDS ? { n, style, words } : null;
  }
  const [x0, y0, x1, y1] = m.slice(4, 8).map(Number);
  const valid = n === 0 && [x0, y0, x1, y1].every((v) => v <= 1) && x1 > x0 && y1 > y0;
  return valid ? { n, style, box: { x0, y0, x1, y1 } } : null;
}

// A tag is anything from "⟦mark" to "⟧" within maxTagChars, valid or not;
// other ⟦…⟧ is ordinary text. 7 and 6 count its fixed characters.
const TAG = String.raw`⟦mark(?:\s[^⟦⟧]{0,${MARKUP.maxTagChars - 7}})?⟧`;
const IS_TAG = new RegExp(`^${TAG}$`);
// A tag cut off at the end of a finished text: "⟦", part of "⟦mark", or an unclosed tag.
const UNCLOSED = new RegExp(String.raw`⟦(?:mark(?:\s[^⟦⟧]{0,${MARKUP.maxTagChars - 6}})?|m(?:ar?)?)?$`);
// The same for held stream text, which starts with "⟦". It stops at its line,
// so that a note the server sends after a cut-off answer (" …", then new
// lines) survives.
const CUT_OFF = /^⟦(?:mark[^⟦⟧\n]*|(?:m(?:ar?)?)?(?=(?: …)?(?:\n|$)))/;
const ANY_TAG = new RegExp(TAG);

/**
 * Splits streamed answer text into visible text and marks. A `⟦` is held back
 * until its `⟧` arrives, or until it is too long to be a tag; then it is
 * released, unless it starts "⟦mark": that line is dropped.
 */
export function createMarkStream(maxMarks: number = MARKUP.maxMarks) {
  let held = ""; // empty, or starts with "⟦"
  let count = 0;
  let skipping = false; // inside an over-long tag, which is not shown

  function push(chunk: string): { text: string; marks: Mark[] } {
    let text = "";
    const marks: Mark[] = [];
    held += chunk;
    while (held) {
      if (skipping) {
        const stop = held.search(/[\n⟦⟧]/);
        if (stop < 0) {
          held = "";
          break;
        }
        held = held.slice(held[stop] === "⟧" ? stop + 1 : stop);
        skipping = false;
        continue;
      }
      const open = held.indexOf("⟦");
      if (open !== 0) {
        const cut = open < 0 ? held.length : open;
        text += held.slice(0, cut);
        held = held.slice(cut);
        continue;
      }
      const next = held.slice(1).search(/[⟦⟧]/) + 1; // 0 when neither is there
      const length = next || held.length; // of the tag before any closing bracket
      if (length > MARKUP.maxTagChars) {
        if (held.startsWith("⟦mark")) {
          held = held.slice(1); // past the bracket, which the skip would stop at
          skipping = true;
        } else {
          text += held.slice(0, length);
          held = held.slice(length);
        }
      } else if (next === 0) {
        break;
      } else if (held[next] === "⟦") {
        // The earlier bracket was a stray; a tag may start at this one.
        text += held.slice(0, next);
        held = held.slice(next);
      } else {
        const span = held.slice(0, next + 1);
        held = held.slice(next + 1);
        if (!IS_TAG.test(span)) {
          text += span;
          continue;
        }
        const mark = parseMarkTag(span);
        if (mark && count < maxMarks) {
          marks.push(mark);
          count++;
        }
      }
    }
    return { text, marks };
  }

  /** The stream is over: an unfinished tag is dropped, other held text kept. */
  function end(): { text: string; marks: Mark[] } {
    const text = held.replace(CUT_OFF, "");
    held = "";
    skipping = false;
    return { text, marks: [] };
  }

  return { push, end };
}

/**
 * Evidence mode, applied on the server to Claude's raw stream: only word marks
 * survive, all as underlines, at most `maxMarks`; any other tag is removed.
 * The text passes through with the kept tags written back in place.
 */
export function createEvidenceFilter(maxMarks: number) {
  const inner = createMarkStream(Number.MAX_SAFE_INTEGER);
  let kept = 0;
  function out({ text, marks }: { text: string; marks: Mark[] }): string {
    let tags = "";
    for (const m of marks) {
      if (m.words === undefined || kept >= maxMarks) continue;
      kept++;
      tags += `⟦mark ${m.n} underline "${m.words}"⟧`;
    }
    return text + tags;
  }
  // Each piece ends at most at one "⟧", so a kept tag is written back where it was.
  const push = (chunk: string) =>
    chunk
      .split(/(?<=⟧)/)
      .map((piece) => out(inner.push(piece)))
      .join("");
  return { push, end: () => out(inner.end()) };
}

/**
 * A finished answer without its tags; spaces around a removed tag collapse.
 * Linear time: it also runs on history sent by the client.
 */
export function stripMarks(text: string): string {
  // A regex such as / *TAG/ would backtrack quadratically over long space runs,
  // so split on the tags and trim the spaces beside them by hand.
  const parts = text.split(ANY_TAG);
  const last = parts.length - 1;
  let out = "";
  let spaced = false; // the run of tags being removed had a space beside it
  for (let i = 0; i <= last; i++) {
    const part = parts[i];
    let from = 0;
    let to = part.length;
    if (i > 0) while (from < to && part[from] === " ") from++;
    if (i < last) while (to > from && part[to - 1] === " ") to--;
    if (from > 0) spaced = true;
    if (i > 0 && i < last && from === to) continue; // the run goes on
    if (i > 0 && spaced) out += " ";
    out += part.slice(from, to);
    spaced = to < part.length;
  }
  return out.replace(UNCLOSED, "");
}

export type PlaceContext = {
  sources: {
    n: number;
    viewable: boolean;
    place: { openBlock: boolean; pageStart: number | null; pageEnd: number | null };
  }[];
  /** Where excerpt 0 is: the open view, or the circled page. */
  openBlock: { blockId: string; page: number | null } | null;
  /** The server took excerpt 0; always true for a circle. */
  openAccepted: boolean;
};

export type Placement =
  | { kind: "open"; blockId: string; pages: [number, number] | null }
  | { kind: "remote"; sourceN: number }
  | { kind: "drop" };

/** Where a mark is drawn: on the open lesson, in another source, or nowhere. */
export function placeMark(mark: Mark, { sources, openBlock, openAccepted }: PlaceContext): Placement {
  const onOpen = (start: number | null, end: number | null): Placement =>
    openBlock
      ? { kind: "open", blockId: openBlock.blockId, pages: start !== null && end !== null ? [start, end] : null }
      : { kind: "drop" };
  if (mark.n === 0) return openAccepted ? onOpen(openBlock?.page ?? null, openBlock?.page ?? null) : { kind: "drop" };
  const source = sources.find((s) => s.n === mark.n);
  if (!source) return { kind: "drop" };
  if (source.place.openBlock) return onOpen(source.place.pageStart, source.place.pageEnd);
  return source.viewable ? { kind: "remote", sourceN: source.n } : { kind: "drop" };
}

// As in highlight.ts.
const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Indices of the boxes holding `phrase`, in reading order. Words are compared
 * joined together, so a word pdf.js split in two still matches. A match on
 * box edges wins; otherwise one inside a box ("attention" in "self-attention")
 * takes the whole box. If the phrase is not there, the longest run of its
 * words is used when that is at least 60% of them (and two or more).
 */
export function findPhrase(boxes: WordBox[], phrase: string): number[] | null {
  const words = phrase.split(/\s+/).map(norm).filter(Boolean);
  if (words.length === 0) return null;
  const byLine = boxes
    .map((_, i) => i)
    .sort((a, b) => boxes[a].line - boxes[b].line || boxes[a].x - boxes[b].x);
  // Reading line by line mixes columns (a text box beside a diagram), so
  // also try reading each column top to bottom.
  return matchIn(boxes, byLine, words) ?? matchIn(boxes, columnOrder(boxes, byLine), words);
}

/**
 * Boxes column by column: each line is cut where a gap wider than twice the
 * line's height separates words, and the pieces are read by column (their left
 * edge, to 5% of the page), then top to bottom.
 */
function columnOrder(boxes: WordBox[], byLine: number[]): number[] {
  const pieces: { col: number; line: number; items: number[] }[] = [];
  let cur: (typeof pieces)[number] | null = null;
  let prev = -1;
  for (const i of byLine) {
    const b = boxes[i];
    const p = prev >= 0 ? boxes[prev] : null;
    const gap = p && p.line === b.line ? b.x - (p.x + p.w) : Infinity;
    if (!cur || gap > 2 * Math.max(b.h, p?.h ?? 0)) {
      cur = { col: Math.round(b.x / 0.05), line: b.line, items: [] };
      pieces.push(cur);
    }
    cur.items.push(i);
    prev = i;
  }
  pieces.sort((a, b) => a.col - b.col || a.line - b.line);
  return pieces.flatMap((p) => p.items);
}

/** The phrase in boxes read in `order`: exact first, then its longest run of at least 60% of the words. */
function matchIn(boxes: WordBox[], order: number[], words: string[]): number[] | null {
  let hay = "";
  const owner: number[] = []; // for each character of hay, its position in order
  order.forEach((i, pos) => {
    const w = norm(boxes[i].text);
    hay += w;
    for (let k = 0; k < w.length; k++) owner.push(pos);
  });

  const find = (needle: string): number[] | null => {
    let inside: number[] | null = null;
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
      const end = at + needle.length;
      const touched = order.slice(owner[at], owner[end - 1] + 1);
      if (owner[at - 1] !== owner[at] && owner[end] !== owner[end - 1]) return touched;
      inside ??= touched;
    }
    return inside;
  };

  const n = words.length;
  const shortest = Math.max(2, Math.ceil(0.6 * n));
  const exact = find(words.join(""));
  if (exact) return exact;
  for (let len = n - 1; len >= shortest; len--) {
    for (let s = 0; s + len <= n; s++) {
      const run = find(words.slice(s, s + len).join(""));
      if (run) return run;
    }
  }
  return null;
}

/** One rectangle around the chosen words on each line, top line first. */
export function lineRects(boxes: WordBox[], indices: number[]): { x: number; y: number; w: number; h: number }[] {
  const lines = new Map<number, { x0: number; y0: number; x1: number; y1: number }>();
  for (const i of indices) {
    const b = boxes[i];
    const r = lines.get(b.line);
    lines.set(b.line, {
      x0: Math.min(r?.x0 ?? b.x, b.x),
      y0: Math.min(r?.y0 ?? b.y, b.y),
      x1: Math.max(r?.x1 ?? 0, b.x + b.w),
      y1: Math.max(r?.y1 ?? 0, b.y + b.h),
    });
  }
  return [...lines.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, r]) => ({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }));
}
