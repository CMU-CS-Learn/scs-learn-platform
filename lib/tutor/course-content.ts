// Turning a platform course's own content (slide PDFs, notes, lesson titles)
// into tutor chunks. Pure and alias-free so it can be unit-tested with node's
// test runner and imported by the ingestion script.

export type PageText = { page: number; text: string };

export const MAX_WORD_CHARS = 30;

/**
 * Whitespace-separated words, with long unbroken strings (DNA sequences, URLs)
 * cut into MAX_WORD_CHARS pieces. Ingestion and the source highlighter must
 * split text the same way, so both use this.
 */
export function splitWords(text: string): string[] {
  const out: string[] = [];
  for (const w of text.split(/\s+/)) for (let i = 0; i < w.length; i += MAX_WORD_CHARS) out.push(w.slice(i, i + MAX_WORD_CHARS));
  return out;
}

export type PageChunk = { chunkIndex: number; text: string; pageStart: number; pageEnd: number };

/**
 * Splits page texts into chunks of about `wordsPerChunk` words with the given
 * fractional overlap, remembering which pages each chunk spans (for citations).
 */
export function chunkPages(
  pages: PageText[],
  opts: { wordsPerChunk: number; overlap: number },
): PageChunk[] {
  const words: { w: string; page: number }[] = [];
  // Slides can hold long unbroken strings (DNA sequences, URLs). Cut them into
  // pieces that count as words, so a 250-word chunk stays a sane size.
  for (const p of pages) for (const w of splitWords(p.text)) words.push({ w, page: p.page });
  if (words.length === 0) return [];

  const size = Math.max(1, opts.wordsPerChunk);
  const step = Math.max(1, Math.round(size * (1 - opts.overlap)));
  const chunks: PageChunk[] = [];
  for (let start = 0; start < words.length; start += step) {
    let end = Math.min(words.length, start + size);
    // Fold a short tail into this chunk instead of emitting a tiny last chunk.
    if (words.length - end < step / 2) end = words.length;
    const slice = words.slice(start, end);
    chunks.push({
      chunkIndex: chunks.length,
      text: slice.map((x) => x.w).join(" "),
      pageStart: slice[0].page,
      pageEnd: slice[slice.length - 1].page,
    });
    if (end === words.length) break;
  }
  return chunks;
}

/** HTML to readable plain text: drops tags, scripts and styles, decodes common entities. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/**
 * Answer keys and solutions are never embedded (tutor policy). Exercise
 * walkthrough decks count too: 02-180's "Theory 2 Exercises 7 8" works the
 * graded Theory Assignment 2 exercises step by step.
 */
export function isAnswerFile(name: string): boolean {
  return /answer|solution|\bkey\b|\bexercises?\b|walkthrough/i.test(name);
}

/** "Hidden Messages.pdf" -> "Hidden Messages" */
export function displayFileName(name: string): string {
  return name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim();
}

export function pageLabel(start: number, end: number): string {
  return start === end ? `page ${start}` : `pages ${start}–${end}`;
}

/**
 * Slide decks exported with animation builds repeat a slide's text on several
 * pages, each adding a little. Keeps a page only if its text is not wholly
 * contained in the next page's text, so each build sequence is embedded once
 * (cited at its last, most complete page).
 */
export function dropBuildPages(pages: PageText[]): PageText[] {
  // Page numbers and copyright footers differ on every page; ignore digits.
  const norm = (s: string) => s.replace(/©/g, " ").replace(/\d+/g, " ").replace(/\s+/g, " ").trim();
  return pages.filter((p, i) => {
    const cur = norm(p.text);
    if (!cur) return false;
    const next = pages[i + 1] ? norm(pages[i + 1].text) : "";
    return !(next && next.includes(cur));
  });
}
