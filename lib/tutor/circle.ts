// Geometry and text rules for "Circle to ask". Shared by the browser and the
// server, so it stays alias-free and DOM-free.

import { CIRCLE } from "./config.ts";

/** A position as fractions (0 to 1) of the page's width and height. */
export type Point = { x: number; y: number };

/** A word on the page, in the same units; `line` is the visual line's index. */
export type WordBox = { text: string; x: number; y: number; w: number; h: number; line: number };

export function loopBounds(loop: Point[]): { x: number; y: number; w: number; h: number } {
  if (loop.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  const xs = loop.map((p) => p.x);
  const ys = loop.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function isUsableLoop(points: Point[]): boolean {
  if (points.length < CIRCLE.minLoopPoints) return false;
  const { w, h } = loopBounds(points);
  return w >= CIRCLE.minLoopSize && h >= CIRCLE.minLoopSize;
}

/**
 * Nonzero winding: inside when the loop winds around the point at least once.
 * Unlike even-odd, a loop drawn twice around still counts its middle as inside.
 */
export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let winding = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j];
    const b = poly[i];
    const side = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
    if (a.y <= p.y) {
      if (b.y > p.y && side > 0) winding++;
    } else if (b.y <= p.y && side < 0) {
      winding--;
    }
  }
  return winding !== 0;
}

/** Shoelace formula: exact for a simple loop, doubled for one drawn twice. */
function shoelace(poly: Point[]): number {
  let sum = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    sum += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  }
  return Math.abs(sum) / 2;
}

const AREA_GRID = 64;

/** Area enclosed by the loop, counting overlapping turns once (sampled). */
function sampledArea(poly: Point[]): number {
  const b = loopBounds(poly);
  if (b.w === 0 || b.h === 0) return 0;
  let hits = 0;
  for (let i = 0; i < AREA_GRID; i++) {
    for (let j = 0; j < AREA_GRID; j++) {
      const p = { x: b.x + (b.w * (i + 0.5)) / AREA_GRID, y: b.y + (b.h * (j + 0.5)) / AREA_GRID };
      if (pointInPolygon(p, poly)) hits++;
    }
  }
  return (b.w * b.h * hits) / (AREA_GRID * AREA_GRID);
}

/**
 * Area inside the loop. The shoelace value when the loop is simple; when the
 * pen crossed its own path (drawn twice round, figure eight) it over- or
 * under-counts, so the sampled union area is used instead.
 */
export function polygonArea(poly: Point[]): number {
  const exact = shoelace(poly);
  const sampled = sampledArea(poly);
  return Math.abs(exact - sampled) > 0.1 * Math.max(exact, sampled) ? sampled : exact;
}

const GRID = 4;

/** True when more than half of a grid of sample points in the box are in the loop. */
function mostlyInside(box: WordBox, loop: Point[]): boolean {
  let hits = 0;
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const p = { x: box.x + (box.w * (i + 0.5)) / GRID, y: box.y + (box.h * (j + 0.5)) / GRID };
      if (pointInPolygon(p, loop)) hits++;
    }
  }
  return hits > (GRID * GRID) / 2;
}

function readingOrder(boxes: WordBox[]) {
  return (a: number, b: number) => boxes[a].line - boxes[b].line || boxes[a].x - boxes[b].x;
}

/** Indices of the circled words, in reading order. */
export function selectWords(boxes: WordBox[], loop: Point[]): number[] {
  return boxes
    .map((_, i) => i)
    .filter((i) => mostlyInside(boxes[i], loop))
    .sort(readingOrder(boxes));
}

/** The circled words, extended to the whole of every line they touch. */
export function circledText(boxes: WordBox[], selected: number[]): string {
  const lines = new Set(selected.map((i) => boxes[i].line));
  return boxes
    .map((_, i) => i)
    .filter((i) => lines.has(boxes[i].line))
    .sort(readingOrder(boxes))
    .map((i) => boxes[i].text)
    .join(" ")
    .trim()
    .slice(0, CIRCLE.maxWordsChars);
}

/**
 * The page's text in reading order, capped at `maxChars`. When it is longer
 * (a long notes block), a window of whole words centred on the first circled
 * word, so the context is the text around the circle rather than the top.
 */
export function pageTextAround(boxes: WordBox[], selected: number[], maxChars: number): string {
  const order = boxes.map((_, i) => i).sort(readingOrder(boxes));
  const words = order.map((i) => boxes[i].text);
  const all = words.join(" ");
  if (all.length <= maxChars) return all;
  const centre = selected.length ? Math.max(0, order.indexOf(selected[0])) : 0;
  let lo = centre;
  let hi = centre; // inclusive
  let len = words[centre].length;
  // Grow one word at a time on alternate sides until the next would not fit.
  for (let left = true; ; left = !left) {
    const canLeft = lo > 0 && len + 1 + words[lo - 1].length <= maxChars;
    const canRight = hi < words.length - 1 && len + 1 + words[hi + 1].length <= maxChars;
    if (!canLeft && !canRight) break;
    if ((left && canLeft) || !canRight) len += 1 + words[--lo].length;
    else len += 1 + words[++hi].length;
  }
  return words.slice(lo, hi + 1).join(" ").slice(0, maxChars);
}

/** How much of the loop's area the selected words fill, from 0 to 1. */
export function coverage(boxes: WordBox[], selected: number[], loop: Point[]): number {
  const area = polygonArea(loop);
  if (area === 0) return 0;
  const filled = selected.reduce((sum, i) => sum + boxes[i].w * boxes[i].h, 0);
  return Math.min(1, Math.max(0, filled / area));
}

// Common English words that say nothing about the topic, including question
// words and the stems left when a contraction is split ("don't" -> "don").
const STOPWORDS = new Set(
  (
    "about above after again against all also am an and any are aren as at be because been " +
    "before being below between both but by can cannot could couldn did didn do does doesn " +
    "doing don down during each few for from further had hadn has hasn have haven having he " +
    "her here hers herself him himself his how if in into is isn it its itself just let ll " +
    "may me might more most must mustn my myself no nor not now of off on once only or other " +
    "ought our ours ourselves out over own re same shall shan she should shouldn so some such " +
    "than that the their theirs them themselves then there these they this those through to " +
    "too under until up ve very was wasn we were weren what when where which while who whom " +
    "why will with won would wouldn you your yours yourself yourselves"
  ).split(" "),
);

/** Words that carry meaning; repeats count. */
export function meaningfulWordCount(text: string): number {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}-]+/u)
    .map((t) => t.replace(/^-+|-+$/g, ""))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t)).length;
}

/**
 * What a circle question searches the course with. Enough meaningful words in
 * the circle and question: those. Too few, with a picture and a model to
 * describe it: describe the picture first (the route fills in the text).
 */
export function circleSearchPlan(
  circle: { words: string; image?: string },
  question: string,
  llmConfigured: boolean,
): { describe: boolean; text: string } {
  const thin = meaningfulWordCount(`${circle.words} ${question}`) < CIRCLE.minMeaningfulWords;
  return { describe: thin && Boolean(circle.image) && llmConfigured, text: `${circle.words}\n${question}` };
}

/** Whether the circled words are too thin to go without a picture. */
export function needsImage(o: { meaningful: number; coverage: number }): boolean {
  return o.meaningful < CIRCLE.minMeaningfulWords || o.coverage < CIRCLE.minCoverage;
}
