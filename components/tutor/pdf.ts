import type { PDFDocumentProxy, TextLayer } from "pdfjs-dist";

// pdf.js pieces shared by the tutor's source viewer and the lesson PDF viewer.
// Browser only. pdf.js itself is imported on first use, so pages without a PDF
// don't download it.

/**
 * Opens a PDF. Call `destroy` when done with it (it also stops the worker).
 * Aborting `signal` destroys it too, including while it is still loading.
 */
export async function loadPdf(
  url: string,
  signal?: AbortSignal
): Promise<{ pdf: PDFDocumentProxy; destroy: () => void }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  signal?.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ url });
  const destroy = () => void task.destroy();
  signal?.addEventListener("abort", destroy, { once: true });
  try {
    return { pdf: await task.promise, destroy };
  } catch (e) {
    destroy();
    throw e;
  }
}

/** Largest canvas for one page, in device pixels (pdf.js's default too). */
const MAX_CANVAS_PIXELS = 2 ** 24;

/**
 * Builds page `n` at `width` CSS pixels: a `.tutor-pdf-page` box holding the
 * canvas and the text layer. The caller puts `wrap` in the document, inside a
 * `.tutor-pdf` element (the text layer's styles are scoped to it). Aborting
 * `signal` cancels the drawing, and the promise rejects.
 */
export async function renderPage(
  pdf: PDFDocumentProxy,
  n: number,
  width: number,
  signal?: AbortSignal
): Promise<{
  wrap: HTMLDivElement;
  canvas: HTMLCanvasElement;
  textDiv: HTMLDivElement;
  textLayer: TextLayer;
}> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const page = await pdf.getPage(n);
  signal?.throwIfAborted();
  const scale = width / page.getViewport({ scale: 1 }).width;
  const viewport = page.getViewport({ scale });
  // Sharp on high-density screens, but capped so one page's canvas stays under
  // MAX_CANVAS_PIXELS (as pdf.js's maxCanvasPixels does) when zoomed in.
  const dpr = Math.min(
    window.devicePixelRatio || 1,
    Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height))
  );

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

  const task = page.render({ canvas, viewport, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] });
  let textLayer: TextLayer | null = null;
  const cancel = () => {
    task.cancel();
    textLayer?.cancel();
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    await task.promise;
    signal?.throwIfAborted();
    textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport });
    await textLayer.render();
    signal?.throwIfAborted();
    return { wrap, canvas, textDiv, textLayer };
  } catch (e) {
    // Give the bitmap back now rather than when the element is collected.
    canvas.width = canvas.height = 0;
    throw e;
  } finally {
    signal?.removeEventListener("abort", cancel);
    // Drops the page's decoded data; skipped by pdf.js if it is still drawing.
    page.cleanup();
  }
}
