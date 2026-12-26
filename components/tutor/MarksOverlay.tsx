"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { Eraser } from "lucide-react";
import { findPhrase, lineRects } from "@/lib/tutor/marks";
import type { WordBox } from "@/lib/tutor/circle";
import { wordBoxesFromElement, wordBoxesFromTextLayer } from "@/components/tutor/circle-dom";
import type { PlacedMark } from "@/components/tutor/MarkupContext";

// "Tutor marks up the page": the tutor's marks drawn over one PDF page or one
// notes block. Never takes the pointer.

type Rect = { x: number; y: number; w: number; h: number };
type Point = [number, number];

type Shape = { key: string } & (
  | { rects: Rect[] }
  /** `d` is in fractions of the page; `length` is in screen pixels. */
  | { d: string; length: number }
);

// Sizes are in page widths.
const CIRCLE_PAD = 0.015;
const ARROW_LENGTH = 0.07;
const ARROW_GAP = 0.008;
const ARROW_HEAD = 0.022;

/** Where an arrow may come from, best first: [sx, sy] picks a corner or side. */
const ARROW_FROM: Point[] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
  [0, -1],
  [0, 1],
];

/**
 * A stroked shape from polylines in fractions of a page `W` by `H` pixels. The
 * length drives the draw-in: with non-scaling strokes, dashes are in pixels.
 */
function stroke(key: string, W: number, H: number, lines: Point[][]): Shape {
  let d = "";
  let length = 0;
  for (const line of lines) {
    line.forEach(([x, y], i) => {
      d += `${i ? "L" : "M"}${x.toFixed(4)} ${y.toFixed(4)}`;
      if (i) length += Math.hypot((x - line[i - 1][0]) * W, (y - line[i - 1][1]) * H);
    });
  }
  return { key, d, length: Math.ceil(length) };
}

/** A hand-drawn-looking loop: a rounded rectangle around `r` with a slight wobble. */
function loop(key: string, W: number, H: number, r: Rect): Shape {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  // The sides get just the padding, so a long phrase doesn't take in its
  // neighbours; top and bottom get more, which keeps the corners of `r` inside.
  const rx = r.w / 2 + CIRCLE_PAD;
  const ry = r.h / 2 + (1.5 * CIRCLE_PAD * W) / H;
  const points: Point[] = [];
  for (let i = 0; i <= 64; i++) {
    const t = (i / 64) * 2 * Math.PI - (3 * Math.PI) / 4;
    const wobble = 1 + 0.025 * Math.sin(3 * t) + 0.015 * Math.sin(5 * t + 1);
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    // A superellipse of exponent 6: close to the rectangle, with round corners.
    points.push([
      cx + rx * wobble * Math.sign(cos) * Math.cbrt(Math.abs(cos)),
      cy + ry * wobble * Math.sign(sin) * Math.cbrt(Math.abs(sin)),
    ]);
  }
  return stroke(key, W, H, [points]);
}

/** An arrow ending just outside `r`, from the first side with room for it. */
function arrow(key: string, W: number, H: number, r: Rect): Shape {
  // Work in page widths on both axes so angles and lengths come out true.
  const k = H / W;
  const place = ([sx, sy]: Point) => {
    const norm = Math.hypot(sx, sy);
    const dx = sx / norm;
    const dy = sy / norm;
    const tip: Point = [r.x + (r.w * (sx + 1)) / 2 + dx * ARROW_GAP, (r.y + (r.h * (sy + 1)) / 2) * k + dy * ARROW_GAP];
    const tail: Point = [tip[0] + dx * ARROW_LENGTH, tip[1] + dy * ARROW_LENGTH];
    return { tip, tail, angle: Math.atan2(dy, dx) };
  };
  const fits = ({ tail: [x, y] }: { tail: Point }) => x >= 0 && x <= 1 && y >= 0 && y <= k;
  const { tip, tail, angle } = ARROW_FROM.map(place).find(fits) ?? place(ARROW_FROM[0]);
  const barb = (turn: number): Point => [
    tip[0] + ARROW_HEAD * Math.cos(angle + turn),
    tip[1] + ARROW_HEAD * Math.sin(angle + turn),
  ];
  const lines = [
    [tail, tip],
    [barb(0.5), tip, barb(-0.5)],
  ];
  return stroke(
    key,
    W,
    H,
    lines.map((line) => line.map(([x, y]): Point => [x, y / k])),
  );
}

function union(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return {
    x,
    y,
    w: Math.max(...rects.map((r) => r.x + r.w)) - x,
    h: Math.max(...rects.map((r) => r.y + r.h)) - y,
  };
}

/** The marks that belong on this page, turned into shapes. */
function shapesFor(pageEl: HTMLElement, textEl: HTMLElement, page: number | null, marks: PlacedMark[]): Shape[] {
  // Layout size: unlike client rects, unaffected by the zoom-preview transform.
  const W = pageEl.offsetWidth;
  const H = pageEl.offsetHeight;
  if (!W || !H) return [];
  let boxes: WordBox[] | null = null; // read once, and only if a word mark needs them
  const out: Shape[] = [];
  for (const mark of marks) {
    // Notes have no pages. A phrase found on more than one page of its range
    // is drawn on each of them: ranges are only 1 to 3 pages, so accepted.
    if (page !== null && !(mark.pages && mark.pages[0] <= page && page <= mark.pages[1])) continue;
    let rects: Rect[];
    if (mark.box) {
      // An area mark is of one page's picture.
      if (page === null || mark.pages?.[0] !== page || mark.pages[1] !== page) continue;
      const { x0, y0, x1, y1 } = mark.box;
      rects = [{ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }];
    } else {
      boxes ??= page === null ? wordBoxesFromElement(textEl) : wordBoxesFromTextLayer(textEl, pageEl);
      const found = findPhrase(boxes, mark.words ?? "");
      if (!found) continue;
      rects = lineRects(boxes, found);
    }
    const key = mark.id;
    if (mark.style === "highlight") out.push({ key, rects });
    else if (mark.style === "underline")
      out.push(
        stroke(
          key,
          W,
          H,
          rects.map((r): Point[] => [
            [r.x, r.y + r.h],
            [r.x + r.w, r.y + r.h],
          ]),
        ),
      );
    else if (mark.style === "circle") out.push(loop(key, W, H, union(rects)));
    else out.push(arrow(key, W, H, union(rects)));
  }
  return out;
}

type Props = {
  /** What positions are fractions of: the PDF page box, or the notes block. */
  pageEl: HTMLElement;
  /** Where the words are: the pdf.js text layer, or the notes block. */
  textEl: HTMLElement;
  /** PDF page number; null for notes. */
  page: number | null;
  /** This block's marks. */
  marks: PlacedMark[];
  /** Told which of them this PDF page shows. Pass a stable function. */
  onDrawn?: (page: number, ids: string[]) => void;
};

export default function MarksOverlay({ pageEl, textEl, page, marks, onDrawn }: Props) {
  const [shapes, setShapes] = useState<Shape[]>([]);

  // The observer also fires once on observe, which does the first measuring;
  // a redraw at a new zoom brings new elements and so measures again.
  useEffect(() => {
    if (!marks.length) return;
    const observer = new ResizeObserver(() => {
      const next = shapesFor(pageEl, textEl, page, marks);
      setShapes(next);
      if (page !== null) onDrawn?.(page, next.map((s) => s.key));
    });
    observer.observe(pageEl);
    return () => observer.disconnect();
  }, [pageEl, textEl, page, marks, onDrawn]);

  if (!marks.length || !shapes.length) return null;

  return (
    <svg className="marks-overlay-svg" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
      {shapes.map((s) =>
        "rects" in s ? (
          <g key={s.key} className="mark-highlight">
            {s.rects.map((r, i) => (
              <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} />
            ))}
          </g>
        ) : (
          <path key={s.key} d={s.d} className="mark-stroke" style={{ "--mark-length": s.length } as CSSProperties} />
        ),
      )}
    </svg>
  );
}

/** For a viewer's toolbar, while its block has marks. */
export function ClearMarksButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Clear marks"
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2 py-1 font-semibold btn-fill-gray-100"
    >
      <Eraser size={14} aria-hidden /> <span className="hidden sm:inline">Clear marks</span>
    </button>
  );
}
