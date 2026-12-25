"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Download, Minus, Plus } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdf, renderPage } from "@/components/tutor/pdf";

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
   * Drawn over each rendered page, filling it. Stays mounted across zoom, with
   * new elements once the page is redrawn: store positions as fractions of the
   * page, and set pointer-events: auto on whatever should receive the pointer.
   */
  renderOverlay?: (page: PdfOverlayPage) => ReactNode;
};

const ZOOMS = [0.75, 1, 1.25, 1.5, 2];

/** Supabase Storage is another origin, where `<a download>` is ignored. */
function downloadHref(url: string): string {
  if (!url.includes("/storage/v1/object/")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}download=`;
}

export default function PdfSlideViewer(props: Props) {
  // A new PDF starts over (page count, zoom, failure).
  return <Viewer key={props.url} {...props} />;
}

function Viewer({ url, title, blockId, renderOverlay }: Props) {
  const pagesRef = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<{ pdf: PDFDocumentProxy; aspect: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [containerWidth, setContainerWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [current, setCurrent] = useState(1);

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
  // because the lesson column scrolls rather than the document.
  useEffect(() => {
    const update = () => {
      const pages = pagesRef.current?.children;
      if (!pages) return;
      let n = 1;
      for (let i = 0; i < pages.length; i++) {
        if (pages[i].getBoundingClientRect().top <= window.innerHeight / 2) n = i + 1;
      }
      setCurrent(n);
    };
    document.addEventListener("scroll", update, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", update, { capture: true });
  }, []);

  if (failed) return <iframe src={url} className="slide-deck-pdf" title={title} />;

  const width = Math.floor(containerWidth * zoom);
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
        <span className="tabular-nums">{doc ? `Page ${current} of ${doc.pdf.numPages}` : "Loading slides…"}</span>
        <a
          href={downloadHref(url)}
          download
          className="inline-flex items-center gap-1.5 rounded px-2 py-1 font-semibold btn-fill-gray-100"
        >
          <Download size={14} aria-hidden /> Download
        </a>
      </div>
      <div ref={pagesRef} className="pdf-viewer-pages tutor-pdf" role="region" aria-label={title} tabIndex={0}>
        {doc && width > 0 ? (
          Array.from({ length: doc.pdf.numPages }, (_, i) => (
            <Page
              key={i + 1}
              pdf={doc.pdf}
              n={i + 1}
              width={width}
              aspect={doc.aspect}
              onError={fail}
              renderOverlay={renderOverlay}
            />
          ))
        ) : (
          <div style={{ aspectRatio: "16 / 9" }} />
        )}
      </div>
    </div>
  );
}

/** The nearest ancestor that scrolls, so the observer's margin applies to it. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  // Starts above the pages container, which only scrolls sideways.
  for (let p = el.parentElement?.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/**
 * One page: a box of the right size straight away, drawn when it comes within
 * a screen of view, and redrawn there when the width changes.
 */
function Page({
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
  const [drawn, setDrawn] = useState<(PdfOverlayPage & { width: number; aspect: number }) | null>(null);
  const drawnWidth = drawn?.width;

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new IntersectionObserver((entries) => setVisible(entries[entries.length - 1].isIntersecting), {
      root: scrollParent(box),
      rootMargin: "100% 0px",
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || drawnWidth === width) return;
    let cancelled = false;
    renderPage(pdf, n, width)
      .then(({ wrap, canvas, textDiv }) => {
        if (cancelled) return;
        hostRef.current?.replaceChildren(wrap);
        setDrawn({ n, wrap, canvas, textDiv, width, aspect: parseFloat(wrap.style.height) / parseFloat(wrap.style.width) });
      })
      .catch((e) => {
        if (!cancelled) onError(e);
      });
    return () => {
      cancelled = true;
    };
  }, [pdf, n, width, visible, drawnWidth, onError]);

  return (
    <div
      ref={boxRef}
      className="pdf-viewer-page"
      style={{ width, height: width * (drawn?.aspect || aspect) }}
    >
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
}
