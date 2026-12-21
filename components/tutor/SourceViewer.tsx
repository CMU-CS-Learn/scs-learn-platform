"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, FileText } from "lucide-react";
import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import { locateChunk, locateInText, type PageItems } from "@/lib/tutor/highlight";

// Shows the document a tutor source came from, with the source's chunk
// highlighted. PDFs are drawn with pdf.js inside our own page (canvas + text
// layer), because the browser's built-in PDF viewer, used on the lesson page,
// cannot be reached from page code. Notes are shown as text.

type SourceDocument =
  | { kind: "pdf"; url: string; fileName: string; pageStart: number; pageEnd: number; text: string }
  | { kind: "notes"; title: string; body: string; text: string };

const pageLabel = (a: number, b: number) => (a === b ? `page ${a}` : `pages ${a}–${b}`);

export default function SourceViewer({ chunkId, label, onClose }: { chunkId: string; label: string; onClose: () => void }) {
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
        <PdfPages doc={doc} />
      ) : (
        <NotesText doc={doc} />
      )}
    </div>
  );
}

function PdfPages({ doc }: { doc: Extract<SourceDocument, { kind: "pdf" }> }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "done" | "no-match" | "error">("loading");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    // Set synchronously right after the cancelled check below, so cleanup
    // always destroys a created task (and its worker).
    let task: PDFDocumentLoadingTask | null = null;
    container.replaceChildren();

    (async () => {
      const pdfjs = await import("pdfjs-dist");
      if (cancelled) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      task = pdfjs.getDocument({ url: doc.url });
      const pdf = await task.promise;
      if (cancelled) return;

      const first = Math.max(1, doc.pageStart - 1);
      const last = Math.min(pdf.numPages, doc.pageEnd + 1);
      const width = container.clientWidth || 400;
      const dpr = window.devicePixelRatio || 1;
      const layers: { page: number; layer: InstanceType<typeof pdfjs.TextLayer> }[] = [];

      for (let n = first; n <= last; n++) {
        const page = await pdf.getPage(n);
        if (cancelled) return;
        const scale = width / page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale });

        const wrap = document.createElement("div");
        wrap.className = "tutor-pdf-page";
        wrap.dataset.page = String(n);
        wrap.style.width = `${viewport.width}px`;
        wrap.style.height = `${viewport.height}px`;
        wrap.style.setProperty("--total-scale-factor", String(scale));

        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        const textDiv = document.createElement("div");
        textDiv.className = "textLayer";
        wrap.append(canvas, textDiv);
        const caption = document.createElement("p");
        caption.className = "tutor-pdf-caption";
        caption.textContent = `Page ${n} of ${pdf.numPages}`;
        container.append(wrap, caption);

        await page.render({ canvas, viewport, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] }).promise;
        const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport });
        await layer.render();
        if (cancelled) return;
        layers.push({ page: n, layer });
      }

      // Search only the chunk's own pages, as ingestion cut it from them.
      const inRange = layers.filter((l) => l.page >= doc.pageStart && l.page <= doc.pageEnd);
      const pages: PageItems[] = inRange.map((l) => ({ page: l.page, items: l.layer.textContentItemsStr }));
      const found = locateChunk(doc.text, pages);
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
      void task?.destroy();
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
    </div>
  );
}

function NotesText({ doc }: { doc: Extract<SourceDocument, { kind: "notes" }> }) {
  const markRef = useRef<HTMLElement>(null);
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
      <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-gray-700">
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
    </div>
  );
}
