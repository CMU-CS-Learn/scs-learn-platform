import { test } from "node:test";
import assert from "node:assert/strict";
import { splitWords } from "./course-content.ts";
import { locateChunk, locateInText } from "./highlight.ts";

const words = (n: number, prefix = "w") => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");

test("locateChunk: exact match across two pages", () => {
  const r = locateChunk("a cycle is a path that ends where it starts", [
    { page: 1, items: ["Graph Theory", "a cycle is"] },
    { page: 2, items: ["a path that", "ends where it starts"] },
  ]);
  assert.deepEqual(r, {
    exact: true,
    refs: [
      { page: 1, item: 1 },
      { page: 2, item: 0 },
      { page: 2, item: 1 },
    ],
  });
});

test("locateChunk: a match starting mid item highlights the whole item", () => {
  const r = locateChunk("a cycle is a path", [{ page: 1, items: ["intro text a cycle", "is a path"] }]);
  assert.deepEqual(r?.refs, [
    { page: 1, item: 0 },
    { page: 1, item: 1 },
  ]);
  assert.equal(r?.exact, true);
});

test("locateChunk: punctuation and case differences still match", () => {
  const r = locateChunk("a cycle is a path", [{ page: 1, items: ["A “cycle” —", "is: a PATH."] }]);
  assert.equal(r?.exact, true);
  assert.equal(r?.refs.length, 2);
});

test("locateChunk: pages ingestion dropped as animation builds are skipped", () => {
  // Page 2 is wholly contained in page 3, so ingestion dropped it and the
  // chunk runs straight from page 1 into page 3.
  const r = locateChunk("Intro x Slide A B End y", [
    { page: 1, items: ["Intro x"] },
    { page: 2, items: ["Slide A"] },
    { page: 3, items: ["Slide A B"] },
    { page: 4, items: ["End y"] },
  ]);
  assert.deepEqual(r, {
    exact: true,
    refs: [
      { page: 1, item: 0 },
      { page: 3, item: 0 },
      { page: 4, item: 0 },
    ],
  });
});

test("locateChunk: long tokens are split like ingestion", () => {
  const dna = "ACGT".repeat(18); // 72 characters, three pieces at ingestion
  const chunk = splitWords(`sequence ${dna} here`).join(" ");
  const r = locateChunk(chunk, [{ page: 1, items: [`sequence ${dna}`, "here"] }]);
  assert.equal(r?.exact, true);
  assert.equal(r?.refs.length, 2);
});

test("locateChunk: the first occurrence wins", () => {
  const r = locateChunk("x y z", [{ page: 1, items: ["x y z", "x y z"] }]);
  assert.deepEqual(r?.refs, [{ page: 1, item: 0 }]);
});

test("locateChunk: falls back to the longest matching run", () => {
  const present = words(30);
  const r = locateChunk(`${present} ${words(10, "missing")}`, [{ page: 1, items: ["before", present, "after"] }]);
  assert.deepEqual(r, { exact: false, refs: [{ page: 1, item: 1 }] });
});

test("locateChunk: unrelated text returns null", () => {
  assert.equal(locateChunk(words(40, "zz"), [{ page: 1, items: [words(40)] }]), null);
});

test("locateInText: finds character offsets across whitespace differences", () => {
  const full = "a  b\nc d";
  const r = locateInText("b c", full);
  assert.ok(r);
  assert.equal(full.slice(r.start, r.end), "b\nc");
});

test("locateInText: unrelated text returns null", () => {
  assert.equal(locateInText("x y", "a b c"), null);
});

test("locateInText: a long URL inside the passage is split like ingestion and still matches exactly", () => {
  const body = "Intro. See https://www.cs.cmu.edu/~compeau/very/long/path/to/file.html for details on graphs.";
  const passage = "See https://www.cs.cmu.edu/~compeau/very/long/path/to/file.html for details on graphs.";
  const chunk = splitWords(passage).join(" ");
  const r = locateInText(chunk, body);
  assert.ok(r);
  assert.equal(body.slice(r.start, r.end), passage);
});
