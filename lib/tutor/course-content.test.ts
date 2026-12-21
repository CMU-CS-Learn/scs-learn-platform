import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkPages, displayFileName, htmlToText, isAnswerFile, pageLabel } from "./course-content.ts";

const words = (n: number, prefix = "w") => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");

test("chunkPages: empty input gives no chunks", () => {
  assert.deepEqual(chunkPages([], { wordsPerChunk: 10, overlap: 0 }), []);
  assert.deepEqual(chunkPages([{ page: 1, text: "   " }], { wordsPerChunk: 10, overlap: 0 }), []);
});

test("chunkPages: short document is one chunk with its page span", () => {
  const c = chunkPages(
    [
      { page: 1, text: "alpha beta" },
      { page: 2, text: "" },
      { page: 3, text: "gamma" },
    ],
    { wordsPerChunk: 250, overlap: 0.15 },
  );
  assert.equal(c.length, 1);
  assert.equal(c[0].text, "alpha beta gamma");
  assert.equal(c[0].pageStart, 1);
  assert.equal(c[0].pageEnd, 3);
});

test("chunkPages: overlapping windows cover every word, pages tracked", () => {
  const c = chunkPages(
    [
      { page: 1, text: words(10, "a") },
      { page: 2, text: words(10, "b") },
    ],
    { wordsPerChunk: 8, overlap: 0.25 },
  );
  assert.deepEqual(
    c.map((x) => x.chunkIndex),
    c.map((_, i) => i),
  );
  assert.equal(c[0].text.split(" ").length, 8);
  assert.equal(c[0].pageStart, 1);
  assert.equal(c[c.length - 1].pageEnd, 2);
  assert.ok(c[c.length - 1].text.endsWith("b9"));
  // step 6 with size 8: chunk 1 starts at word 6, overlapping chunk 0 by 2
  assert.ok(c[1].text.startsWith("a6 a7"));
});

test("chunkPages: a tiny tail is folded into the last chunk", () => {
  const c = chunkPages([{ page: 1, text: words(21) }], { wordsPerChunk: 10, overlap: 0 });
  assert.equal(c.length, 2);
  assert.equal(c[1].text.split(" ").length, 11);
});

test("htmlToText strips tags, scripts and decodes entities", () => {
  const t = htmlToText("<h1>Title</h1><p>A &amp; B&nbsp;&lt;C&gt; &#39;q&#39;</p><script>x()</script><ul><li>one</li><li>two</li></ul>");
  assert.equal(t, "Title\nA & B <C> 'q'\none\ntwo");
});

test("isAnswerFile catches answer keys and solutions only", () => {
  for (const n of ["HW1_Answers.pdf", "Quiz Solutions.pdf", "answer key.pdf", "Exam Key.pdf", "Theory 2 Exercises 7 8.pdf", "EM walkthrough.pdf"])
    assert.ok(isAnswerFile(n), n);
  for (const n of ["Hidden Messages.pdf", "Fleury's Algorithm.pdf", "Monkey.pdf"]) assert.ok(!isAnswerFile(n), n);
});

test("displayFileName and pageLabel", () => {
  assert.equal(displayFileName("Linear-Space_Alignment.pdf"), "Linear Space Alignment");
  assert.equal(pageLabel(3, 3), "page 3");
  assert.equal(pageLabel(3, 5), "pages 3–5");
});

test("dropBuildPages keeps the most complete page of each build sequence", async () => {
  const { dropBuildPages } = await import("./course-content.ts");
  const kept = dropBuildPages([
    { page: 1, text: "Title" },
    { page: 2, text: "Title  point one" },
    { page: 3, text: "Title point one point two" },
    { page: 4, text: "" },
    { page: 5, text: "Next slide" },
    { page: 6, text: "Different" },
    { page: 7, text: "Root 51 © 2026 Phillip Compeau" },
    { page: 8, text: "Root 52 © 2026 Phillip Compeau" },
  ]);
  assert.deepEqual(
    kept.map((p) => p.page),
    [3, 5, 6, 8],
  );
});

test("chunkPages splits long unbroken strings so chunks stay small", () => {
  const dna = "ACGT".repeat(5000); // 20,000 characters, one "word"
  const c = chunkPages([{ page: 1, text: `start ${dna} end` }], { wordsPerChunk: 250, overlap: 0.15 });
  for (const x of c) assert.ok(x.text.length < 250 * 32, `chunk of ${x.text.length} chars`);
  assert.ok(c[0].text.startsWith("start ACGT"));
  assert.ok(c[c.length - 1].text.endsWith("end"));
});

test("pdfSourceKey matches the ingestion key: course code plus 16 hex of sha256(path)", async () => {
  const { createHash } = await import("node:crypto");
  const { pdfSourceKey } = await import("./source-key.ts");
  const expected = `pdf:02-180:${createHash("sha256").update("a/b.pdf").digest("hex").slice(0, 16)}`;
  assert.equal(pdfSourceKey("02-180", "a/b.pdf"), expected);
});
