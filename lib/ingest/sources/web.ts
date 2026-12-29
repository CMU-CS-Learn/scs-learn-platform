import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { browserRenderingAvailable, renderPageHtml } from "@/lib/ingest/sources/browser";
import { safeFetch } from "@/lib/ingest/sources/http";
import { createLinkCollector, urlDirectory } from "@/lib/ingest/sources/links";
import { fileNameFromUrl } from "@/lib/ingest/sources/urls";
import { htmlToBlocks } from "@/lib/ingest/rich-text";
import { extractMarkdownLinks, extractPageLinks, htmlTitle } from "@/lib/ingest/text";
import { ARCHIVE_EXTENSIONS } from "@/lib/ingest/code/archive";
import type { Source } from "@/lib/ingest/types";

// Source adapter for a course website. Crawls pages under the given link
// (same site, same path prefix, a few links deep) and collects what they link
// to (see links.ts). Each page is itself a file too; classify drops pages
// that aren't lesson material (a staff list, say).
//
// The text around each link (its schedule-table row, list item) becomes the
// file's folderPath, the strongest ordering hint a course site offers.
// Pages built by JavaScript are rendered in a headless browser when
// BROWSER_WS_ENDPOINT is set (browser.ts), and reported otherwise.

function limit(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const PAGE_CONCURRENCY = 4;
/** Markdown handouts read for links to starter code and graders. */
const MAX_HANDOUTS_SCANNED = 40;

/** A link to a GitHub repository (not a single file) or to an archive. */
function isCodeLink(href: string): boolean {
  try {
    const url = new URL(href);
    if (ARCHIVE_EXTENSIONS.test(url.pathname)) return true;
    return /^(www\.)?github\.com$/.test(url.hostname) && !/^\/[^/]+\/[^/]+\/blob\//.test(url.pathname);
  } catch {
    return false;
  }
}
const MAX_PAGE_BYTES = 5 * 1024 * 1024;
const PAGE_EXTENSIONS = /\.(html?|php|aspx?|jsp)$/i;

/** Too little text for a real page, but scripts that would build one: a client-rendered page. */
function looksClientRendered(html: string): boolean {
  const text = htmlToBlocks(html).reduce((n, b) => n + b.text.length, 0);
  const scripts = (html.match(/<script\b/gi) ?? []).length;
  return text < 200 && scripts > 0;
}

/** A same-kind web page (no extension, or .html/.php…), not a file. */
function isPageLink(href: string): boolean {
  const lastSegment = new URL(href).pathname.split("/").pop() ?? "";
  return !lastSegment.includes(".") || PAGE_EXTENSIONS.test(lastSegment);
}

export function openWebSource(startUrl: string): Source {
  const maxPages = limit("INGEST_MAX_WEB_PAGES", 60);
  const maxDepth = limit("INGEST_MAX_WEB_DEPTH", 2);
  const maxFiles = limit("INGEST_MAX_WEB_FILES", 400);

  const start = new URL(startUrl.trim());
  start.hash = "";
  // Stay under the start page's directory: https://site/~15451/ but not https://site/.
  const scope = urlDirectory(start);
  const collector = createLinkCollector({ maxFiles });

  return {
    kind: "web",
    rootRef: `web:${start.href}`,
    description: "the course website",

    async list() {
      const warnings: string[] = [];
      const visited = new Set<string>([start.href]);
      let frontier = [start.href];
      let pagesFetched = 0;
      let unrenderedPages = 0;
      let renderedPages = 0;
      let siteTitle = start.hostname;

      for (let depth = 0; frontier.length > 0 && depth <= maxDepth; depth++) {
        const budget = maxPages - pagesFetched;
        if (frontier.length > budget) {
          warnings.push(`The site has more pages than the ${maxPages} that were read. Link a more specific page to import the rest.`);
          frontier = frontier.slice(0, Math.max(0, budget));
        }
        pagesFetched += frontier.length;
        const next: string[] = [];

        await mapWithConcurrencyLimit(frontier, PAGE_CONCURRENCY, async (href) => {
          let page;
          try {
            page = await safeFetch(href, { maxBytes: MAX_PAGE_BYTES });
          } catch (error) {
            if (href === start.href) throw error;
            console.warn(`web: skipping ${href}:`, error instanceof Error ? error.message : error);
            return;
          }
          if (!page) {
            if (href === start.href) throw new Error(`Couldn't load ${href}. Check that the page is public.`);
            return;
          }

          const id = `web:${href}`;
          // A link with no extension can still be a document.
          if (page.contentType === "application/pdf") {
            const body = page.body;
            collector.addFile(
              { id, name: `${fileNameFromUrl(new URL(href))}.pdf`, mimeType: "application/pdf", url: href, folderPath: [], dedupeScope: href },
              async (format) => (format === "pdf" || format === "original" ? body : null)
            );
            return;
          }
          if (page.contentType !== "text/html" && page.contentType !== "application/xhtml+xml") return;

          let html = page.body.toString("utf-8");
          if (looksClientRendered(html)) {
            const rendered = browserRenderingAvailable() ? await renderPageHtml(href) : null;
            if (rendered) {
              html = rendered;
              renderedPages += 1;
            } else {
              unrenderedPages += 1;
            }
          }

          const title = htmlTitle(html) ?? fileNameFromUrl(new URL(href));
          if (href === start.href) siteTitle = title;
          const pageBytes = Buffer.from(html, "utf-8");
          collector.addFile(
            { id, name: title, mimeType: "text/html", url: href, folderPath: [], dedupeScope: id },
            async (format) => (format === "original" ? pageBytes : null)
          );

          // Content links can be files or pages; menu links are only followed as pages
          // (a front page may link its schedule and assignments only from the navbar).
          const contentLinks = extractPageLinks(html, page.url.href);
          const seen = new Set(contentLinks.map((l) => l.href));
          const menuLinks = extractPageLinks(html, page.url.href, { includeNavigation: true }).filter((l) => !seen.has(l.href));
          for (const link of [...contentLinks, ...menuLinks]) {
            if (seen.has(link.href) ? collector.add(link, [title], id) !== "page" : !isPageLink(link.href)) continue;
            const url = new URL(link.href);
            const lastSegment = url.pathname.split("/").pop() ?? "";
            const looksLikePage = !lastSegment.includes(".") || PAGE_EXTENSIONS.test(lastSegment);
            if (looksLikePage && url.href.startsWith(scope) && depth < maxDepth && !visited.has(url.href)) {
              visited.add(url.href);
              next.push(url.href);
            }
          }
        });

        frontier = next;
      }

      // Handouts the site links on GitHub (labs/lab1.md) link their starter repos: follow those code links.
      const handouts = collector.files().filter((f) => f.mimeType === "text/markdown").slice(0, MAX_HANDOUTS_SCANNED);
      await mapWithConcurrencyLimit(handouts, PAGE_CONCURRENCY, async (file) => {
        const body = await collector.fetch(file, "original").catch(() => null);
        if (!body || body.length > MAX_PAGE_BYTES) return;
        for (const link of extractMarkdownLinks(body.toString("utf-8"))) {
          if (isCodeLink(link.href)) collector.add(link, [...file.folderPath, file.name], file.id);
        }
      });

      await collector.finish();
      if (renderedPages > 0) console.log(`web: rendered ${renderedPages} JavaScript-built page(s) in the browser`);
      if (unrenderedPages > 0) {
        warnings.push(
          `${unrenderedPages} page(s) are built by JavaScript and came back nearly empty. Set BROWSER_WS_ENDPOINT on the server to render them, or link the site's GitHub repository instead.`
        );
      }
      const files = collector.files();
      console.log(`web: ${start.href}: ${pagesFetched} page(s) read, ${files.length} file(s) found`);
      const code = collector.code();
      if (code.length > 0) console.log(`web: ${code.length} code bundle(s) linked`);
      return { title: siteTitle, summary: null, files, groupNames: [], warnings: [...warnings, ...collector.warnings()], code };
    },

    fetch: (file, format) => collector.fetch(file, format),
  };
}
