import { CIRCLE } from "@/lib/tutor/config";
import type { WordBox } from "@/lib/tutor/circle";

// "Circle to ask", browser side: words and their boxes read from the page, and
// the circled area cut out of the page canvas. Everything is in fractions (0 to
// 1) of a reference element, the same units as the loop.

type Box = { left: number; top: number; width: number; height: number };

/** Every whitespace-separated word under `root`, boxed relative to `ref`. */
function wordBoxes(root: HTMLElement, ref: Box): WordBox[] {
  if (!ref.width || !ref.height) return [];
  const raw: Omit<WordBox, "line">[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? "";
    for (const m of text.matchAll(/\S+/g)) {
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      // pdf.js scales and rotates its spans; client rects already include that.
      const r = range.getClientRects()[0];
      if (!r || r.width <= 0 || r.height <= 0) continue;
      raw.push({
        text: m[0],
        x: (r.left - ref.left) / ref.width,
        y: (r.top - ref.top) / ref.height,
        w: r.width / ref.width,
        h: r.height / ref.height,
      });
    }
  }
  range.detach();
  return assignLines(raw);
}

/**
 * Groups words into visual lines: a word joins the current line when its
 * vertical centre is within half a line height of the line's centre.
 */
function assignLines(raw: Omit<WordBox, "line">[]): WordBox[] {
  const order = raw.map((_, i) => i).sort((a, b) => raw[a].y + raw[a].h / 2 - (raw[b].y + raw[b].h / 2));
  const out: WordBox[] = new Array(raw.length);
  let line = -1;
  let centre = -Infinity;
  let height = 0;
  for (const i of order) {
    const b = raw[i];
    const c = b.y + b.h / 2;
    if (Math.abs(c - centre) > Math.max(b.h, height) / 2) {
      line++;
      centre = c;
      height = b.h;
    }
    out[i] = { ...b, line };
  }
  return out;
}

/** Words of a pdf.js text layer, as fractions of the page element. */
export function wordBoxesFromTextLayer(textDiv: HTMLElement, pageEl: HTMLElement): WordBox[] {
  return wordBoxes(textDiv, pageEl.getBoundingClientRect());
}

/** Words of a block of HTML (notes), as fractions of that block. */
export function wordBoxesFromElement(root: HTMLElement): WordBox[] {
  return wordBoxes(root, root.getBoundingClientRect());
}

/**
 * The part of `canvas` inside `bounds` (fractions) as a base64 JPEG without the
 * `data:` prefix: long side at most `maxSide`, quality 0.85, and shrunk
 * further if it would exceed `maxChars`. Empty if the canvas
 * has been released (width 0) or can't be read.
 */
export function cropToJpeg(
  canvas: HTMLCanvasElement,
  bounds: { x: number; y: number; w: number; h: number },
  maxSide: number = CIRCLE.imageMaxSide,
  maxChars: number = CIRCLE.maxImageChars,
): string {
  if (!canvas.width || !canvas.height) return "";
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  const x0 = clamp(bounds.x) * canvas.width;
  const y0 = clamp(bounds.y) * canvas.height;
  const sw = Math.max(1, clamp(bounds.x + bounds.w) * canvas.width - x0);
  const sh = Math.max(1, clamp(bounds.y + bounds.h) * canvas.height - y0);
  let scale = Math.min(1, maxSide / Math.max(sw, sh));
  const out = document.createElement("canvas");
  try {
    for (let tries = 0; tries < 5; tries++) {
      out.width = Math.max(1, Math.round(sw * scale));
      out.height = Math.max(1, Math.round(sh * scale));
      const ctx = out.getContext("2d");
      if (!ctx) return "";
      ctx.fillStyle = "#fff"; // JPEG has no transparency
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(canvas, x0, y0, sw, sh, 0, 0, out.width, out.height);
      const data = out.toDataURL("image/jpeg", 0.85).slice("data:image/jpeg;base64,".length);
      if (data.length <= maxChars) return data;
      scale *= 0.75;
    }
    return "";
  } catch {
    return "";
  } finally {
    out.width = out.height = 0;
  }
}
