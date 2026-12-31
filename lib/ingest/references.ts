import { PDFDocument } from "pdf-lib";
import { structuredCall, type ContentBlock } from "@/lib/ingest/ai";
import { getDriveClient } from "@/lib/google/drive";
import {
  bodyLines,
  chapterSummaries,
  findBookReferences,
  indexBookPages,
  pagesForReferences,
  type BookIndex,
} from "@/lib/ingest/reference-index";
import { blocksAsText } from "@/lib/ingest/normalize";
import { findHomeworkListings, type HomeworkListing } from "@/lib/ingest/reference-index";
import type { CoursePlan, PlanAssessment, PlanUnit, ResolvedFile, SourceFile } from "@/lib/ingest/types";

// Reference materials (a course textbook). Never published as lessons: the
// book stays on its own site, is indexed once per import, and only the pages
// a problem set points at are shown to Opus. Units get a "Read" link to the
// matching chapter on the book's own site, so we never host a copy.

export type ReferenceBook = {
  title: string;
  /** Where students read it: the instructor's link, never a copy of ours. */
  url: string;
  index: BookIndex;
  pdf: PDFDocument;
};

const MAX_BOOK_BYTES = 80 * 1024 * 1024;

/** The PDF behind a link: a direct URL, or a Drive file (".../file/d/<id>/..."). */
async function fetchPdf(link: string): Promise<Buffer> {
  const driveId = link.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([\w-]+)/)?.[1];
  if (driveId) {
    const drive = await getDriveClient();
    const response = await drive.files.get({ fileId: driveId, alt: "media", supportsAllDrives: true }, { responseType: "arraybuffer" });
    return Buffer.from(response.data as ArrayBuffer);
  }
  const url = /^https?:\/\//i.test(link) ? link : `https://${link}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > MAX_BOOK_BYTES) throw new Error("the PDF is over 80 MB");
  return Buffer.from(await response.arrayBuffer());
}

/** Each page's text lines (pdf.js, as extractPdfLines does, but kept per page). */
async function pageLines(bytes: Buffer): Promise<string[][]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  const doc = await loadingTask.promise;
  const pages: string[][] = [];
  for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    const lines: string[] = [];
    let current = "";
    let lastY: number | null = null;
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const y = item.transform[5];
      if (lastY !== null && Math.abs(y - lastY) > 1 && current.trim()) {
        lines.push(current);
        current = "";
      }
      current += item.str + (item.hasEOL ? "\n" : "");
      lastY = y;
    }
    if (current.trim()) lines.push(current);
    pages.push(lines.flatMap((l) => l.split("\n")).map((l) => l.trim()).filter(Boolean));
    page.cleanup();
  }
  await loadingTask.destroy();
  return pages;
}

/** The cover's opening lines, up to the author (an all-caps line) or the publisher. */
function titleFromCover(lines: string[][]): string | null {
  const cover = bodyLines(lines.slice(0, Math.max(10, Math.min(lines.length, 30))))[0] ?? [];
  const words: string[] = [];
  for (const line of cover.slice(0, 4)) {
    if (/^[^a-z]*[A-Z]{3}[^a-z]*$/.test(line) || /\b(press|edition|publish|illustrated|by)\b/i.test(line)) break;
    words.push(line);
  }
  const title = words.join(" ").replace(/\s+/g, " ").trim();
  return title.length >= 4 && title.length <= 120 ? title : null;
}

function titleFor(pdf: PDFDocument, lines: string[][], link: string): string {
  const fromMetadata = pdf.getTitle()?.trim();
  if (fromMetadata && !/^untitled|\.(tex|dvi|pdf)$/i.test(fromMetadata)) return fromMetadata;
  const fromCover = titleFromCover(lines);
  if (fromCover) return fromCover;
  const fileName = decodeURIComponent(link.split(/[?#]/)[0]!.split("/").pop() ?? "").replace(/\.pdf$/i, "");
  return fileName.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim() || "Course textbook";
}

/** Loads and indexes each reference link; a link that fails is a warning, not a failed import. */
export async function loadReferenceBooks(links: string[]): Promise<{ books: ReferenceBook[]; warnings: string[] }> {
  const books: ReferenceBook[] = [];
  const warnings: string[] = [];
  for (const link of links.map((l) => l.trim()).filter(Boolean)) {
    try {
      const bytes = await fetchPdf(link);
      if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("it isn't a PDF");
      const [pdf, lines] = await Promise.all([PDFDocument.load(bytes, { ignoreEncryption: true }), pageLines(bytes)]);
      const index = indexBookPages(lines);
      const title = titleFor(pdf, lines, link);
      const exercises = index.chapters.reduce((n, c) => n + c.exercises.length, 0);
      console.log(`references: "${title}" - ${index.pageCount} pages, ${index.chapters.length} chapters, ${exercises} exercises`);
      if (index.chapters.length === 0) warnings.push(`Couldn't find numbered chapters in "${title}", so homework can't pull exercises from it.`);
      books.push({ title, url: /^https?:\/\//i.test(link) ? link : `https://${link}`, index, pdf });
    } catch (error) {
      warnings.push(`Couldn't read the reference "${link}": ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { books, warnings };
}

/** Pages startPage..endPage (1-based, inclusive) of the book as their own PDF. */
export async function bookPagesPdf(book: ReferenceBook, startPage: number, endPage: number): Promise<Buffer> {
  const out = await PDFDocument.create();
  const last = Math.min(endPage, book.pdf.getPageCount());
  const indices = Array.from({ length: Math.max(0, last - startPage + 1) }, (_, i) => startPage - 1 + i);
  for (const page of await out.copyPages(book.pdf, indices)) out.addPage(page);
  return Buffer.from(await out.save());
}

async function slicePages(book: ReferenceBook, startPage: number, endPage: number): Promise<string> {
  return (await bookPagesPdf(book, startPage, endPage)).toString("base64");
}

/**
 * The book pages some text (a problem set and its answer key) refers to, as
 * PDF blocks with a note on what each is. Empty when it refers to nothing.
 */
export async function referencePagesFor(books: ReferenceBook[], text: string): Promise<{ blocks: ContentBlock[]; labels: string[] }> {
  const refs = findBookReferences(text);
  if (refs.length === 0 || books.length === 0) return { blocks: [], labels: [] };
  const blocks: ContentBlock[] = [];
  const labels: string[] = [];
  for (const book of books) {
    for (const range of pagesForReferences(book.index, refs)) {
      blocks.push(
        {
          type: "text",
          text: `--- Pages ${range.startPage}-${range.endPage} of the course textbook "${book.title}", for ${range.labels.join(", ")}. The problem set above refers to these; write each referenced exercise out in full as its own question (keeping its parts), using the textbook's wording. If an answer key is given above, use it. Ignore other exercises on these pages. ---`,
        },
        { type: "document", source: { type: "base64", media_type: "application/pdf", data: await slicePages(book, range.startPage, range.endPage) } }
      );
      labels.push(...range.labels);
    }
  }
  return { blocks, labels };
}

/** A link that opens the book at a page in the browser's PDF viewer. */
const pageLink = (book: ReferenceBook, page: number) => `${book.url.split("#")[0]}#page=${page}`;

/**
 * Puts a "Read" pointer in each unit for the chapters it covers: one Opus call
 * per book, chapter titles and section names against unit titles and skills.
 */
/** The chapter number in a file name: "chpt2.pdf", "Chapter 02 - Events.pdf", "ch2.pdf". */
export function chapterNumberIn(name: string): number | null {
  const m = name.replace(/\.[a-z0-9]+$/i, "").match(/\bch(?:apter|apt|pt|p|t)?[\s_.-]*0*(\d{1,2})(?!\d)/i);
  return m ? Number(m[1]) : null;
}

/**
 * Whether a lesson in the unit already shows chapter n of the book: a file
 * from the book's own folder named for that chapter (the author's per-chapter
 * PDFs), or a file titled "Chapter n". Slides named "Chpt2" elsewhere don't count.
 */
function lessonsShowChapter(unit: PlanUnit, book: ReferenceBook, n: number): boolean {
  const folder = (url: string) => url.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
  const bookFolder = /^https?:/i.test(book.url) ? folder(book.url) : null;
  return unit.lessons.some((lesson) =>
    [...lesson.notesFiles, ...lesson.slideFiles].some((file) => {
      if (/\bchapter[\s_.-]*0*(\d{1,2})(?!\d)/i.exec(file.name)?.[1] === String(n)) return true;
      return bookFolder !== null && !!file.url && folder(file.url) === bookFolder && chapterNumberIn(file.name) === n;
    })
  );
}

export async function addChapterReadings(plan: CoursePlan, books: ReferenceBook[]): Promise<void> {
  if (plan.units.length === 0) return;
  for (const book of books) {
    if (book.index.chapters.length === 0) continue;
    const units = plan.units.map((u, i) => ({ unitIndex: i, title: u.title, summary: u.summary ?? "", skills: u.skills ?? [] }));
    const parsed = await structuredCall<{ matches: { unitIndex: number; chapters: number[] }[] }>({
      label: "match-chapters",
      maxTokens: 4000,
      timeoutMs: 3 * 60 * 1000,
      schema: {
        type: "object",
        properties: {
          matches: {
            type: "array",
            items: {
              type: "object",
              properties: { unitIndex: { type: "integer" }, chapters: { type: "array", items: { type: "integer" } } },
              required: ["unitIndex", "chapters"],
              additionalProperties: false,
            },
          },
        },
        required: ["matches"],
        additionalProperties: false,
      },
      content: `Match the chapters of the course textbook "${book.title}" to the units of the course. For each unit, list the chapters a student should read for it (usually one or two, in book order). A chapter may serve more than one unit; leave a unit's list empty when no chapter fits, and leave out chapters the course doesn't cover. Judge by subject matter, not wording.\n\nUnits (JSON):\n${JSON.stringify(units, null, 2)}\n\nChapters:\n${chapterSummaries(book.index).join("\n")}`,
    }).catch((error: unknown) => {
      console.warn(`references: chapter matching failed for "${book.title}":`, error instanceof Error ? error.message : error);
      return null;
    });
    for (const match of parsed?.matches ?? []) {
      const unit = plan.units[match.unitIndex];
      if (!unit) continue;
      for (const n of [...new Set(match.chapters)].sort((a, b) => a - b)) {
        const chapter = book.index.chapters.find((c) => c.number === n);
        if (!chapter) continue;
        (unit.readings ??= []).push({
          label: `${book.title}, Chapter ${n}: ${chapter.title}`,
          url: pageLink(book, chapter.startPage),
          chapter: n,
          pages: `${chapter.startPage}-${chapter.endPage}`,
          inLessons: lessonsShowChapter(unit, book, n),
        });
      }
    }
  }
}

/** The unit that reads most of a homework's chapters (ties go to the later unit); else the last one reading an earlier chapter. */
function unitForChapters(units: PlanUnit[], chapters: number[]): PlanUnit | undefined {
  let best: { unit: PlanUnit; score: number } | undefined;
  for (const unit of units) {
    const read = new Set((unit.readings ?? []).map((r) => r.chapter));
    const score = chapters.filter((c) => read.has(c)).length;
    if (score > 0 && (!best || score >= best.score)) best = { unit, score };
  }
  if (best) return best.unit;
  const top = Math.max(...chapters);
  const earlier = units.filter((u) => (u.readings ?? []).some((r) => r.chapter <= top));
  return earlier.at(-1) ?? units.at(-1);
}

const homeworkPattern = (n: number) => new RegExp(`\\b(?:hw|homework|assignment|problem\\s*set|pset|ps)[\\s_-]*0*${n}\\b`, "i");

/**
 * Homework a course page lists as textbook exercises ("[HW 2: Events] 2.7,
 * 2.9 ..."): each becomes a homework built from the book's own pages, in the
 * unit that reads those chapters. A homework that already has a file (HW 1's
 * hw01.pdf) gets the listing added instead of a second copy.
 */
export function addHomeworkFromListings(
  plan: CoursePlan,
  files: { file: SourceFile; resolved: ResolvedFile }[],
  books: ReferenceBook[]
): string[] {
  if (books.length === 0 || plan.units.length === 0) return [];
  const listings: { listing: HomeworkListing; page: SourceFile }[] = [];
  const seen = new Set<number>();
  for (const { file, resolved } of files) {
    if (resolved.kind !== "document_text") continue;
    for (const listing of findHomeworkListings(blocksAsText(resolved.blocks).join("\n"))) {
      if (seen.has(listing.number)) continue;
      seen.add(listing.number);
      listings.push({ listing, page: file });
    }
  }
  const known = (ex: string) => books.some((b) => b.index.chapters.some((c) => c.exercises.some((e) => e.number === ex)));
  const added: string[] = [];
  for (const { listing, page } of listings) {
    const inBook = listing.exercises.filter(known);
    if (inBook.length === 0) continue;
    const entry = { line: listing.line, exercises: listing.exercises };
    const existing = plan.units
      .flatMap((u) => u.assessments)
      .find((a) => a.kind !== "programming" && (homeworkPattern(listing.number).test(a.title) || homeworkPattern(listing.number).test(a.file.name)));
    if (existing) {
      existing.listing = entry;
      added.push(`${existing.title} (+ ${inBook.length} textbook exercises)`);
      continue;
    }
    const chapters = [...new Set(inBook.map((e) => Number(e.split(".")[0])))];
    const unit = unitForChapters(plan.units, chapters);
    if (!unit) continue;
    const title = `Homework ${listing.number}${listing.title ? `: ${listing.title}` : ""}`;
    const assessment: PlanAssessment = {
      title,
      // Not a file of its own: a line on the course page, kept distinct per homework.
      file: { id: `${page.id}#hw${listing.number}`, name: title, mimeType: "text/html", url: page.url, folderPath: page.folderPath },
      extraFiles: [],
      category: "homework",
      topicSummary: listing.title,
      kind: "quiz",
      questions: [],
      listing: entry,
    };
    unit.assessments.push(assessment);
    added.push(`${title} -> "${unit.title}" (${inBook.length} textbook exercises)`);
  }
  return added;
}
