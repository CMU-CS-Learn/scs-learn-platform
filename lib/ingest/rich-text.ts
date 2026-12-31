import { decodeHtmlEntities, escapeHtml, htmlFragmentText, stripNonContent, type TextBlock } from "./text.ts";

// Markdown (CommonMark/GitHub flavored, the parts course handouts use) and
// HTML pages -> lesson blocks. Every block keeps plain text for the AI steps and carries
// `html` for students. That HTML is built here from escaped text plus a short
// allowlist of tags, and link/image URLs are limited to http(s)/mailto, so
// nothing from the source reaches the page as markup.

type InlineOptions = {
  /** The file's own URL, for resolving relative links and images. */
  base?: string;
  /** Inside link text: no nested links. */
  noLinks?: boolean;
  /** The source is an HTML fragment, not Markdown: only tags are interpreted. */
  html?: boolean;
};

const ALLOWED_INLINE_TAGS = new Set(["b", "strong", "i", "em", "code", "sub", "sup", "kbd", "u", "s", "del", "mark"]);

/** An absolute http(s)/mailto URL, or null for anything else (javascript:, data:, unresolvable). */
export function safeUrl(href: string, base?: string): string | null {
  let url: URL;
  try {
    url = base ? new URL(href.trim(), base) : new URL(href.trim());
  } catch {
    return null;
  }
  return url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:" ? url.href : null;
}

/** Images in a repository: the blob page is HTML, /raw/ serves the image itself. */
function imageUrl(href: string, base?: string): string | null {
  const url = safeUrl(href, base);
  if (!url) return null;
  return url.replace(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\//, "https://github.com/$1/raw/");
}

/** Plain text of HTML built here: only inline tags, so they're removed without adding spaces. */
function inlineText(html: string): string {
  return decodeHtmlEntities(html.replace(/<br>/g, " ").replace(/<img\b[^>]*>/g, " ").replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

function linkHtml(href: string, innerHtml: string): string {
  return `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${innerHtml}</a>`;
}

function imageHtml(src: string, alt: string): string {
  return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy">`;
}

/** Markdown inline markup -> safe HTML. */
export function renderInline(source: string, options: InlineOptions = {}): string {
  const stash: string[] = [];
  const put = (html: string) => `\u0000${stash.push(html) - 1}\u0000`;
  let s = source;

  // Order matters: code spans first (nothing inside them is markup), then
  // escapes, then links/images, then raw HTML, then emphasis on what is left.
  const markdown = !options.html;
  if (markdown) {
    s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _ticks, code: string) => put(`<code>${escapeHtml(code.trim())}</code>`));
    s = s.replace(/ {2,}\n|\\\n/g, () => put("<br>"));
    s = s.replace(/\\([\\`*_{}[\]()#+\-.!|~<>])/g, (_, ch: string) => put(escapeHtml(ch)));
  } else {
    // In HTML, code keeps its text verbatim.
    s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, code: string) => put(`<code>${escapeHtml(htmlFragmentText(code))}</code>`));
  }

  if (markdown) s = s.replace(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g, (_, alt: string, href: string) => {
    const src = imageUrl(href, options.base);
    return src ? put(imageHtml(src, alt)) : alt;
  });
  if (markdown && !options.noLinks) {
    s = s.replace(/\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g, (_, text: string, href: string) => {
      const inner = renderInline(text, { ...options, noLinks: true });
      const url = href.startsWith("#") ? null : safeUrl(href, options.base);
      return put(url ? linkHtml(url, inner) : inner);
    });
    s = s.replace(/<(https?:\/\/[^>\s]+)>/g, (_, href: string) => {
      const url = safeUrl(href);
      return url ? put(linkHtml(url, escapeHtml(href))) : href;
    });
  }

  // Raw HTML in Markdown: anchors, images and simple formatting survive; any other tag is dropped.
  s = s.replace(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, text: string) => {
    const url = options.noLinks ? null : safeUrl(decodeHtmlEntities(href), options.base);
    const inner = escapeHtml(htmlFragmentText(text));
    return put(url ? linkHtml(url, inner) : inner);
  });
  s = s.replace(/<img\b[^>]*?src\s*=\s*["']([^"']+)["'][^>]*>/gi, (tag, href: string) => {
    const src = imageUrl(decodeHtmlEntities(href), options.base);
    const alt = tag.match(/\balt\s*=\s*["']([^"']*)["']/i)?.[1] ?? "";
    return src ? put(imageHtml(src, decodeHtmlEntities(alt))) : "";
  });
  s = s.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g, (_, close: string, name: string) => {
    const tag = name.toLowerCase();
    if (tag === "br") return put("<br>");
    return ALLOWED_INLINE_TAGS.has(tag) ? put(`<${close}${tag}>`) : "";
  });

  if (markdown && !options.noLinks) {
    s = s.replace(/\bhttps?:\/\/[^\s<>()\u0000]+[^\s<>().,;:!?'"\u0000]/g, (href) => {
      const url = safeUrl(href);
      return url ? put(linkHtml(url, escapeHtml(href))) : href;
    });
  }

  s = escapeHtml(decodeHtmlEntities(s));
  if (!markdown) s = s.replace(/\s+/g, " ");
  else s = s
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^\w])__(?=\S)([\s\S]*?\S)__(?!\w)/g, "$1<strong>$2</strong>")
    .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, "<em>$1</em>")
    .replace(/\*(?=[^\s*])([^\s*])\*/g, "<em>$1</em>")
    .replace(/(^|[^\w])_(?=[^\s_])([^_]*?[^\s_])_(?!\w)/g, "$1<em>$2</em>")
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, "<del>$1</del>")
    .replace(/\s*\n\s*/g, " ");

  // A stashed piece can hold another placeholder (a link whose text had code).
  for (let pass = 0; pass < 3 && s.includes("\u0000"); pass++) {
    s = s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => stash[Number(i)] ?? "");
  }
  return s.trim();
}

function inlineBlock(type: "p" | "quote" | "h", source: string, options: InlineOptions, extra: Partial<TextBlock> = {}): TextBlock | null {
  const html = renderInline(source, options);
  const text = inlineText(html);
  if (!text && !/<img\b/.test(html)) return null;
  return { type, text, html, ...extra };
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/;
const ATX_HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const BLOCK_HTML = /^\s{0,3}<\/?(div|details|summary|p|table|thead|tbody|tr|td|th|center|section|figure|picture|source|hr|h[1-6])\b/i;

function tableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === "`") inCode = !inCode;
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i++;
    } else if (ch === "|" && !inCode) {
      cells.push(current.trim());
      current = "";
    } else current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function indentWidth(spaces: string): number {
  return spaces.replace(/\t/g, "    ").length;
}

/** Markdown -> blocks with safe HTML. `base` is the file's URL, for relative links and images. */
export function markdownToBlocks(markdown: string, base?: string): TextBlock[] {
  const options: InlineOptions = { base };
  const blocks: TextBlock[] = [];
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let paragraph: string[] = [];
  /** Indents of the open list levels, outermost first. */
  let listIndents: number[] = [];
  /** The list item being written, which indented and lazy lines continue. */
  let openItem: { source: string; block: TextBlock } | null = null;
  let blankSinceItem = false;

  const finishItem = () => {
    if (!openItem) return;
    const html = renderInline(openItem.source, options);
    openItem.block.html = html;
    openItem.block.text = inlineText(html);
    openItem = null;
  };
  const flush = () => {
    if (paragraph.length > 0) {
      const block = inlineBlock("p", paragraph.join("\n"), options);
      if (block) blocks.push(block);
    }
    paragraph = [];
  };
  const endList = () => {
    finishItem();
    listIndents = [];
  };

  // Front matter (Jekyll/Hugo) is site configuration, not content.
  let start = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
    if (end > 0) start = end + 1;
  }

  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!;

    const fence = line.match(FENCE);
    if (fence) {
      flush();
      const marker = fence[1]!;
      const code: string[] = [];
      while (++i < lines.length && !lines[i]!.trim().startsWith(marker)) code.push(lines[i]!);
      const text = code.join("\n").replace(/^\n+|\s+$/g, "");
      // Code inside a list item stays part of the list.
      if (!(openItem && /^\s+/.test(line))) endList();
      if (text) blocks.push({ type: "pre", text, ...(fence[2] ? { lang: fence[2] } : {}) });
      continue;
    }

    if (!line.trim()) {
      flush();
      if (openItem) blankSinceItem = true;
      continue;
    }

    const item = line.match(LIST_ITEM);
    const isHr = HR.test(line);
    if (item && !isHr) {
      flush();
      finishItem();
      const indent = indentWidth(item[1]!);
      while (listIndents.length > 0 && indent < listIndents[listIndents.length - 1]!) listIndents.pop();
      if (listIndents.length === 0 || indent > listIndents[listIndents.length - 1]! + 1) listIndents.push(indent);
      const block: TextBlock = { type: "li", text: "", ordered: /\d/.test(item[2]!), depth: listIndents.length - 1 };
      blocks.push(block);
      openItem = { source: item[3]!.replace(/^\[([ xX])\]\s+/, (_, c: string) => (c === " " ? "☐ " : "☑ ")), block };
      blankSinceItem = false;
      continue;
    }

    // Continuation of a list item: an indented line, or a lazy line straight after it.
    const indented = /^\s{2,}/.test(line);
    if (openItem && (indented || !blankSinceItem) && !ATX_HEADING.test(line) && !line.trim().startsWith(">") && !isHr) {
      // After a blank line it's a new paragraph within the same item.
      openItem.source += (blankSinceItem ? "  \n  \n" : "\n") + line.trim();
      blankSinceItem = false;
      continue;
    }
    endList();

    const heading = line.match(ATX_HEADING);
    if (heading) {
      flush();
      const block = inlineBlock("h", heading[2]!, options, { level: Math.min(4, heading[1]!.length + 1) });
      if (block) blocks.push(block);
      continue;
    }
    // Setext heading: a paragraph line underlined with === or ---.
    if (paragraph.length > 0 && /^\s{0,3}(=+|-+)\s*$/.test(line)) {
      const source = paragraph.join("\n");
      paragraph = [];
      const block = inlineBlock("h", source, options, { level: line.trim().startsWith("=") ? 2 : 3 });
      if (block) blocks.push(block);
      continue;
    }
    if (isHr) {
      flush();
      blocks.push({ type: "hr", text: "" });
      continue;
    }
    if (line.trim().startsWith(">")) {
      flush();
      const quoted: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoted.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i++;
      }
      i--;
      // GitHub alerts: > [!NOTE] / > [!WARNING] ...
      const alert = quoted[0]?.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i);
      const body = (alert ? quoted.slice(1) : quoted).join("\n");
      const block = inlineBlock("quote", alert ? `**${alert[1]![0]}${alert[1]!.slice(1).toLowerCase()}:** ${body}` : body, options);
      if (block) blocks.push(block);
      continue;
    }
    if (line.includes("|") && i + 1 < lines.length && TABLE_DELIMITER.test(lines[i + 1]!) && lines[i + 1]!.includes("-")) {
      flush();
      const rows = [tableCells(line).map((c) => renderInline(c, options))];
      i += 2;
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes("|")) {
        rows.push(tableCells(lines[i]!).map((c) => renderInline(c, options)));
        i++;
      }
      i--;
      blocks.push({ type: "table", text: rows.map((r) => r.map(inlineText).join(" | ")).join("\n"), rows });
      continue;
    }
    if (BLOCK_HTML.test(line)) {
      // Layout HTML (<div align="center">, <details>): keep the text and inline bits, drop the layout.
      flush();
      const block = inlineBlock("p", line, options);
      if (block) blocks.push(block);
      continue;
    }
    paragraph.push(line);
  }
  flush();
  finishItem();
  return blocks;
}

const MAX_NOTEBOOK_CODE_LINES = 40;

/** A Jupyter notebook's markdown cells as formatted text and code cells as (trimmed) code. */
export function notebookToBlocks(json: string, base?: string): TextBlock[] {
  let notebook: { cells?: { cell_type?: string; source?: string | string[] }[]; metadata?: { language_info?: { name?: string } } };
  try {
    notebook = JSON.parse(json);
  } catch {
    return [];
  }
  const lang = notebook.metadata?.language_info?.name;
  const blocks: TextBlock[] = [];
  for (const cell of notebook.cells ?? []) {
    const source = Array.isArray(cell.source) ? cell.source.join("") : (cell.source ?? "");
    if (!source.trim()) continue;
    if (cell.cell_type === "markdown") blocks.push(...markdownToBlocks(source, base));
    else if (cell.cell_type === "code") {
      const lines = source.split("\n");
      const shown = lines.slice(0, MAX_NOTEBOOK_CODE_LINES).join("\n");
      blocks.push({ type: "pre", text: lines.length > MAX_NOTEBOOK_CODE_LINES ? `${shown}\n# …` : shown, ...(lang ? { lang } : {}) });
    }
  }
  return blocks;
}

/**
 * Closes <li> and <p> where a browser would: HTML lets "<li>one <li>two" and
 * "<p>one <p>two" skip their end tags, and older course pages do. Without
 * this, an unclosed item runs on to some later </li> and the rest is lost.
 */
export function closeImplicitTags(html: string): string {
  return html
    .replace(/<li\b/gi, "</li><li")
    .replace(/<\/(ul|ol)>/gi, "</li></$1>")
    .replace(/<p\b/gi, "</p><p")
    .replace(/<(h[1-6]|ul|ol|div|table|pre|blockquote)\b/gi, "</p><$1");
}

/** Headings, paragraphs, list items and code of an HTML page, in order, keeping links and emphasis. */
export function htmlToBlocks(html: string, base?: string): TextBlock[] {
  const body = closeImplicitTags(stripNonContent(html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html));
  const blocks: TextBlock[] = [];
  const pattern = /<(h[1-6]|p|li|pre|td|th|dt|dd|blockquote|figcaption)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  for (const match of body.matchAll(pattern)) {
    const tag = match[1]!.toLowerCase();
    if (tag === "pre") {
      const text = decodeHtmlEntities(match[2]!.replace(/<[^>]+>/g, "")).replace(/^\n+|\s+$/g, "");
      if (text) blocks.push({ type: "pre", text });
      continue;
    }
    const type = tag[0] === "h" ? "h" : tag === "li" ? "li" : tag === "blockquote" ? "quote" : "p";
    // A <p> or <li> wrapping nested blocks shows up again via its children: keep its text only.
    const nested = /<(p|li|ul|ol|pre|table|h[1-6])\b/i.test(match[2]!);
    const fragment = nested ? match[2]!.replace(/<[^>]+>/g, " ") : match[2]!;
    const inner = renderInline(fragment, { base, html: true });
    const text = inlineText(inner);
    if (!text) continue;
    blocks.push({ type, text, html: inner, ...(type === "h" ? { level: Math.min(4, Math.max(2, Number(tag[1]) + 1)) } : {}) });
  }
  if (blocks.length > 0) return blocks;

  // A page with no block tags: fall back to its text, split on line breaks.
  return decodeHtmlEntities(body.replace(/<(br|\/div|\/section)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " "))
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((text) => ({ type: "p" as const, text }));
}
