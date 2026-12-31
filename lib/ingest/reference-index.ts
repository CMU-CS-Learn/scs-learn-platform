// Reference books (pure: no I/O, so reference-index.test.ts runs under plain
// node). A textbook is never a lesson: it is indexed into chapters, sections
// and end-of-chapter exercises, so the importer can hand Opus just the pages a
// problem set points at ("Exercise 3.4", "Section 5.2") instead of the book.

export type BookExercise = { number: string; title: string; startPage: number; endPage: number };
export type BookSection = { number: string; title: string; startPage: number; endPage: number };
export type BookChapter = {
  number: number;
  title: string;
  startPage: number;
  endPage: number;
  sections: BookSection[];
  exercises: BookExercise[];
};
export type BookIndex = { pageCount: number; chapters: BookChapter[] };

/** A request for part of the book, with the words that asked for it. */
export type BookReference = { kind: "exercise" | "section" | "chapter"; number: string; label: string };
export type PageRange = { startPage: number; endPage: number; labels: string[] };

/** Never send more of the book than this with one problem set (Claude reads up to ~100 PDF pages a request). */
export const MAX_REFERENCE_PAGES = 40;
/** A whole chapter is sent only when it is short; otherwise its opening pages. */
const MAX_CHAPTER_PAGES = 30;

const SECTION_LINE = /^(\d{1,2})\.(\d{1,2})\s+([A-Z][^\n]{1,90})$/;
const EXERCISES_HEADING = /^(\d{1,2})\.(\d{1,2})\s+(Exercises|Problems)\s*$/i;
const RUNNING_HEADER = /^(?:\d{1,4}\s+\S.*|.*\S\s+\d{1,4})$/;

/**
 * Lines of each page minus what isn't the page's own text: lines repeated on
 * a large share of pages (a copyright stamp) and the running header (page
 * number plus chapter or section title) that opens most book pages.
 */
export function bodyLines(pages: string[][]): string[][] {
  const counts = new Map<string, number>();
  for (const lines of pages) for (const line of new Set(lines)) counts.set(line, (counts.get(line) ?? 0) + 1);
  const repeated = (line: string) => pages.length >= 10 && (counts.get(line) ?? 0) >= pages.length * 0.3;
  return pages.map((lines) => {
    const kept = lines.map((l) => l.trim()).filter((l) => l && !repeated(l));
    if (kept.length > 0 && RUNNING_HEADER.test(kept[0]!) && kept[0]!.length < 100) kept.shift();
    return kept;
  });
}

/** "18 1 Before We Start ... Some Mathematical Basics" -> chapter 1's title, from even-page running headers. */
function chapterTitlesFromHeaders(pages: string[][]): Map<number, string> {
  const votes = new Map<number, Map<string, number>>();
  for (const lines of pages) {
    for (const line of lines.slice(0, 4)) {
      const m = line.trim().match(/^\d{1,4}\s+(\d{1,2})\s+([A-Z][^\d].{2,80})$/);
      if (!m) continue;
      const n = Number(m[1]);
      const byTitle = votes.get(n) ?? new Map<string, number>();
      byTitle.set(m[2]!.trim(), (byTitle.get(m[2]!.trim()) ?? 0) + 1);
      votes.set(n, byTitle);
    }
  }
  const titles = new Map<number, string>();
  for (const [n, byTitle] of votes) {
    const best = [...byTitle.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best && best[1] >= 2) titles.set(n, best[0]);
  }
  return titles;
}

/**
 * Chapters, sections and exercises from each page's text lines (1-based page
 * numbers are the PDF's own). Works from numbered headings ("3.2 Title",
 * "3.7 Exercises", "3.4 Some exercise"), so it needs no PDF bookmarks.
 */
export function indexBookPages(pages: string[][]): BookIndex {
  const body = bodyLines(pages);
  const headerTitles = chapterTitlesFromHeaders(pages);
  const pageCount = pages.length;

  // Sections: "N.M Title" lines with M counting up within N. The first one of
  // each chapter marks (roughly) where the chapter starts.
  type Hit = { chapter: number; minor: number; title: string; page: number };
  const sections: Hit[] = [];
  const exerciseHeadings = new Map<number, number>(); // chapter -> page
  const lastMinor = new Map<number, number>();
  body.forEach((lines, i) => {
    for (const line of lines) {
      const heading = line.match(EXERCISES_HEADING);
      if (heading) {
        const chapter = Number(heading[1]);
        if (!exerciseHeadings.has(chapter)) exerciseHeadings.set(chapter, i + 1);
        lastMinor.set(chapter, Number(heading[2]));
        continue;
      }
      const m = line.match(SECTION_LINE);
      // A title ending in a number is a table-of-contents entry ("1.1 Review of Simple Series 2").
      if (!m || /\s\d{1,4}$/.test(m[3]!)) continue;
      const chapter = Number(m[1]);
      const minor = Number(m[2]);
      // Exercise numbers share this shape; inside an exercises section they're not sections.
      if (exerciseHeadings.has(chapter)) continue;
      const previous = lastMinor.get(chapter) ?? 0;
      if (minor !== previous + 1) continue;
      lastMinor.set(chapter, minor);
      sections.push({ chapter, minor, title: m[3]!.trim(), page: i + 1 });
    }
  });

  const chapterNumbers = [...new Set(sections.map((s) => s.chapter))].sort((a, b) => a - b);
  const firstPage = (n: number) => sections.find((s) => s.chapter === n)?.page ?? pageCount;
  const chapters: BookChapter[] = chapterNumbers.map((n, idx) => {
    const startPage = firstPage(n);
    const next = chapterNumbers[idx + 1];
    const endPage = next !== undefined ? Math.max(startPage, firstPage(next) - 1) : pageCount;
    const own = sections.filter((s) => s.chapter === n);
    const sectionList: BookSection[] = own.map((s, k) => ({
      number: `${n}.${s.minor}`,
      title: s.title,
      startPage: s.page,
      endPage: own[k + 1] ? Math.max(s.page, own[k + 1]!.page) : exerciseHeadings.get(n) ?? endPage,
    }));
    return {
      number: n,
      title: headerTitles.get(n) ?? own[0]?.title ?? `Chapter ${n}`,
      startPage,
      endPage,
      sections: sectionList,
      exercises: exercisesIn(body, n, exerciseHeadings.get(n), endPage),
    };
  });
  return { pageCount, chapters };
}

/** "N.1 Title", "N.2 Title"... counting up, from the exercises heading to the chapter's end. */
function exercisesIn(body: string[][], chapter: number, fromPage: number | undefined, toPage: number): BookExercise[] {
  if (fromPage === undefined) return [];
  const found: { number: string; title: string; page: number }[] = [];
  let expected = 1;
  let started = false;
  for (let page = fromPage; page <= toPage; page++) {
    for (const line of body[page - 1] ?? []) {
      if (!started) {
        if (EXERCISES_HEADING.test(line)) started = true;
        continue;
      }
      const m = line.match(/^(\d{1,2})\.(\d{1,3})\s+(\S.{0,90})$/);
      if (!m || Number(m[1]) !== chapter || Number(m[2]) !== expected) continue;
      found.push({ number: `${chapter}.${expected}`, title: m[3]!.trim(), page });
      expected++;
    }
    started = true; // a heading split across lines still opens the section from the next page on
  }
  return found.map((e, k) => ({
    number: e.number,
    title: e.title,
    startPage: e.page,
    endPage: found[k + 1] ? found[k + 1]!.page : toPage,
  }));
}

/** "3.4"-style numbers; chapter 0 isn't a chapter, so "0.5" (a probability) never counts. */
const NUMBER = /\b[1-9]\d?\.\d{1,3}\b/g;

export type HomeworkListing = { number: number; title: string; exercises: string[]; line: string };

/**
 * Homework a course site lists as textbook exercises, one per line:
 * "[HW 2: Events] 2.7, 2.9, 2.10 in PnC textbook. Due 9/4." -> HW 2, "Events",
 * [2.7, 2.9, 2.10]. A line needs a homework number and two or more exercise
 * numbers. The first listing of each number wins.
 */
export function findHomeworkListings(text: string): HomeworkListing[] {
  const byNumber = new Map<number, HomeworkListing>();
  // A page's list often arrives as one paragraph: start a new line at each "[HW n" / "Homework n:".
  const lines = text.replace(/(\[\s*(?:hw|homework|problem set|pset)\s*#?\s*\d{1,2}\b|\b(?:hw|homework|problem set|pset)\s*#?\s*\d{1,2}\s*:)/gi, "\n$1").split(/\n+/);
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim();
    const head = line.match(/^\W{0,3}(?:hw|homework|assignment|problem set|pset|ps)\s*#?\s*(\d{1,2})\b\s*[:.\-–—]?\s*([^\]\d][^\]]*?)?\s*(?:\]|(?=\b[1-9]\d?\.\d))/i);
    if (!head) continue;
    const rest = line.slice(head.index! + head[0].length);
    // Dates and times ("Due 12:50 pm on 9/4") aren't exercises; neither is anything after "Due".
    const assigned = rest.split(/\bdue\b/i)[0]!;
    const exercises = [...new Set(assigned.match(NUMBER) ?? [])];
    if (exercises.length < 2) continue;
    const number = Number(head[1]);
    if (!byNumber.has(number)) {
      byNumber.set(number, { number, title: (head[2] ?? "").replace(/[\[\]]/g, "").trim(), exercises, line });
    }
  }
  return [...byNumber.values()].sort((a, b) => a.number - b.number);
}

/**
 * What a problem set asks for from the book: "Exercise 3.4", "Problems 3.4,
 * 3.7(b) and 3.11", "Section 5.2", "Chapter 6", and bare numbers on a line
 * that names the textbook ("From the book: 3.4, 3.7").
 */
export function findBookReferences(text: string): BookReference[] {
  const refs = new Map<string, BookReference>();
  const add = (kind: BookReference["kind"], number: string, label: string) => {
    const key = `${kind}:${number}`;
    if (!refs.has(key)) refs.set(key, { kind, number, label });
  };
  for (const line of text.split(/\n+/)) {
    for (const m of line.matchAll(/\b(exercises?|problems?|ex\.|prob\.|questions?)\s*((?:\d{1,2}\.\d{1,3}(?:\s*\([a-z]\))*\s*(?:,|and|&|;)?\s*)+)/gi)) {
      for (const n of m[2]!.match(NUMBER) ?? []) add("exercise", n, `Exercise ${n}`);
    }
    for (const m of line.matchAll(/\b(?:sections?|§)\s*((?:\d{1,2}\.\d{1,2}\s*(?:,|and|&)?\s*)+)/gi)) {
      for (const n of m[1]!.match(NUMBER) ?? []) add("section", n, `Section ${n}`);
    }
    for (const m of line.matchAll(/\bchapters?\s+((?:\d{1,2}\b\s*(?:,|and|&)?\s*)+)/gi)) {
      for (const n of m[1]!.match(/\d{1,2}/g) ?? []) add("chapter", n, `Chapter ${n}`);
    }
    if (/\b(text\s?book|the book|the text|reading)\b/i.test(line)) {
      for (const n of line.match(NUMBER) ?? []) {
        if (!refs.has(`section:${n}`)) add("exercise", n, `Exercise ${n}`);
      }
    }
  }
  return [...refs.values()];
}

/** The pages to send for some references, merged, in book order, capped at MAX_REFERENCE_PAGES. */
export function pagesForReferences(index: BookIndex, refs: BookReference[]): PageRange[] {
  const ranges: PageRange[] = [];
  for (const ref of refs) {
    const range = rangeFor(index, ref);
    if (range) ranges.push({ ...range, labels: [ref.label] });
  }
  ranges.sort((a, b) => a.startPage - b.startPage);
  const merged: PageRange[] = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && r.startPage <= last.endPage + 1) {
      last.endPage = Math.max(last.endPage, r.endPage);
      last.labels.push(...r.labels);
    } else merged.push({ ...r, labels: [...r.labels] });
  }
  const capped: PageRange[] = [];
  let budget = MAX_REFERENCE_PAGES;
  for (const r of merged) {
    if (budget <= 0) break;
    const pages = Math.min(r.endPage - r.startPage + 1, budget);
    capped.push({ ...r, endPage: r.startPage + pages - 1 });
    budget -= pages;
  }
  return capped;
}

function rangeFor(index: BookIndex, ref: BookReference): { startPage: number; endPage: number } | null {
  const chapterNumber = Number(ref.number.split(".")[0]);
  const chapter = index.chapters.find((c) => c.number === chapterNumber);
  if (!chapter) return null;
  if (ref.kind === "chapter") {
    return { startPage: chapter.startPage, endPage: Math.min(chapter.endPage, chapter.startPage + MAX_CHAPTER_PAGES - 1) };
  }
  const list = ref.kind === "exercise" ? chapter.exercises : chapter.sections;
  const hit = list.find((x) => x.number === ref.number);
  return hit ? { startPage: hit.startPage, endPage: hit.endPage } : null;
}

/** One line per chapter, for prompts: "Chapter 5 (pp. 81-98): Title. Sections: 5.1 ..., 5.2 ...". */
export function chapterSummaries(index: BookIndex): string[] {
  return index.chapters.map(
    (c) =>
      `Chapter ${c.number} (pp. ${c.startPage}-${c.endPage}): ${c.title}. Sections: ${c.sections
        .slice(0, 10)
        .map((s) => `${s.number} ${s.title}`)
        .join("; ")}`
  );
}
