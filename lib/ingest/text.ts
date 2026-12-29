// Text formats -> simple blocks (no AI, no I/O). HTML pages, Markdown and
// Jupyter notebooks all become the same small block list, which renders to
// HTML built only from escaped text, so nothing from a source page's markup
// (scripts, styles, event handlers) ever reaches a student's browser.

/**
 * One block of a text document. `text` is plain (for the AI steps); `html`,
 * when present, is the block's inline content as safe HTML built by
 * rich-text.ts - never raw source markup.
 */
export type TextBlock = {
  type: "h" | "p" | "li" | "pre" | "quote" | "table" | "hr";
  text: string;
  html?: string;
  /** h: 2-4. */
  level?: number;
  /** li: numbered list, and nesting depth from 0. */
  ordered?: boolean;
  depth?: number;
  /** pre: language, for highlighting. */
  lang?: string;
  /** table: cells as safe HTML, header row first. */
  rows?: string[][];
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  middot: "·",
  times: "×",
  copy: "©",
};

export function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const code = entity[1]?.toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Visible text of an HTML fragment, whitespace collapsed. */
export function htmlFragmentText(html: string): string {
  return decodeHtmlEntities(html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** Drops markup that is never page content. */
/** Comments and non-visible elements removed; menus kept. */
function stripScripts(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ");
}

export function stripNonContent(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|nav|header|footer)\b[\s\S]*?<\/\1>/gi, " ");
}

export function htmlTitle(html: string): string | null {
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const text = title ? htmlFragmentText(title) : "";
  return text || null;
}

export type PageLink = {
  href: string;
  /** The link's own text. */
  text: string;
  /** Text of the table row / list item / paragraph around it, e.g. "Lecture 3 | Sorting | slides video". */
  context: string;
};

const CONTAINER_TAGS = ["tr", "li", "p", "dd", "h2", "h3", "h4"];

/** Text of the nearest enclosing row/item/paragraph, or "" if the link sits on its own. */
function enclosingText(html: string, lower: string, index: number): string {
  let best: { start: number; end: number } | null = null;
  for (const tag of CONTAINER_TAGS) {
    // "<p" must not match "<pre", nor "<li" match "<link".
    let start = lower.lastIndexOf(`<${tag}`, index);
    while (start >= 0 && !/[\s>]/.test(lower[start + tag.length + 1] ?? "")) {
      start = start > 0 ? lower.lastIndexOf(`<${tag}`, start - 1) : -1;
    }
    if (start < 0) continue;
    const close = lower.indexOf(`</${tag}>`, start);
    if (close < index) continue; // that element closed before the link
    if (!best || start > best.start) best = { start, end: close };
  }
  if (!best) return "";
  const text = htmlFragmentText(html.slice(best.start, best.end));
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

/** Every <a href> and embedded <iframe src> on a page, resolved against the page URL. */
/**
 * Links on a page. By default only links in its content; with includeNavigation,
 * also its menus (<nav>, <header>, <footer>), which a crawler needs to find a
 * site's pages when the front page links them only from the navbar.
 */
export function extractPageLinks(html: string, pageUrl: string, options: { includeNavigation?: boolean } = {}): PageLink[] {
  const content = options.includeNavigation ? stripScripts(html) : stripNonContent(html);
  const lower = content.toLowerCase();
  const base = html.match(/<base\b[^>]*href\s*=\s*["']([^"']+)["']/i)?.[1];
  let baseUrl: URL;
  try {
    baseUrl = new URL(base ?? pageUrl, pageUrl);
  } catch {
    baseUrl = new URL(pageUrl);
  }

  const links: PageLink[] = [];
  const add = (rawHref: string, text: string, index: number) => {
    try {
      const url = new URL(decodeHtmlEntities(rawHref.trim()), baseUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      url.hash = "";
      links.push({ href: url.href, text, context: enclosingText(content, lower, index) || text });
    } catch {
      // a malformed href is skipped
    }
  };

  for (const match of content.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    add(match[1]!, htmlFragmentText(match[2]!), match.index!);
  }
  for (const match of content.matchAll(/<iframe\b[^>]*?src\s*=\s*["']([^"']+)["']/gi)) {
    add(match[1]!, "Embedded video", match.index!);
  }
  return links;
}

/** Plain text: one paragraph per blank-line-separated chunk. */
export function plainTextToBlocks(text: string): TextBlock[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((chunk) => chunk.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((t) => ({ type: "p" as const, text: t }));
}

/** Blocks -> lesson notes HTML. Plain text is escaped; `html` is already safe (see TextBlock). */
export function blocksToHtml(blocks: TextBlock[]): string {
  const html: string[] = [];
  const lists: { tag: "ul" | "ol"; depth: number; itemOpen: boolean }[] = [];
  const closeItem = () => {
    html[html.length - 1] += "</li>";
  };
  const closeList = () => {
    const list = lists.pop()!;
    if (list.itemOpen) closeItem();
    html.push(`</${list.tag}>`);
  };
  const inner = (block: TextBlock) => block.html ?? escapeHtml(block.text);

  for (const block of blocks) {
    if (block.type === "li") {
      const depth = block.depth ?? 0;
      const tag = block.ordered ? "ol" : "ul";
      while (lists.length > 0 && lists[lists.length - 1]!.depth > depth) closeList();
      const top = lists[lists.length - 1];
      if (top && top.depth === depth && top.tag !== tag) closeList();
      const current = lists[lists.length - 1];
      if (!current || current.depth < depth) {
        html.push(`<${tag}>`);
        lists.push({ tag, depth, itemOpen: false });
      } else if (current.itemOpen) closeItem();
      html.push(`<li>${inner(block)}`);
      lists[lists.length - 1]!.itemOpen = true;
      continue;
    }
    // Code inside a list item stays in the item.
    if (block.type === "pre" && lists.length > 0 && lists[lists.length - 1]!.itemOpen) {
      html.push(`<pre><code>${escapeHtml(block.text)}</code></pre>`);
      continue;
    }
    while (lists.length > 0) closeList();
    switch (block.type) {
      case "h": {
        const level = Math.min(4, Math.max(2, block.level ?? 3));
        html.push(`<h${level}>${inner(block)}</h${level}>`);
        break;
      }
      case "pre":
        html.push(`<pre><code${block.lang ? ` class="language-${escapeHtml(block.lang)}"` : ""}>${escapeHtml(block.text)}</code></pre>`);
        break;
      case "quote":
        html.push(`<blockquote><p>${inner(block)}</p></blockquote>`);
        break;
      case "hr":
        html.push("<hr>");
        break;
      case "table": {
        const [head, ...body] = block.rows ?? [];
        if (!head) break;
        html.push(
          `<table>\n<thead><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr></thead>\n<tbody>\n${body
            .map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join("")}</tr>`)
            .join("\n")}\n</tbody>\n</table>`
        );
        break;
      }
      default:
        html.push(`<p>${inner(block)}</p>`);
    }
  }
  while (lists.length > 0) closeList();
  return html.join("\n");
}

/**
 * Absolute links in Markdown: [text](url), <url>, bare URLs, and HTML anchors
 * embedded in the Markdown. Context is the link's line as plain text, e.g. a
 * README table row "| 3 | Backprop | [video](https://youtu.be/...) |".
 * Relative links point inside the repository, which is listed anyway.
 */
export function extractMarkdownLinks(markdown: string): PageLink[] {
  const links: PageLink[] = [];
  const seen = new Set<string>();
  let heading = "";
  for (const line of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const lineText = htmlFragmentText(
      line
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/[|*_`#>]+/g, " ")
    );
    const headingMatch = line.match(/^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/);
    if (headingMatch) heading = htmlFragmentText(headingMatch[1]!.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1"));
    // A link under a heading ("## Lecture 2: Backprop" then "- [video](...)") is about that heading.
    const context = heading && !headingMatch ? `${heading}: ${lineText}` : lineText;
    const found: { href: string; text: string }[] = [];
    for (const m of line.matchAll(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/g)) found.push({ href: m[2]!, text: htmlFragmentText(m[1]!) });
    for (const m of line.matchAll(/<(https?:\/\/[^>\s]+)>/g)) found.push({ href: m[1]!, text: "" });
    for (const m of line.matchAll(/<a\b[^>]*?href\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) found.push({ href: m[1]!, text: htmlFragmentText(m[2]!) });
    // Bare URLs not already inside one of the forms above.
    const withoutLinks = line.replace(/\]\([^)]*\)|<[^>]*>|href\s*=\s*["'][^"']*["']/g, " ");
    for (const m of withoutLinks.matchAll(/https?:\/\/[^\s<>()"']+/g)) found.push({ href: m[0].replace(/[.,;:!?]+$/, ""), text: "" });

    for (const { href, text } of found) {
      let url: URL;
      try {
        url = new URL(decodeHtmlEntities(href));
      } catch {
        continue;
      }
      url.hash = "";
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      links.push({ href: url.href, text: text || lineText, context: context.length > 200 ? `${context.slice(0, 200)}…` : context });
    }
  }
  return links;
}
