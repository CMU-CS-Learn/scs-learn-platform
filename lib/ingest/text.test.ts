import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blocksToHtml,
  decodeHtmlEntities,
  extractMarkdownLinks,
  extractPageLinks,
  htmlTitle,
} from "./text.ts";

const schedulePage = `<!doctype html><html><head><title>15-451 &amp; Schedule</title>
<script>alert("x")</script></head><body>
<nav><a href="/login">Log in</a></nav>
<h1>Schedule</h1>
<p>Lectures are <b>Tuesday</b> and Thursday.</p>
<table>
  <tr><td>Lecture 3</td><td>Sorting</td><td><a href="slides/lec03.pdf">slides</a> <a href="https://youtu.be/dQw4w9WgXcQ">video</a></td></tr>
  <tr><td>Lecture 4</td><td>Hashing</td><td><a href="notes.html#top">notes</a></td></tr>
</table>
<pre><code>x &lt; y</code></pre>
</body></html>`;

describe("extractPageLinks", () => {
  it("resolves links against the page and records their table row", () => {
    const links = extractPageLinks(schedulePage, "https://www.cs.cmu.edu/~15451/index.html");
    const slides = links.find((l) => l.text === "slides");
    assert.equal(slides?.href, "https://www.cs.cmu.edu/~15451/slides/lec03.pdf");
    assert.equal(slides?.context, "Lecture 3 Sorting slides video");
    assert.equal(links.find((l) => l.text === "notes")?.href, "https://www.cs.cmu.edu/~15451/notes.html");
    assert.ok(!links.some((l) => l.href.endsWith("/login")), "navigation links are skipped");
  });

  it("does not mistake <pre> for <p> when finding a link's context", () => {
    const [link] = extractPageLinks('<p>Intro</p><pre>code</pre><a href="a.pdf">A</a>', "https://x.edu/");
    assert.equal(link?.context, "A");
  });
});

describe("htmlTitle and entities", () => {
  it("decodes named and numeric entities", () => {
    assert.equal(htmlTitle(schedulePage), "15-451 & Schedule");
    assert.equal(decodeHtmlEntities("&#8212;&#x2014;&nbsp;&bogus;"), "—— &bogus;".replace(" ", " "));
  });
});

describe("blocksToHtml", () => {
  it("escapes all text and groups list items", () => {
    assert.equal(
      blocksToHtml([
        { type: "h", text: "<script>" },
        { type: "li", text: "a & b" },
        { type: "li", text: "c" },
        { type: "p", text: '"q"' },
      ]),
      "<h3>&lt;script&gt;</h3>\n<ul>\n<li>a &amp; b</li>\n<li>c</li>\n</ul>\n<p>&quot;q&quot;</p>"
    );
  });
});

describe("extractMarkdownLinks", () => {
  it("finds markdown, angle, html and bare links with their line as context", () => {
    const md = [
      "| 3 | Backprop | [video](https://youtu.be/VMj-3S1tku0) [slides](https://docs.google.com/presentation/d/S1/edit) |",
      "See <https://example.edu/notes.pdf> and https://example.edu/hw1.pdf.",
      '<a href="https://example.edu/a.pdf">A</a> [local](lectures/x.md)',
      "[dup](https://example.edu/a.pdf#page=2)",
    ].join("\n");
    const links = extractMarkdownLinks(md);
    assert.deepEqual(links.map((l) => l.href), [
      "https://youtu.be/VMj-3S1tku0",
      "https://docs.google.com/presentation/d/S1/edit",
      "https://example.edu/notes.pdf",
      "https://example.edu/hw1.pdf",
      "https://example.edu/a.pdf",
    ]);
    assert.equal(links[0]!.text, "video");
    assert.equal(links[0]!.context, "3 Backprop video slides");
  });

  it("names a link after the heading it sits under", () => {
    const [link] = extractMarkdownLinks("## 2. Intro to makemore\n\n- [YouTube video lecture](https://youtu.be/PaCmpygFfXo)");
    assert.equal(link?.context, "2. Intro to makemore: YouTube video lecture");
  });
});

it("extractPageLinks keeps menus out unless asked, so a crawler can follow navbar-only pages", () => {
  const html = `<nav><a href="assignments.html">Assignments</a></nav><main><a href="notes.pdf">Notes</a></main>`;
  const content = extractPageLinks(html, "https://site.edu/~c/").map((l) => l.href);
  const all = extractPageLinks(html, "https://site.edu/~c/", { includeNavigation: true }).map((l) => l.href);
  assert.deepEqual(content, ["https://site.edu/~c/notes.pdf"]);
  assert.deepEqual(all, ["https://site.edu/~c/assignments.html", "https://site.edu/~c/notes.pdf"]);
});
