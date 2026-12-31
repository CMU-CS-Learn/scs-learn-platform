import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { findBookReferences, indexBookPages, pagesForReferences } from "./reference-index.ts";

const STAMP = ["A. Author. A Book on Things,", "Some Press, 2024. Not for distribution."];
const filler = (n: number) => Array.from({ length: n }, (_, i) => [...STAMP, `${i + 100} filler`, "Just some text."]);

/** A small book: a contents page, two chapters with sections and an exercises section each. */
function book(): string[][] {
  return [
    [...STAMP, "Contents", "1.1 Counting things 2", "1.2 More counting 4", "1.3 Exercises 6", "2.1 Chance 8"],
    [...STAMP, "1", "Counting", "1.1 Counting things", "Text about counting."],
    [...STAMP, "2 1 Counting", "1.2 More counting", "Even more text."],
    [...STAMP, "1.3 Exercises", "1.1 Socks in a drawer", "How many socks?", "1.2 Hats", "How many hats?"],
    [...STAMP, "1.3 Exercises 5", "1.3 Gloves", "How many gloves?", "Answer the question in 1.2 again."],
    [...STAMP, "2", "Chance", "2.1 Chance", "Text about chance."],
    [...STAMP, "8 2 Chance", "2.2 Dice", "Dice text."],
    [...STAMP, "2.3 Exercises", "2.1 Fair coin", "Flip it."],
    ...filler(4),
  ];
}

describe("reference books", () => {
  it("indexes chapters, sections and exercises, skipping the contents page", () => {
    const index = indexBookPages(book());
    assert.deepEqual(index.chapters.map((c) => [c.number, c.startPage, c.endPage]), [[1, 2, 5], [2, 6, 12]]);
    const [one, two] = index.chapters;
    assert.deepEqual(one!.sections.map((s) => s.number), ["1.1", "1.2"]);
    assert.deepEqual(one!.exercises.map((e) => [e.number, e.title, e.startPage, e.endPage]), [
      ["1.1", "Socks in a drawer", 4, 4],
      ["1.2", "Hats", 4, 5],
      ["1.3", "Gloves", 5, 5],
    ]);
    assert.equal(two!.title, "Chance");
    assert.deepEqual(two!.exercises.map((e) => e.number), ["2.1"]);
  });

  it("finds exercise, section and chapter references in a problem set", () => {
    const refs = findBookReferences("1. Do Exercises 3.4, 3.7(b) and 3.11.\n2. Problem 4.2 from the text.\nRead Section 5.2 and Chapter 6.\nFrom the textbook: 2.10");
    assert.deepEqual(
      refs.map((r) => `${r.kind} ${r.number}`),
      ["exercise 3.4", "exercise 3.7", "exercise 3.11", "exercise 4.2", "section 5.2", "chapter 6", "exercise 2.10"]
    );
    assert.deepEqual(findBookReferences("Compute E[X] when p = 0.5 and n = 3.2 million."), []);
  });

  it("turns references into merged page ranges", () => {
    const index = indexBookPages(book());
    const ranges = pagesForReferences(index, findBookReferences("Exercises 1.2 and 1.3; Exercise 2.1; Exercise 9.9"));
    assert.deepEqual(ranges, [
      { startPage: 4, endPage: 5, labels: ["Exercise 1.2", "Exercise 1.3"] },
      { startPage: 8, endPage: 12, labels: ["Exercise 2.1"] },
    ]);
  });
});

describe("homework listings", () => {
  it("reads '[HW n: Title] exercises' lines from a course site", async () => {
    const { findHomeworkListings } = await import("./reference-index.ts");
    const page = [
      "Homework will go out each week on Friday",
      "[HW 1: Review of prerequisites] 1.1, 1.2, 1.4 in the Exercises Section of your PnC textbook, plus 1.11, 1.12 in this pdf file. Due 12:50 pm on 8/28.",
      "[HW 3: Discrete R.V.s and expectation] 3.8, 3.10, 3.12, 4.4. Due 12:50 on 9/11.",
      "[HW 8: Normal distribution] 9.3, 9.4,10.1,10.2 in PnC textbook. You do NOT need to read Chapter 10 to do 10.1 and 10.2. Due 12:50 pm on 10/23.",
      "Homework 4: see Canvas",
      "With probability 0.5, 0.25 or 0.125",
    ].join("\n");
    const listings = findHomeworkListings(page);
    assert.deepEqual(
      listings.map((l) => [l.number, l.title, l.exercises.join(" ")]),
      [
        [1, "Review of prerequisites", "1.1 1.2 1.4 1.11 1.12"],
        [3, "Discrete R.V.s and expectation", "3.8 3.10 3.12 4.4"],
        [8, "Normal distribution", "9.3 9.4 10.1 10.2"],
      ]
    );
  });
});
