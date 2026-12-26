"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, FileText } from "lucide-react";
import { locateChunk, locateInText, type PageItems } from "@/lib/tutor/highlight";
import type { Mark } from "@/lib/tutor/marks";
import MarksOverlay from "./MarksOverlay";
import type { PlacedMark } from "./MarkupContext";
import { loadPdf, renderPage } from "./pdf";

// Shows the document a tutor source came from, with the source's chunk
// highlighted. PDFs are drawn with pdf.js inside our own page (canvas + text
// layer), because the browser's built-in PDF viewer, used on the lesson page,
// cannot be reached from page code. Notes are shown as text. The tutor's marks
// on the source, if any, are drawn over it.

type SourceDocument =
  | { kind: "pdf"; url: string; fileName: string; pageStart: number; pageEnd: number; text: string }
  | { kind: "notes"; title: string; body: string; text: string };

const pageLabel = (a: number, b: number) => (a === b ? `page ${a}` : `pages ${a}–${b}`);

/** Stands in for a lesson block: these marks stay out of the lesson's MarkupContext. */
const VIEWER_BLOCK = "source-viewer";

/** The answer's marks as MarksOverlay takes them. Area marks are of the open page only. */
function usePlacedMarks(marks: Mark[] | undefined, start: number | null, end: number | null): PlacedMark[] {
  return useMemo(() => {
    const pages: PlacedMark["pages"] = start !== null && end !== null ? [start, end] : null;
    return (marks ?? [])
      .filter((m) => !m.box)
      .map((m, i) => ({ ...m, id: `${VIEWER_BLOCK}:${i}`, blockId: VIEWER_BLOCK, pages }));
  }, [marks, start, end]);
}

/**
 * Scrolls to the first mark drawn inside `ref`, once. Marks are drawn after the
 * passage has been scrolled to, so this wins; if none is found, that stays.
 */
function useScrollToFirstMark(ref: RefObject<HTMLElement | null>, marks: PlacedMark[]) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !marks.length) return;
    const observer = new MutationObserver(() => {
      const shape = el.querySelector(".marks-overlay-svg > *");
      if (!shape) return;
      observer.disconnect();
      shape.scrollIntoView({ block: "center" });
    });
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [ref, marks]);
}

export default function SourceViewer({
  chunkId,
  label,
  onClose,
  marks,
}: {
  chunkId: string;
  label: string;
  onClose: () => void;
  /** The tutor's marks on this source. */
  marks?: Mark[];
}) {
  const [doc, setDoc] = useState<SourceDocument | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Remounted per source (key={chunkId} in TutorChat), so state starts empty.
    const controller = new AbortController();
    fetch(`/api/tutor/source/${encodeURIComponent(chunkId)}`, { signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? "Couldn't load this document.");
        setDoc(body as SourceDocument);
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setError(e.message || "Couldn't load this document.");
      });
    return () => controller.abort();
  }, [chunkId]);

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="sticky top-0 z-10 -mx-1 flex items-center gap-2 bg-gray-50/95 px-1 py-1 backdrop-blur">
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold text-gray-700 btn-fill-gray-100"
        >
          <ArrowLeft size={14} /> Back to answer
        </button>
        <p className="min-w-0 flex-1 truncate text-right text-xs text-gray-500" title={label}>
          <FileText size={12} className="mr-1 inline align-[-1px]" />
          {doc?.kind === "pdf" ? `${doc.fileName}, ${pageLabel(doc.pageStart, doc.pageEnd)}` : label}
        </p>
      </div>
      {error ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p>
      ) : !doc ? (
        <p className="flex items-center gap-2 text-sm text-gray-500">
          <span className="h-2 w-2 animate-pulse rounded-full bg-primary" /> Opening the document…
        </p>
      ) : doc.kind === "pdf" ? (
        <PdfPages doc={doc} marks={marks} />
      ) : (
        <NotesText doc={doc} marks={marks} />
      )}
    </div>
  );
}

function PdfPages({ doc, marks }: { doc: Extract<SourceDocument, { kind: "pdf" }>; marks?: Mark[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const placed = usePlacedMarks(marks, doc.pageStart, doc.pageEnd);
  useScrollToFirstMark(containerRef, placed);
  // The chunk's own pages, once drawn: where marks can go.
  const [markable, setMarkable] = useState<{ page: number; wrap: HTMLDivElement; textDiv: HTMLDivElement }[]>([]);
  const [status, setStatus] = useState<"loading" | "done" | "no-match" | "error">("loading");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    // Aborting destroys the document (and its worker), even mid-load.
    const controller = new AbortController();
    container.replaceChildren();

    (async () => {
      const { pdf } = await loadPdf(doc.url, controller.signal);
      if (cancelled) return;

      const first = Math.max(1, doc.pageStart - 1);
      const last = Math.min(pdf.numPages, doc.pageEnd + 1);
      const width = container.clientWidth || 400;
      const layers: {
        page: number;
        layer: Awaited<ReturnType<typeof renderPage>>["textLayer"];
        wrap: HTMLDivElement;
        textDiv: HTMLDivElement;
      }[] = [];

      for (let n = first; n <= last; n++) {
        const { wrap, textDiv, textLayer } = await renderPage(pdf, n, width, controller.signal);
        if (cancelled) return;
        const caption = document.createElement("p");
        caption.className = "tutor-pdf-caption";
        caption.textContent = `Page ${n} of ${pdf.numPages}`;
        container.append(wrap, caption);
        layers.push({ page: n, layer: textLayer, wrap, textDiv });
      }

      // Search only the chunk's own pages, as ingestion cut it from them.
      const inRange = layers.filter((l) => l.page >= doc.pageStart && l.page <= doc.pageEnd);
      const pages: PageItems[] = inRange.map((l) => ({ page: l.page, items: l.layer.textContentItemsStr }));
      const found = locateChunk(doc.text, pages);
      setMarkable(inRange);
      if (!found) {
        setStatus("no-match");
        container.querySelector(`[data-page="${doc.pageStart}"]`)?.scrollIntoView({ block: "start" });
        return;
      }
      let firstDiv: HTMLElement | null = null;
      for (const ref of found.refs) {
        const div = inRange.find((l) => l.page === ref.page)?.layer.textDivs[ref.item];
        if (!div) continue;
        div.classList.add("tutor-hl");
        firstDiv ??= div;
      }
      setStatus("done");
      firstDiv?.scrollIntoView({ block: "center" });
    })().catch((e) => {
      if (!cancelled) {
        console.error("tutor source viewer", e);
        setStatus("error");
      }
    });

    return () => {
      cancelled = true;
      controller.abort();
      setMarkable([]);
    };
  }, [doc]);

  return (
    <div className="flex flex-col gap-2">
      {status === "loading" && (
        <p className="flex items-center gap-2 text-sm text-gray-500">
          <span className="h-2 w-2 animate-pulse rounded-full bg-primary" /> Drawing the pages…
        </p>
      )}
      {status === "no-match" && (
        <p className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-600">
          Couldn&apos;t pinpoint the passage; it&apos;s on {pageLabel(doc.pageStart, doc.pageEnd)}.
        </p>
      )}
      {status === "error" && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Couldn&apos;t load this document.
        </p>
      )}
      <div ref={containerRef} className="tutor-pdf flex flex-col items-center gap-1" />
      {markable.map(({ page, wrap, textDiv }) =>
        createPortal(<MarksOverlay pageEl={wrap} textEl={textDiv} page={page} marks={placed} />, wrap, page),
      )}
    </div>
  );
}

function NotesText({ doc, marks }: { doc: Extract<SourceDocument, { kind: "notes" }>; marks?: Mark[] }) {
  const markRef = useRef<HTMLElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // The words are read from, and the marks drawn over, this element.
  const [textEl, setTextEl] = useState<HTMLDivElement | null>(null);
  const placed = usePlacedMarks(marks, null, null);
  useScrollToFirstMark(wrapRef, placed);
  const range = locateInText(doc.text, doc.body);
  useEffect(() => {
    markRef.current?.scrollIntoView({ block: "center" });
  }, [doc]);

  return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-3">
      <p className="mb-2 text-sm font-semibold text-gray-800">{doc.title}</p>
      {!range && (
        <p className="mb-2 text-xs text-gray-500">Couldn&apos;t pinpoint the passage in these notes.</p>
      )}
      <div ref={wrapRef} className="relative">
        <div ref={setTextEl} className="whitespace-pre-wrap text-[13px] leading-relaxed text-gray-700">
          {range ? (
            <>
              {doc.body.slice(0, range.start)}
              <mark ref={markRef} className="tutor-hl">
                {doc.body.slice(range.start, range.end)}
              </mark>
              {doc.body.slice(range.end)}
            </>
          ) : (
            doc.body
          )}
        </div>
        {textEl && <MarksOverlay pageEl={textEl} textEl={textEl} page={null} marks={placed} />}
      </div>
    </div>
  );
}
