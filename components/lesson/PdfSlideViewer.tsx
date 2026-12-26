"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, Minus, Plus } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdf, renderPage } from "@/components/tutor/pdf";
import { useCircle } from "@/components/tutor/CircleContext";
import CircleOverlay from "@/components/tutor/CircleOverlay";
import { CircleButtons, useCircleSession } from "@/components/tutor/CircleControls";
import { useMarkup } from "@/components/tutor/MarkupContext";
import MarksOverlay, { ClearMarksButton } from "@/components/tutor/MarksOverlay";
import { cropToJpeg, wordBoxesFromTextLayer } from "@/components/tutor/circle-dom";
import { pageTextAround } from "@/lib/tutor/circle";
import { MARKUP } from "@/lib/tutor/config";
import type { ViewPayload } from "@/lib/tutor/prompt";

// Lesson slides drawn with pdf.js, so page code can draw on and read them. If
// anything fails, the browser's built-in viewer (an iframe) takes over.

export type PdfOverlayPage = {
  n: number;
  wrap: HTMLDivElement;
  canvas: HTMLCanvasElement;
  textDiv: HTMLDivElement;
};

type Props = {
  url: string;
  title: string;
  blockId: string;
  /**
   * Drawn over each page that is currently drawn, filling it. It stays mounted
   * across zoom (with new elements once redrawn) but is unmounted, losing its
   * state, when the page scrolls far away: keep anything lasting outside it, as
   * fractions of the page. Set pointer-events: auto on whatever should receive
   * the pointer. Pass a stable function (useCallback), or every page re-renders
   * whenever the viewer does.
   */
  renderOverlay?: (page: PdfOverlayPage) => ReactNode;
};

const ZOOMS = [0.75, 1, 1.25, 1.5, 2];

/** Supabase Storage is another origin, where `<a download>` is ignored. */
function downloadHref(url: string): string {
  if (!url.includes("/storage/v1/object/")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}download=`;
}

/** Page `n` as the tutor is told about it; null while it isn't drawn. */
function readPage(pages: HTMLElement, blockId: string, n: number): ViewPayload | null {
  const wrap = pages.querySelector<HTMLElement>(`.tutor-pdf-page[data-page="${n}"]`);
  const canvas = wrap?.querySelector("canvas");
  const textDiv = wrap?.querySelector<HTMLElement>(".textLayer");
  if (!wrap || !canvas || !textDiv) return null;
  const pageText = pageTextAround(wordBoxesFromTextLayer(textDiv, wrap), [], MARKUP.maxPageTextChars);
  const image = MARKUP.images
    ? cropToJpeg(canvas, { x: 0, y: 0, w: 1, h: 1 }, MARKUP.imageMaxSide, MARKUP.maxImageChars)
    : "";
  return { lessonBlockId: blockId, page: n, pageText, ...(image && { image }) };
}

export default function PdfSlideViewer(props: Props) {
  // A new PDF starts over (page count, zoom, failure).
  return <Viewer key={props.url} {...props} />;
}

function Viewer({ url, title, blockId, renderOverlay }: Props) {
  const circleOn = useCircle().enabled;
  const session = useCircleSession();
  const { drawing, circle, setCircle, stopDrawing } = session;
  const { enabled: markupOn, register, marks, clear, registerScroll } = useMarkup();
  const blockMarks = useMemo(() => marks.filter((m) => m.blockId === blockId), [marks, blockId]);
  // The first page each mark was found on, among the pages drawn so far.
  const markPages = useRef(new Map<string, number>());
  const recordMarks = useCallback((page: number, ids: string[]) => {
    for (const id of ids) markPages.current.set(id, Math.min(page, markPages.current.get(id) ?? page));
  }, []);
  const tutorOverlay = useCallback(
    (p: PdfOverlayPage) => (
      <>
        {/* First, so the loop and its ask card are drawn above the marks. */}
        <MarksOverlay pageEl={p.wrap} textEl={p.textDiv} page={p.n} marks={blockMarks} onDrawn={recordMarks} />
        {circleOn && (
          <CircleOverlay
            mode="pdf"
            pageEl={p.wrap}
            textEl={p.textDiv}
            canvas={p.canvas}
            blockId={blockId}
            page={p.n}
            drawing={drawing}
            circle={circle}
            onCircle={setCircle}
            onDone={stopDrawing}
          />
        )}
      </>
    ),
    [blockMarks, recordMarks, circleOn, blockId, drawing, circle, setCircle, stopDrawing],
  );
  const overlay = renderOverlay ?? (circleOn || markupOn ? tutorOverlay : undefined);

  const pagesRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; aspect: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);

  useEffect(() => {
    const el = pagesRef.current;
    if (!el || failed) return;
    return register({ blockId, el, read: () => readPage(el, blockId, current) });
  }, [register, blockId, current, failed]);

  // "Shown on slide N": runs only when the student clicks it.
  useEffect(() => {
    if (failed) return;
    return registerScroll(blockId, (mark) => {
      // A mark from a range of pages may be on a later one than the first; if
      // none of them has been drawn yet, the first is the best guess.
      const page = markPages.current.get(mark.id) ?? mark.pages?.[0];
      // The pages container's children are the page boxes, in order.
      const box = page ? pagesRef.current?.children[page - 1] : undefined;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      box?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    });
  }, [registerScroll, blockId, failed]);

  const fail = useCallback((e: unknown) => {
    console.warn("lesson PDF viewer, falling back to the built-in viewer", e);
    setFailed(true);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      const { pdf } = await loadPdf(url, controller.signal);
      const { width, height } = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (!controller.signal.aborted) setDoc({ pdf, aspect: height / width });
    })().catch((e) => {
      if (!controller.signal.aborted) fail(e);
    });
    return () => controller.abort();
  }, [url, fail]);

  // Zoom is relative to the container, so follow its width (window resizes,
  // side panels). Later changes wait for the resize to settle.
  useEffect(() => {
    const el = pagesRef.current;
    if (!el) return;
    let timer: number | undefined;
    let measured = false;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width);
      if (!width) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setContainerWidth(width), measured ? 150 : 0);
      measured = true;
    });
    observer.observe(el);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [failed]);

  // "Page N": the last page starting above the middle of the window. Captured,
  // because the lesson column scrolls rather than the document; once a frame,
  // and only for scrolls that move this viewer.
  const width = Math.floor(containerWidth * zoom);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const pages = pagesRef.current?.children;
      if (!pages) return;
      // Pages are in order, so binary search: a long deck costs a few reads.
      let low = 0;
      let high = pages.length - 1;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (pages[mid].getBoundingClientRect().top <= window.innerHeight / 2) low = mid;
        else high = mid - 1;
      }
      setCurrent(low + 1);
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(update);
    };
    const onScroll = (e: Event) => {
      const el = pagesRef.current;
      if (el && e.target instanceof Node && (e.target === el || e.target.contains(el))) schedule();
    };
    schedule(); // zoom and resize move pages without a scroll
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [width, doc]);

  if (failed) return <iframe src={url} className="slide-deck-pdf" title={title} />;

  const step = ZOOMS.indexOf(zoom);

  return (
    <div data-block-id={blockId}>
      <div className="pdf-viewer-toolbar">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)])}
            disabled={step === 0}
            aria-label="Zoom out"
            className="rounded p-1.5 btn-fill-gray-100 disabled:opacity-40"
          >
            <Minus size={14} />
          </button>
          <span className="w-10 text-center tabular-nums">{zoom * 100}%</span>
          <button
            type="button"
            onClick={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)])}
            disabled={step === ZOOMS.length - 1}
            aria-label="Zoom in"
            className="rounded p-1.5 btn-fill-gray-100 disabled:opacity-40"
          >
            <Plus size={14} />
          </button>
        </div>
        <span className="whitespace-nowrap tabular-nums">
          {doc ? (
            <>
              <span className="hidden sm:inline">Page </span>
              {current}
              <span className="hidden sm:inline"> of </span>
              <span className="sm:hidden"> / </span>
              {doc.pdf.numPages}
            </>
          ) : (
            "Loading slides…"
          )}
        </span>
        <div className="flex items-center gap-1">
          {blockMarks.length > 0 && <ClearMarksButton onClick={clear} />}
          {circleOn && <CircleButtons {...session} />}
          <a
            href={downloadHref(url)}
            download
            aria-label="Download"
            className="inline-flex items-center gap-1.5 rounded px-2 py-1 font-semibold btn-fill-gray-100"
          >
            <Download size={14} aria-hidden /> <span className="hidden sm:inline">Download</span>
          </a>
        </div>
      </div>
      <div ref={pagesRef} className={`pdf-viewer-pages tutor-pdf${drawing ? " pdf-viewer-drawing" : ""}${zoom > 1 ? " is-zoomed" : ""}`} role="region" aria-label={title} tabIndex={0}>
        {doc && width > 0 ? (
          Array.from({ length: doc.pdf.numPages }, (_, i) => (
            <Page
              key={i + 1}
              pdf={doc.pdf}
              n={i + 1}
              width={width}
              aspect={doc.aspect}
              onError={fail}
              renderOverlay={overlay}
            />
          ))
        ) : (
          <div style={{ aspectRatio: "16 / 9" }} />
        )}
      </div>
    </div>
  );
}

/** The nearest ancestor that scrolls, so the observers' margins apply to it. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  // Starts above the pages container, which only scrolls sideways.
  for (let p = el.parentElement?.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/** Removes a page's drawing, freeing its bitmap straight away. */
function release(host: HTMLDivElement | null) {
  host?.querySelectorAll("canvas").forEach((canvas) => {
    canvas.width = canvas.height = 0;
  });
  host?.replaceChildren();
}

/**
 * One page: a box of the right size straight away, drawn when it comes within
 * a screen of view, redrawn there when the width changes, and emptied again
 * once it is well out of view so long decks don't run out of memory.
 */
const Page = memo(function Page({
  pdf,
  n,
  width,
  aspect,
  onError,
  renderOverlay,
}: {
  pdf: PDFDocumentProxy;
  n: number;
  width: number;
  /** Page 1's height / width, used until this page is drawn. */
  aspect: number;
  onError: (e: unknown) => void;
  renderOverlay?: Props["renderOverlay"];
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [drawn, setDrawn] = useState<(PdfOverlayPage & { width: number }) | null>(null);
  // Kept when the drawing is released, so the box doesn't change size.
  const [ownAspect, setOwnAspect] = useState<number | null>(null);
  const drawnWidth = drawn?.width;

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const root = scrollParent(box);
    const watch = (rootMargin: string, onChange: (inside: boolean) => void) => {
      const observer = new IntersectionObserver((entries) => onChange(entries[entries.length - 1].isIntersecting), {
        root,
        rootMargin,
      });
      observer.observe(box);
      return observer;
    };
    const near = watch("100% 0px", setVisible);
    const kept = watch("250% 0px", (inside) => {
      if (inside) return;
      release(hostRef.current);
      setDrawn(null);
    });
    return () => {
      near.disconnect();
      kept.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!visible || drawnWidth === width) return;
    // Zooming, scrolling away or unmounting cancels the drawing.
    const controller = new AbortController();
    renderPage(pdf, n, width, controller.signal)
      .then(({ wrap, canvas, textDiv }) => {
        if (controller.signal.aborted) return;
        release(hostRef.current);
        hostRef.current?.appendChild(wrap);
        setOwnAspect(parseFloat(wrap.style.height) / parseFloat(wrap.style.width));
        setDrawn({ n, wrap, canvas, textDiv, width });
      })
      .catch((e) => {
        if (!controller.signal.aborted) onError(e);
      });
    return () => controller.abort();
  }, [pdf, n, width, visible, drawnWidth, onError]);

  return (
    <div ref={boxRef} className="pdf-viewer-page" style={{ width, height: width * (ownAspect ?? aspect) }}>
      {/* Until redrawn at a new width, the old drawing is stretched to fit. */}
      <div
        ref={hostRef}
        className="pdf-viewer-host"
        style={drawn && drawn.width !== width ? { transform: `scale(${width / drawn.width})` } : undefined}
      />
      {drawn && renderOverlay && (
        <div className="pdf-viewer-overlay">
          {renderOverlay({ n, wrap: drawn.wrap, canvas: drawn.canvas, textDiv: drawn.textDiv })}
        </div>
      )}
    </div>
  );
});
