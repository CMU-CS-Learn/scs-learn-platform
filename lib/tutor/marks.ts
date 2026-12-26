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
  String.raw`^⟦mark\s+(\d+)\s+(highlight|underline|circle|arrow)\s+(?:"([\s\S]*)"|box=${NUM},${NUM},${NUM},${NUM})⟧$`,
);

/** One whole tag, `⟦` to `⟧`; malformed ones are null. */
export function parseMarkTag(tag: string): Mark | null {
  const m = PARSE.exec(tag);
  if (!m) return null;
  const n = Number(m[1]);
  const style = m[2] as MarkStyle;
  if (m[3] !== undefined) {
    const words = m[3].trim();
    const count = words.split(/\s+/).length;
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
const UNCLOSED = new RegExp(String.raw`⟦mark(?:\s[^⟦⟧]{0,${MARKUP.maxTagChars - 6}})?$`);
const ANY_TAG = new RegExp(TAG);

/**
 * Splits streamed answer text into visible text and marks. A `⟦` is held back
 * until its `⟧` arrives, or until it is too long to be a tag.
 */
export function createMarkStream(maxMarks: number = MARKUP.maxMarks) {
  let held = ""; // empty, or starts with "⟦"
  let count = 0;

  function push(chunk: string): { text: string; marks: Mark[] } {
    let text = "";
    const marks: Mark[] = [];
    held += chunk;
    while (held) {
      const open = held.indexOf("⟦");
      if (open !== 0) {
        const cut = open < 0 ? held.length : open;
        text += held.slice(0, cut);
        held = held.slice(cut);
        continue;
      }
      const next = held.slice(1).search(/[⟦⟧]/) + 1; // 0 when neither is there
      if (next === 0) {
        if (held.length <= MARKUP.maxTagChars) break;
        text += held;
        held = "";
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
    const text = held.replace(UNCLOSED, "");
    held = "";
    return { text, marks: [] };
  }

  return { push, end };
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
  const order = boxes
    .map((_, i) => i)
    .sort((a, b) => boxes[a].line - boxes[b].line || boxes[a].x - boxes[b].x);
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

  const words = phrase.split(/\s+/).map(norm).filter(Boolean);
  const n = words.length;
  if (n === 0) return null;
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
