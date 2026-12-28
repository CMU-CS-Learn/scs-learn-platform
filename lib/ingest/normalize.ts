import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { DOCX_MIME, GOOGLE_DOC_MIME, GOOGLE_SLIDES_MIME } from "@/lib/google/drive";
import type { ContentBlock } from "@/lib/ingest/ai";
import {
  detectVideoLink,
  extractDocParagraphsFromZip,
  extractPdfLines,
  extractSlideTextFromZip,
} from "@/lib/ingest/extract";
import { htmlToBlocks, markdownToBlocks, notebookToBlocks } from "@/lib/ingest/rich-text";
import { plainTextToBlocks, type TextBlock } from "@/lib/ingest/text";
import type { ImportContext, ResolvedFile, SlideText, SourceFile } from "@/lib/ingest/types";

// Normalize (no AI): fetch each file from its source and decide what it is to
// a browser - a PDF, a Google Slides deck, a .pptx, document text, a video
// link - and what text the AI steps can read from it. Works the same for
// every source; only the bytes come from the adapter.

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
/** Notebooks carry their outputs (often base64 images); only the cells are read. */
const MAX_NOTEBOOK_BYTES = 30 * 1024 * 1024;

/** Each gets the file's URL, for resolving relative links and images. */
const TEXT_PARSERS: Record<string, (text: string, base?: string) => TextBlock[]> = {
  "text/html": htmlToBlocks,
  "text/markdown": markdownToBlocks,
  "text/plain": (text) => plainTextToBlocks(text),
  "application/x-ipynb+json": notebookToBlocks,
};

function isDocument(file: SourceFile): boolean {
  return file.mimeType === GOOGLE_DOC_MIME || file.mimeType === DOCX_MIME;
}

async function loadZip(bytes: Buffer | null): Promise<JSZip | null> {
  return bytes ? JSZip.loadAsync(bytes).catch(() => null) : null;
}

/** Lines of a Doc/.docx, for spotting a doc that is just a link to a lecture video. */
async function documentLines(
  ctx: ImportContext,
  file: SourceFile,
  pdfBase64: string | null,
  paragraphs: string[]
): Promise<string[]> {
  if (paragraphs.length > 0) return paragraphs;
  if (pdfBase64) {
    const lines = await extractPdfLines(pdfBase64).catch(() => []);
    if (lines.length > 0) return lines;
  }
  const text = (await ctx.source.fetch(file, "text"))?.toString("utf-8") ?? "";
  return text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
}

export async function resolveFile(ctx: ImportContext, file: SourceFile): Promise<ResolvedFile> {
  if (file.mimeType.startsWith("video/")) return { kind: "video", videoUrl: file.url ?? "" };
  // Rendered later through Google's own Slides renderer.
  if (file.mimeType === GOOGLE_SLIDES_MIME) return { kind: "google_slides" };

  // HTML pages, Markdown, notebooks, plain text.
  const parseText = TEXT_PARSERS[file.mimeType];
  if (parseText) {
    const bytes = await ctx.source.fetch(file, "original");
    const cap = file.mimeType === "application/x-ipynb+json" ? MAX_NOTEBOOK_BYTES : MAX_TEXT_BYTES;
    if (!bytes || bytes.length > cap) return { kind: "unsupported" };
    const blocks = parseText(bytes.toString("utf-8"), file.url ?? undefined);
    const video = detectVideoLink(blocks.map((b) => b.text));
    if (video) return { kind: "video", videoUrl: video };
    return blocks.length > 0 ? { kind: "document_text", blocks } : { kind: "unsupported" };
  }

  const [pdfBytes, zip] = await Promise.all([
    ctx.source.fetch(file, "pdf"),
    ctx.source.fetch(file, "ooxml").then(loadZip),
  ]);
  const pdfBase64 = pdfBytes ? pdfBytes.toString("base64") : null;

  // A .pptx (not PDF-exportable) whose slides are just a video link.
  const slides: SlideText[] = !pdfBase64 && zip ? await extractSlideTextFromZip(zip).catch(() => []) : [];
  const slideVideo = slides.length > 0 ? detectVideoLink(slides.flatMap((s) => s.texts)) : null;
  if (slideVideo) return { kind: "video", videoUrl: slideVideo };

  const paragraphs = zip && isDocument(file) ? await extractDocParagraphsFromZip(zip).catch(() => []) : [];
  if (isDocument(file)) {
    const docVideo = detectVideoLink(await documentLines(ctx, file, pdfBase64, paragraphs));
    if (docVideo) return { kind: "video", videoUrl: docVideo };
  }

  if (pdfBase64) return { kind: "pdf", pdfBase64 };
  if (zip && slides.length > 0) return { kind: "pptx", slides, zip };
  // An uploaded .docx isn't PDF-exportable via Drive, but its text is readable.
  if (paragraphs.length > 0) return { kind: "document_text", blocks: paragraphs.map((text) => ({ type: "p", text })) };
  return { kind: "unsupported" };
}

// ---------------------------------------------------------- AI-readable content

const MAX_CLASSIFY_PAGES = 8;
const MAX_CLASSIFY_CHARS = 6000;

async function firstPdfPages(pdfBase64: string, maxPages: number): Promise<string> {
  try {
    const source = await PDFDocument.load(Buffer.from(pdfBase64, "base64"), { ignoreEncryption: true });
    if (source.getPageCount() <= maxPages) return pdfBase64;
    const truncated = await PDFDocument.create();
    const pages = await truncated.copyPages(source, Array.from({ length: maxPages }, (_, i) => i));
    for (const page of pages) truncated.addPage(page);
    return Buffer.from(await truncated.save()).toString("base64");
  } catch {
    // Encrypted or malformed: classify from the whole file rather than not at all.
    return pdfBase64;
  }
}

function pdfBlock(pdfBase64: string): ContentBlock {
  return { type: "document", source: { type: "base64", media_type: "application/pdf", data: pdfBase64 } };
}

async function fetchPdfBase64(ctx: ImportContext, file: SourceFile): Promise<string | null> {
  return (await ctx.source.fetch(file, "pdf"))?.toString("base64") ?? null;
}

function slidesAsText(slides: SlideText[], emptySlide: string): string {
  return slides.map((s) => `Slide ${s.index}:\n${s.texts.length > 0 ? s.texts.join("\n") : emptySlide}`).join("\n\n");
}

/** Plain text of document blocks: headings, paragraphs, list items, code. */
export function blocksAsText(blocks: TextBlock[]): string[] {
  return blocks.map((b) => (b.type === "h" ? `# ${b.text}` : b.type === "li" ? `- ${b.text}` : b.text));
}

/**
 * The opening of a file (first ~8 pages/slides), enough for classification to
 * name what it is. Null when nothing is readable.
 */
export async function classificationContent(
  ctx: ImportContext,
  file: SourceFile,
  resolved: ResolvedFile
): Promise<ContentBlock | null> {
  switch (resolved.kind) {
    case "pdf":
      return pdfBlock(await firstPdfPages(resolved.pdfBase64, MAX_CLASSIFY_PAGES));
    case "google_slides": {
      const pdfBase64 = await fetchPdfBase64(ctx, file);
      return pdfBase64 ? pdfBlock(await firstPdfPages(pdfBase64, MAX_CLASSIFY_PAGES)) : null;
    }
    case "pptx":
      return {
        type: "text",
        text: `This file couldn't be converted to a PDF, so here is the raw text pulled out of the slide deck's own XML - titles, captions, and speaker notes only; drawings and photos are not included.\n\n${slidesAsText(resolved.slides.slice(0, MAX_CLASSIFY_PAGES), "(no extractable text on this slide)")}`,
      };
    case "document_text": {
      const text = blocksAsText(resolved.blocks).map((p, i) => `Page ${i + 1}:\n${p}`).join("\n\n");
      return {
        type: "text",
        text: `This file couldn't be converted to a PDF, so here is the extractable text from the document:\n\n${text.slice(0, MAX_CLASSIFY_CHARS)}`,
      };
    }
    default:
      return null;
  }
}

/**
 * A teaching file's text, for writing practice questions about it. Text
 * layers only (no PDF pages as images), so a 100-slide lecture stays cheap.
 * Empty when nothing is readable: a video, or a scanned PDF.
 */
export async function teachingText(ctx: ImportContext, file: SourceFile, resolved: ResolvedFile): Promise<string> {
  const pdfText = async (pdfBase64: string | null) =>
    pdfBase64 ? (await extractPdfLines(pdfBase64).catch(() => [] as string[])).join("\n") : "";
  switch (resolved.kind) {
    case "pdf":
      return pdfText(resolved.pdfBase64);
    case "google_slides":
      return pdfText(await fetchPdfBase64(ctx, file));
    case "pptx":
      return slidesAsText(resolved.slides, "");
    case "document_text":
      return blocksAsText(resolved.blocks).join("\n\n");
    default:
      return "";
  }
}

/**
 * The whole file for question extraction: the PDF when there is one, plus the
 * document text for Docs so small OCR gaps don't hide problems.
 */
export async function extractionContent(
  ctx: ImportContext,
  file: SourceFile,
  resolved: ResolvedFile
): Promise<ContentBlock[]> {
  switch (resolved.kind) {
    case "pdf":
      return [pdfBlock(resolved.pdfBase64)];
    case "google_slides": {
      const pdfBase64 = await fetchPdfBase64(ctx, file);
      return pdfBase64 ? [pdfBlock(pdfBase64)] : [];
    }
    case "document_text": {
      const pdfBase64 = await fetchPdfBase64(ctx, file);
      const body = blocksAsText(resolved.blocks).join("\n\n").trim();
      return [
        ...(pdfBase64 ? [pdfBlock(pdfBase64)] : []),
        ...(body ? [{ type: "text" as const, text: `Document text extracted from "${file.name}":\n\n${body}` }] : []),
      ];
    }
    case "pptx":
      return [{ type: "text", text: `Slide deck text:\n\n${slidesAsText(resolved.slides, "(no extractable text)")}` }];
    default:
      return [];
  }
}
