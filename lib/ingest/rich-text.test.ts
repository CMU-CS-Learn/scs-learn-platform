import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { htmlToBlocks, markdownToBlocks, notebookToBlocks, renderInline } from "./rich-text.ts";
import { blocksToHtml } from "./text.ts";

const BLOB = "https://github.com/mlip-cmu/f2026/blob/main/assignments/project.md";

describe("renderInline", () => {
  it("renders emphasis, code and links", () => {
    assert.equal(
      renderInline("**Teamwork:** work *in production* with `kafka-console` -- see [the docs](https://kafka.apache.org/)"),
      '<strong>Teamwork:</strong> work <em>in production</em> with <code>kafka-console</code> -- see <a href="https://kafka.apache.org/" target="_blank" rel="noopener noreferrer">the docs</a>'
    );
  });

  it("leaves snake_case and lone asterisks alone", () => {
    assert.equal(renderInline("call get_user_id and 2 * 3 = 6"), "call get_user_id and 2 * 3 = 6");
  });

  it("resolves relative links and images against the file, and serves repo images raw", () => {
    assert.match(renderInline("[lab 2](../labs/lab02.md)", { base: BLOB }), /href="https:\/\/github\.com\/mlip-cmu\/f2026\/blob\/main\/labs\/lab02\.md"/);
    assert.match(renderInline("![arch](img/arch.png)", { base: BLOB }), /src="https:\/\/github\.com\/mlip-cmu\/f2026\/raw\/main\/assignments\/img\/arch\.png"/);
  });

  it("never lets source markup or unsafe URLs through", () => {
    const html = renderInline(
      '<script>alert(1)</script> <img src=x onerror="alert(1)"> [x](javascript:alert(1)) <a href="javascript:alert(1)">y</a> <b onclick="z">bold</b> "q" & <',
      { base: BLOB }
    );
    assert.ok(!/<script|onerror|onclick|javascript:/i.test(html), html);
    assert.match(html, /<b>bold<\/b>/);
    assert.match(html, /&quot;q&quot; &amp; &lt;/);
  });

  it("keeps markup inside code spans literal", () => {
    assert.equal(renderInline("`**not bold** <b>`"), "<code>**not bold** &lt;b&gt;</code>");
  });
});

describe("markdownToBlocks", () => {
  it("reads headings, lists, fenced code and wrapped paragraphs, with plain text alongside HTML", () => {
    const blocks = markdownToBlocks("# Lab 1\n\nRead the\n**handout** first.\n\n- step one\n1. step two\n\n```py\nprint(1)\n```\n");
    assert.deepEqual(
      blocks.map((b) => [b.type, b.text]),
      [
        ["h", "Lab 1"],
        ["p", "Read the handout first."],
        ["li", "step one"],
        ["li", "step two"],
        ["pre", "print(1)"],
      ]
    );
    assert.equal(blocks[1]!.html, "Read the <strong>handout</strong> first.");
    assert.equal(blocks[4]!.lang, "py");
  });

  it("builds nested and numbered lists, tables, quotes and rules", () => {
    const md = [
      "1. Milestone 1",
      "   - model: **50 pt**",
      "   - report",
      "2. Milestone 2",
      "",
      "| Item | Points |",
      "|------|-------:|",
      "| `report.pdf` | 10 |",
      "",
      "> [!NOTE]",
      "> Late days apply.",
      "",
      "---",
    ].join("\n");
    assert.equal(
      blocksToHtml(markdownToBlocks(md)),
      [
        "<ol>",
        "<li>Milestone 1",
        "<ul>",
        "<li>model: <strong>50 pt</strong></li>",
        "<li>report</li>",
        "</ul></li>",
        "<li>Milestone 2</li>",
        "</ol>",
        "<table>",
        "<thead><tr><th>Item</th><th>Points</th></tr></thead>",
        "<tbody>",
        "<tr><td><code>report.pdf</code></td><td>10</td></tr>",
        "</tbody>",
        "</table>",
        "<blockquote><p><strong>Note:</strong> Late days apply.</p></blockquote>",
        "<hr>",
      ].join("\n")
    );
  });

  it("continues list items over wrapped and indented lines, and skips front matter", () => {
    const blocks = markdownToBlocks("---\nlayout: page\n---\n- first line\n  continues here\n\n  second paragraph\n- next");
    assert.deepEqual(
      blocks.map((b) => b.text),
      ["first line continues here second paragraph", "next"]
    );
    assert.match(blocks[0]!.html!, /continues here<br><br>second paragraph/);
  });

  it("maps heading levels below the lesson title", () => {
    assert.deepEqual(
      markdownToBlocks("# A\n## B\n#### C\nSetext\n---").map((b) => b.level),
      [2, 3, 4, 3]
    );
  });
});

describe("notebookToBlocks", () => {
  it("reads markdown and code cells and survives bad JSON", () => {
    const nb = JSON.stringify({ cells: [{ cell_type: "markdown", source: ["## Bayes\n", "*rule*"] }, { cell_type: "code", source: "p = 0.5" }] });
    const blocks = notebookToBlocks(nb);
    assert.deepEqual(
      blocks.map((b) => [b.type, b.text]),
      [
        ["h", "Bayes"],
        ["p", "rule"],
        ["pre", "p = 0.5"],
      ]
    );
    assert.equal(blocks[1]!.html, "<em>rule</em>");
    assert.deepEqual(notebookToBlocks("{not json"), []);
  });
});

describe("htmlToBlocks", () => {
  const page = `<!doctype html><html><head><title>Schedule</title><script>alert("x")</script></head><body>
<nav><a href="/login">Log in</a></nav>
<h1>Schedule</h1>
<p>Lectures are <b>Tuesday</b> and <a href="cal.html" onclick="x()">Thursday</a>.</p>
<table><tr><td>Lecture 3</td></tr></table>
<pre><code>x &lt; y</code></pre>
</body></html>`;

  it("keeps headings, paragraphs, cells and code, with links and emphasis, and drops scripts and navigation", () => {
    const blocks = htmlToBlocks(page, "https://www.cs.cmu.edu/~15451/index.html");
    assert.deepEqual(
      blocks.map((b) => [b.type, b.text]),
      [
        ["h", "Schedule"],
        ["p", "Lectures are Tuesday and Thursday."],
        ["p", "Lecture 3"],
        ["pre", "x < y"],
      ]
    );
    assert.equal(
      blocks[1]!.html,
      'Lectures are <b>Tuesday</b> and <a href="https://www.cs.cmu.edu/~15451/cal.html" target="_blank" rel="noopener noreferrer">Thursday</a>.'
    );
    assert.ok(!blocks.some((b) => b.text.includes("alert") || b.text.includes("Log in")));
  });

  it("falls back to line text for pages without block tags", () => {
    assert.deepEqual(htmlToBlocks("<div>one</div><div>two<br>three</div>").map((b) => b.text), ["one", "two", "three"]);
  });
});
