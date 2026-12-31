import type JSZip from "jszip";
import type { SlideText } from "@/lib/ingest/types";

// Deterministic (no AI) text and image extraction from file bytes: OOXML
// slide decks and documents, and PDF text layers.

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// PowerPoint splits one line into several <a:t> runs whenever formatting
// changes mid-line (a subscript in "Pr(c1)", say). Joining runs per <a:p>
// paragraph restores the line; <a:br/> is a real line break.
function extractTextRuns(xml: string): string[] {
  const lines: string[] = [];
  for (const paragraph of xml.matchAll(/<a:p>[\s\S]*?<\/a:p>/g)) {
    for (const segment of paragraph[0].split(/<a:br\b[^>]*(?:\/>|>[\s\S]*?<\/a:br>)/)) {
      const text = [...segment.matchAll(/<a:t>([^<]*)<\/a:t>/g)]
        .map((match) => decodeXmlEntities(match[1]))
        .join("")
        .trim();
      if (text) lines.push(text);
    }
  }
  return lines;
}

/** "../media/image5.png" relative to ppt/slides/ -> "ppt/media/image5.png". */
function resolveSlideRelsTarget(target: string): string {
  const parts = ["ppt", "slides"];
  for (const segment of target.split("/")) {
    if (segment === "..") parts.pop();
    else if (segment !== ".") parts.push(segment);
  }
  return parts.join("/");
}

/** Media paths a slide's own relationships file says it embeds. */
function slideImagePaths(relsXml: string): string[] {
  const paths: string[] = [];
  for (const tag of relsXml.matchAll(/<Relationship\b[^>]*\/>/g)) {
    const type = tag[0].match(/Type="([^"]*)"/)?.[1];
    const target = tag[0].match(/Target="([^"]*)"/)?.[1];
    if (type && target && /\/image$/.test(type)) paths.push(resolveSlideRelsTarget(target));
  }
  return paths;
}

/** Each slide's text, speaker notes and embedded image paths, in slide order. */
export async function extractSlideTextFromZip(zip: JSZip): Promise<SlideText[]> {
  const slides: SlideText[] = [];
  for (const path of Object.keys(zip.files)) {
    const indexMatch = path.match(/^ppt\/slides\/slide(\d+)\.xml$/i);
    if (!indexMatch) continue;
    const index = Number(indexMatch[1]);

    const texts = extractTextRuns(await zip.files[path].async("text"));
    const notesFile = zip.files[`ppt/notesSlides/notesSlide${index}.xml`];
    const notes = notesFile ? extractTextRuns(await notesFile.async("text")) : [];
    const relsFile = zip.files[`ppt/slides/_rels/slide${index}.xml.rels`];
    const imagePaths = relsFile ? slideImagePaths(await relsFile.async("text")) : [];

    slides.push({ index, texts: [...texts, ...notes.map((note) => `[speaker note] ${note}`)], imagePaths });
  }
  return slides.sort((a, b) => a.index - b.index);
}

/** Paragraph text from a .docx zip's word/document.xml. */
export async function extractDocParagraphsFromZip(zip: JSZip): Promise<string[]> {
  const docFile = zip.files["word/document.xml"];
  if (!docFile) return [];
  const xml = await docFile.async("text");
  const paragraphs: string[] = [];
  for (const match of xml.matchAll(/<w:p[\s\S]*?<\/w:p>/g)) {
    const text = [...match[0].matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
      .map((m) => decodeXmlEntities(m[1] ?? ""))
      .join("")
      .trim();
    if (text) paragraphs.push(text);
  }
  return paragraphs;
}

export type ZipImage = { data: Buffer; contentType: string; sourcePath: string };

// Only formats Claude's vision input accepts; EMF/WMF/TIFF would need conversion.
const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
};

/** The images at the given zip paths, in order, up to maxCount. */
export async function extractImagesFromZipByPaths(
  zip: JSZip,
  paths: Iterable<string>,
  maxCount: number
): Promise<ZipImage[]> {
  const images: ZipImage[] = [];
  for (const path of paths) {
    if (images.length >= maxCount) break;
    const file = zip.files[path];
    const contentType = IMAGE_CONTENT_TYPES[path.match(/\.(\w+)$/)?.[1]?.toLowerCase() ?? ""];
    if (!file || !contentType) continue;
    images.push({ data: await file.async("nodebuffer"), contentType, sourcePath: path });
  }
  return images;
}

/** Each PDF page's text-layer lines, top to bottom. Empty for scanned pages. */
export async function extractPdfLines(pdfBase64: string): Promise<string[]> {
  // The legacy build avoids the worker/DOM APIs the standard build expects.
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // pdf.js refuses a Node Buffer ("provide binary data as Uint8Array"): copy it into a plain one.
  const loadingTask = getDocument({ data: new Uint8Array(Buffer.from(pdfBase64, "base64")), verbosity: 0 });
  const doc = await loadingTask.promise;

  const lines: string[] = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    let currentLine = "";
    let lastY: number | null = null;
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const y = item.transform[5];
      if (lastY !== null && Math.abs(y - lastY) > 1 && currentLine.trim()) {
        lines.push(currentLine.trim());
        currentLine = "";
      }
      currentLine += item.str + (item.hasEOL ? "\n" : "");
      lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
    page.cleanup();
  }

  await loadingTask.destroy();
  return lines;
}

const VIDEO_URL_PATTERN =
  /https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?v=[\w-]+|youtu\.be\/[\w-]+|vimeo\.com\/\d+|drive\.google\.com\/file\/d\/[\w-]+)\S*/i;

/**
 * The video URL when a file's text is essentially just a link to a lecture
 * recording; null when the URL is only mentioned among real content.
 */
export function detectVideoLink(texts: string[]): string | null {
  const joined = texts.join(" ");
  const match = joined.match(VIDEO_URL_PATTERN);
  if (!match) return null;
  return joined.replace(match[0], "").trim().length > 200 ? null : match[0];
}
