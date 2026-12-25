"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Send, X } from "lucide-react";
import { CIRCLE, TUTOR } from "@/lib/tutor/config";
import {
  circledText,
  coverage,
  isUsableLoop,
  loopBounds,
  meaningfulWordCount,
  needsImage,
  pageTextAround,
  selectWords,
  type Point,
} from "@/lib/tutor/circle";
import { useCircle } from "@/components/tutor/CircleContext";
import { cropToJpeg, wordBoxesFromElement, wordBoxesFromTextLayer } from "@/components/tutor/circle-dom";

// "Circle to ask": the drawing surface over one page (or one notes block), the
// loop drawn on it and the ask card. The viewer owns the loop (`circle`), so it
// survives this overlay unmounting when its page scrolls far away.

/** What was read from the page when the loop closed. */
export type CircleCapture = { words: string; pageText: string; coverage: number; thumb: string };

/** The viewer's one loop. `capture` is set while its ask card is open. */
export type CircleState = { page: number | null; points: Point[]; capture: CircleCapture | null };

type Props = {
  mode: "pdf" | "notes";
  /** What the loop's fractions are of: the PDF page box, or the notes block. */
  pageEl: HTMLElement;
  /** Where the words are: the pdf.js text layer, or the notes block. */
  textEl: HTMLElement;
  /** The page drawing, cropped for the thumbnail and image (PDF only). */
  canvas?: HTMLCanvasElement;
  blockId: string;
  page: number | null;
  /** Drawing mode is on. */
  drawing: boolean;
  circle: CircleState | null;
  onCircle: (c: CircleState | null) => void;
  /** Leave drawing mode (after Send or Cancel). */
  onDone: () => void;
};

const CHIPS = ["Explain this", "Simpler", "Why it matters"];
const TOO_SMALL = "Draw a bigger loop around what you want to ask about.";
const CARD_GAP = 8;

const pathOf = (pts: Point[], close: boolean) =>
  pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(4)} ${p.y.toFixed(4)}`).join("") + (close ? "Z" : "");

/** Phone-width screens get the ask card as a bottom sheet. */
function useNarrow(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia("(max-width: 639px)");
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(max-width: 639px)").matches,
    () => false,
  );
}

export default function CircleOverlay({
  mode,
  pageEl,
  textEl,
  canvas,
  blockId,
  page,
  drawing,
  circle,
  onCircle,
  onDone,
}: Props) {
  const { ask } = useCircle();
  const svgRef = useRef<SVGSVGElement>(null);
  const stroke = useRef<{ id: number; points: Point[]; lastX: number; lastY: number } | null>(null);
  const [live, setLive] = useState<Point[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const mine = circle && circle.page === page ? circle : null;

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const toPoint = (e: PointerEvent): Point => {
    const r = svgRef.current!.getBoundingClientRect();
    // A loop belongs to one page: points past its edge are held at the edge.
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!drawing || !e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; the stroke still works without capture.
    }
    const p = toPoint(e);
    stroke.current = { id: e.pointerId, points: [p], lastX: e.clientX, lastY: e.clientY };
    setLive([p]);
    setMessage(null);
    // An open ask card closes; an earlier sent loop stays until a usable new
    // one replaces it (one loop per viewer), so a refused scribble loses nothing.
    if (circle?.capture) onCircle(null);
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const s = stroke.current;
    if (!s || s.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - s.lastX, e.clientY - s.lastY) < 2) return;
    s.lastX = e.clientX;
    s.lastY = e.clientY;
    s.points.push(toPoint(e));
    setLive([...s.points]);
  };

  const onPointerUp = (e: PointerEvent<SVGSVGElement>) => {
    const s = stroke.current;
    if (!s || s.id !== e.pointerId) return;
    stroke.current = null;
    setLive(null);
    const points = s.points;
    // A notes block can be many screens tall, where the minimum as a share of
    // its height would refuse a whole paragraph: measure both sides by width.
    const box = pageEl.getBoundingClientRect();
    const tall = mode === "notes" ? box.height / box.width : 1;
    if (!isUsableLoop(points.map((p) => ({ x: p.x, y: p.y * tall })))) {
      setMessage(TOO_SMALL);
      return;
    }
    const boxes = mode === "pdf" ? wordBoxesFromTextLayer(textEl, pageEl) : wordBoxesFromElement(textEl);
    const sel = selectWords(boxes, points);
    const capture: CircleCapture = {
      words: circledText(boxes, sel),
      // A PDF page is short: send it all. A notes block can be far longer
      // than the cap, so send the text around the circle instead of the top.
      pageText:
        mode === "notes"
          ? pageTextAround(boxes, sel, CIRCLE.maxPageTextChars)
          : boxes
              .map((b) => b.text)
              .join(" ")
              .slice(0, CIRCLE.maxPageTextChars),
      coverage: coverage(boxes, sel, points),
      thumb: canvas ? cropToJpeg(canvas, loopBounds(points)) : "",
    };
    onCircle({ page, points, capture });
  };

  const onPointerCancel = () => {
    stroke.current = null;
    setLive(null);
  };

  return (
    <>
      <svg
        ref={svgRef}
        className={`circle-overlay-svg${drawing ? " is-drawing" : ""}`}
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        aria-hidden
      >
        {mine && <path d={pathOf(mine.points, true)} className="circle-loop" />}
        {live && <path d={pathOf(live, false)} className="circle-loop" />}
      </svg>
      {drawing && message && (
        <div className="circle-message" role="status">
          {message}
        </div>
      )}
      {mine?.capture && (
        <AskCard
          key={mine.points.length + ":" + mine.points[0].x}
          mode={mode}
          capture={mine.capture}
          points={mine.points}
          onSend={(question, withImage) => {
            const { capture, points } = mine;
            if (!capture) return;
            ask({
              lessonBlockId: blockId,
              page,
              words: capture.words,
              pageText: capture.pageText,
              image: withImage && capture.thumb ? capture.thumb : undefined,
              question,
              thumbnail: capture.thumb ? `data:image/jpeg;base64,${capture.thumb}` : "",
            });
            onCircle({ page, points, capture: null });
            onDone();
          }}
          onRedraw={() => onCircle(null)}
          onCancel={() => {
            onCircle(null);
            onDone();
          }}
        />
      )}
    </>
  );
}

function AskCard({
  mode,
  capture,
  points,
  onSend,
  onRedraw,
  onCancel,
}: {
  mode: "pdf" | "notes";
  capture: CircleCapture;
  points: Point[];
  onSend: (question: string, withImage: boolean) => void;
  onRedraw: () => void;
  onCancel: () => void;
}) {
  const narrow = useNarrow();
  const cardRef = useRef<HTMLDivElement>(null);
  const [question, setQuestion] = useState("");
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // Next to the loop, flipped or moved so it stays inside the page box; again
  // whenever the page changes size (zoom, window resize).
  useLayoutEffect(() => {
    const card = cardRef.current;
    const box = card?.offsetParent as HTMLElement | null;
    if (narrow || !card || !box) return;
    const place = () => {
      const W = box.clientWidth;
      const H = box.clientHeight;
      const cw = card.offsetWidth;
      const ch = card.offsetHeight;
      const b = loopBounds(points);
      const l = b.x * W;
      const t = b.y * H;
      const r = (b.x + b.w) * W;
      const btm = (b.y + b.h) * H;
      const clamp = (v: number, max: number) => Math.max(0, Math.min(v, Math.max(0, max)));
      if (r + CARD_GAP + cw <= W) setPos({ left: r + CARD_GAP, top: clamp(t, H - ch) });
      else if (l - CARD_GAP - cw >= 0) setPos({ left: l - CARD_GAP - cw, top: clamp(t, H - ch) });
      else {
        const below = btm + CARD_GAP + ch <= H;
        setPos({ left: clamp(l, W - cw), top: below ? btm + CARD_GAP : clamp(t - CARD_GAP - ch, H - ch) });
      }
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(box);
    return () => observer.disconnect();
  }, [narrow, points]);

  const meaningful = (q: string) => meaningfulWordCount(`${capture.words} ${q}`);
  // Notes are text only: too few words and the student must add some.
  const tooThin = (q: string) => mode === "notes" && meaningful(q) < CIRCLE.minMeaningfulWords;
  const send = (q: string) => {
    const text = q.trim();
    if (!text || tooThin(text)) return;
    onSend(text, mode === "pdf" && needsImage({ meaningful: meaningful(text), coverage: capture.coverage }));
  };

  const card = (
    <div
      ref={cardRef}
      className={narrow ? "circle-card circle-card-sheet" : "circle-card"}
      style={narrow ? undefined : { left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? undefined : "hidden" }}
      role="dialog"
      aria-label="Ask the tutor about the circled area"
    >
      <div className="flex items-start gap-2">
        {capture.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- a local data URL
          <img src={`data:image/jpeg;base64,${capture.thumb}`} alt="Circled area" className="circle-thumb" />
        ) : (
          <p className="line-clamp-3 flex-1 text-xs text-gray-500">{capture.words || "No text circled."}</p>
        )}
        <button type="button" onClick={onCancel} aria-label="Cancel" className="ml-auto rounded p-1 btn-fill-gray-100">
          <X size={14} />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {CHIPS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => send(c)}
            disabled={tooThin(c)}
            className="rounded-full border border-gray-300 px-2.5 py-1 text-xs font-medium btn-fill-gray-100 disabled:opacity-40"
          >
            {c}
          </button>
        ))}
      </div>
      <form
        className="flex items-end gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          send(question);
        }}
      >
        <textarea
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(question);
            }
          }}
          maxLength={TUTOR.maxQuestionChars}
          rows={2}
          autoFocus={!narrow}
          placeholder="Ask about this…"
          className="min-w-0 flex-1 resize-none rounded border border-gray-300 px-2 py-1.5 text-sm"
        />
        <button
          type="submit"
          disabled={!question.trim() || tooThin(question)}
          aria-label="Send"
          className="rounded bg-primary p-2 text-white btn-fill-primary-dark disabled:opacity-40"
        >
          <Send size={14} />
        </button>
      </form>
      {mode === "notes" && tooThin(question) && (
        <p className="text-xs text-gray-500">Circle a bit more text, or type your question.</p>
      )}
      <div className="flex justify-end gap-2 text-xs">
        <button type="button" onClick={onRedraw} className="rounded px-2 py-1 font-semibold btn-fill-gray-100">
          Redraw
        </button>
        <button type="button" onClick={onCancel} className="rounded px-2 py-1 font-semibold btn-fill-gray-100">
          Cancel
        </button>
      </div>
    </div>
  );

  return narrow ? createPortal(card, document.body) : card;
}
