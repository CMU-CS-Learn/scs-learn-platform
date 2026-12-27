import assert from "node:assert/strict";
import test from "node:test";
import type { WordBox } from "./circle.ts";
import { MARKUP, TUTOR } from "./config.ts";
import { createEvidenceFilter, createMarkStream, findPhrase, lineRects, parseMarkTag, placeMark, stripMarks } from "./marks.ts";

test("config defaults", () => {
  assert.equal(MARKUP.maxMarks, 3);
  assert.equal(MARKUP.maxTagChars, 200);
  assert.equal(TUTOR.maxOutputTokens, 700);
});

test("parseMarkTag reads word and area marks", () => {
  assert.deepEqual(parseMarkTag('⟦mark 2 circle "softmax(QK^T)"⟧'), { n: 2, style: "circle", words: "softmax(QK^T)" });
  assert.deepEqual(parseMarkTag("⟦mark 0 arrow box=0.1,0.2,0.3,0.4⟧"), {
    n: 0,
    style: "arrow",
    box: { x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.4 },
  });
});

test("parseMarkTag defaults a missing style and ignores words after a box", () => {
  assert.deepEqual(parseMarkTag('⟦mark 1 "a b"⟧'), { n: 1, style: "highlight", words: "a b" });
  const box = { x0: 0.1, y0: 0.2, x1: 0.3, y1: 0.4 };
  assert.deepEqual(parseMarkTag("⟦mark 0 box=0.1,0.2,0.3,0.4⟧"), { n: 0, style: "circle", box });
  assert.deepEqual(parseMarkTag('⟦mark 0 box=0.1,0.2,0.3,0.4 "the arrow"⟧'), { n: 0, style: "circle", box });
  assert.deepEqual(parseMarkTag('⟦mark 0 arrow box=0.1,0.2,0.3,0.4 "x"⟧'), { n: 0, style: "arrow", box });
  assert.deepEqual(parseMarkTag('⟦mark 0 box=0.1,0.2,0.3,0.4 "x" ⟧'), { n: 0, style: "circle", box });
});

test("parseMarkTag counts only tokens with letters toward the cap", () => {
  assert.ok(parseMarkTag('⟦mark 0 underline "n 2 + n 2 / 2 + n 2 / 4 + n 2 / 8 ... = O( n 2 )"⟧'));
  const formula = '⟦mark 1 highlight "We only need O( n 2 ) runtime and O( n ) space"⟧';
  assert.equal(parseMarkTag(formula)?.words, "We only need O( n 2 ) runtime and O( n ) space");
  assert.ok(parseMarkTag('⟦mark 1 circle "n 2 + n 2 / 2 + n 2 / 4 + n 2 / 8"⟧'));
});

test("parseMarkTag rejects malformed tags", () => {
  const bad = [
    '⟦mark 1 wiggle "a"⟧',
    "⟦mark 2 arrow box=0.1,0.2,0.3,0.4⟧",
    "⟦mark 0 arrow box=0.1,0.2,1.3,0.4⟧",
    "⟦mark 0 arrow box=0.3,0.2,0.3,0.4⟧",
    "⟦mark 0 arrow box=0.1,0.4,0.3,0.2⟧",
    "⟦mark 0 arrow box=.,0.2,0.3,0.4⟧",
    '⟦mark 1 circle "a b c d e f g h i j k l m"⟧',
    '⟦mark 1 circle ""⟧',
    '⟦mark 1 circle "   "⟧',
    "⟦mark 1 circle softmax⟧",
  ];
  for (const tag of bad) assert.equal(parseMarkTag(tag), null, tag);
  assert.ok(parseMarkTag('⟦mark 1 circle "a b c d e f g h i j k l"⟧'));
});

test("stream holds a tag split across chunks", () => {
  const s = createMarkStream();
  assert.deepEqual(s.push("A ⟦mark 1 under"), { text: "A ", marks: [] });
  assert.deepEqual(s.push('line "x y"⟧ B'), { text: " B", marks: [{ n: 1, style: "underline", words: "x y" }] });
  assert.deepEqual(s.end(), { text: "", marks: [] });
});

test("stream gives the same result one character at a time", () => {
  const s = createMarkStream();
  let text = "";
  let count = 0;
  for (const c of 'A ⟦mark 1 circle "x"⟧ B ⟦y⟧ C') {
    const r = s.push(c);
    text += r.text;
    count += r.marks.length;
  }
  text += s.end().text;
  assert.equal(text, "A  B ⟦y⟧ C");
  assert.equal(count, 1);
});

test("stream keeps at most maxMarks but removes every tag", () => {
  const s = createMarkStream();
  const r = s.push('a⟦mark 1 circle "a"⟧b⟦mark 1 circle "b"⟧c⟦mark 1 circle "c"⟧d⟦mark 1 circle "d"⟧e');
  assert.equal(r.text, "abcde");
  assert.deepEqual(r.marks.map((m) => m.words), ["a", "b", "c"]);
});

test("stream drops malformed tags and does not count them", () => {
  const r = createMarkStream(1).push('a⟦mark 1 wiggle "a"⟧b⟦mark 1 circle "b"⟧');
  assert.equal(r.text, "ab");
  assert.deepEqual(r.marks.map((m) => m.words), ["b"]);
});

test("a stray bracket does not swallow the tag after it", () => {
  const r = createMarkStream().push('a ⟦ b ⟦mark 1 circle "c"⟧ d');
  assert.equal(r.text, "a ⟦ b  d");
  assert.equal(r.marks.length, 1);
});

test("end drops an unclosed tag and returns other held text", () => {
  const cut = createMarkStream();
  assert.equal(cut.push("x ⟦mark 1 circ").text + cut.end().text, "x ");
  const stray = createMarkStream();
  assert.equal(stray.push("x ⟦ not a tag").text + stray.end().text, "x ⟦ not a tag");
});

test("held text longer than maxTagChars is released", () => {
  const s = createMarkStream();
  const long = "⟦" + "a".repeat(MARKUP.maxTagChars);
  assert.equal(s.push(long).text, long);
  assert.deepEqual(s.end(), { text: "", marks: [] });
});

test("stripMarks removes tags and the doubled space only there", () => {
  assert.equal(stripMarks('Hi ⟦mark 1 circle "a"⟧ there'), "Hi there");
  assert.equal(stripMarks('Hi ⟦mark 1 circle "a"⟧ ⟦mark 1 circle "b"⟧ there'), "Hi there");
  assert.equal(stripMarks('a⟦mark 1 circle "a"⟧b'), "ab");
  assert.equal(stripMarks('x  y\n\n  - z⟦mark 1 circle "a"⟧\nw ⟦t⟧'), "x  y\n\n  - z\nw ⟦t⟧");
  assert.equal(stripMarks("x ⟦mark 1 circ"), "x ");
});

const box = (text: string, x: number, line = 0): WordBox => ({ text, x, y: line * 0.1, w: 0.08, h: 0.05, line });
const words = ["The", "Soft-", "max", "function,", "f(x)"].map((t, i) => box(t, i * 0.1));

test("findPhrase matches across splits, case and punctuation", () => {
  assert.deepEqual(findPhrase(words, "softmax function"), [1, 2, 3]);
  assert.deepEqual(findPhrase(words, "SOFTMAX FUNCTION."), [1, 2, 3]);
  assert.equal(findPhrase(words, "cosine"), null);
  assert.equal(findPhrase(words, "..."), null);
  assert.equal(findPhrase([], "softmax"), null);
});

test("findPhrase matches text inside a box and returns the whole box", () => {
  const boxes = (text: string) => text.split(" ").map((t, i) => box(t, i * 0.1));
  assert.deepEqual(findPhrase(boxes("uses self-attention here"), "attention"), [1]);
  assert.deepEqual(findPhrase(boxes("softmax(QK^T)/√d"), "softmax(QK^T)"), [0]);
  assert.deepEqual(findPhrase(boxes("the model's output"), "the model"), [0, 1]);
});

test("findPhrase prefers a match on box edges over an earlier one inside a box", () => {
  const boxes = ["this", "consumes", "sum", "is"].map((t, i) => box(t, i * 0.1));
  assert.deepEqual(findPhrase(boxes, "sum"), [2]);
  assert.deepEqual(findPhrase(boxes, "is"), [3]);
});

test("findPhrase returns reading-order indices into the given boxes", () => {
  const shuffled = [box("beta", 0.5), box("gamma", 0.1, 1), box("alpha", 0.1)];
  assert.deepEqual(findPhrase(shuffled, "alpha beta gamma"), [2, 0, 1]);
});

test("findPhrase falls back to a long enough run", () => {
  const boxes = "we take the dot product of two vectors".split(" ").map((t, i) => box(t, i * 0.1));
  assert.deepEqual(findPhrase(boxes, "take the dot product of three"), [1, 2, 3, 4, 5]);
  assert.equal(findPhrase(boxes, "take the dot sum of three"), null);
  assert.equal(findPhrase(boxes, "dot sum"), null);
});

test("lineRects unions each line", () => {
  const boxes = [box("a", 0.1), box("b", 0.3), box("c", 0.2, 1)];
  const rects = lineRects(boxes, [0, 1, 2]);
  assert.equal(rects.length, 2);
  const close = (r: Record<string, number>, e: Record<string, number>) => {
    for (const k of ["x", "y", "w", "h"]) assert.ok(Math.abs(r[k] - e[k]) < 1e-9, k);
  };
  close(rects[0], { x: 0.1, y: 0, w: 0.28, h: 0.05 });
  close(rects[1], { x: 0.2, y: 0.1, w: 0.08, h: 0.05 });
  assert.deepEqual(lineRects(boxes, []), []);
});

test("maxTagChars is the longest tag, in the stream and in stripMarks", () => {
  const tag = (len: number) => `⟦mark ${"a".repeat(len - 7)}⟧`;
  for (const [len, kept] of [[MARKUP.maxTagChars, ""], [MARKUP.maxTagChars + 1, tag(MARKUP.maxTagChars + 1)]] as const) {
    assert.equal(tag(len).length, len);
    assert.equal(createMarkStream().push(tag(len)).text, kept);
    assert.equal(stripMarks(tag(len)), kept);
  }
});

test("stripMarks is linear on long hostile input", () => {
  const n = 1_000_000;
  const tag = '⟦mark 1 circle "a"⟧';
  for (const input of ["⟦".repeat(n), "⟦mark ".repeat(n / 6), " ".repeat(n) + "x" + tag, `${tag}${" ".repeat(n)}x`]) {
    const started = performance.now();
    stripMarks(input);
    const ms = performance.now() - started;
    assert.ok(ms < 200, `took ${Math.round(ms)} ms`);
  }
});

const placeCtx = {
  sources: [
    { n: 1, viewable: true, place: { openBlock: true, pageStart: 3, pageEnd: 4 } },
    { n: 2, viewable: true, place: { openBlock: true, pageStart: null, pageEnd: null } },
    { n: 3, viewable: true, place: { openBlock: false, pageStart: 7, pageEnd: 7 } },
    { n: 4, viewable: false, place: { openBlock: false, pageStart: null, pageEnd: null } },
  ],
  openBlock: { blockId: "b", page: 5 },
  openAccepted: true,
};
const onExcerpt = (n: number) => ({ n, style: "circle" as const, words: "a" });

test("placeMark: excerpt 0 goes to the open page only when it was accepted", () => {
  assert.deepEqual(placeMark(onExcerpt(0), placeCtx), { kind: "open", blockId: "b", pages: [5, 5] });
  const notes = { ...placeCtx, openBlock: { blockId: "b", page: null } };
  assert.deepEqual(placeMark(onExcerpt(0), notes), { kind: "open", blockId: "b", pages: null });
  assert.deepEqual(placeMark(onExcerpt(0), { ...placeCtx, openAccepted: false }), { kind: "drop" });
  assert.deepEqual(placeMark(onExcerpt(0), { ...placeCtx, openBlock: null }), { kind: "drop" });
});

test("placeMark: a source in the open block is marked on the lesson", () => {
  assert.deepEqual(placeMark(onExcerpt(1), placeCtx), { kind: "open", blockId: "b", pages: [3, 4] });
  assert.deepEqual(placeMark(onExcerpt(2), placeCtx), { kind: "open", blockId: "b", pages: null });
  assert.deepEqual(placeMark(onExcerpt(1), { ...placeCtx, openBlock: null }), { kind: "drop" });
});

test("placeMark: other sources are remote when viewable; unknown ones are dropped", () => {
  assert.deepEqual(placeMark(onExcerpt(3), placeCtx), { kind: "remote", sourceN: 3 });
  assert.deepEqual(placeMark(onExcerpt(4), placeCtx), { kind: "drop" });
  assert.deepEqual(placeMark(onExcerpt(9), placeCtx), { kind: "drop" });
});

test("end() drops a cut-off tag but keeps a note sent on the lines after it", () => {
  const stream = createMarkStream();
  assert.equal(stream.push("Text ⟦mark 1 cir").text, "Text ");
  assert.equal(stream.push(" …\n\n(Answer cut short.)").text, "");
  assert.equal(stream.end().text, "\n\n(Answer cut short.)");
});

const NOTE = " …\n\n(Answer cut short.)";
const drain = (stream: ReturnType<typeof createMarkStream>, chunks: string[]) =>
  chunks.map((c) => stream.push(c).text).join("") + stream.end().text;

test("end() drops a cut-off tag start, with or without the server's note", () => {
  for (const start of ["⟦", "⟦m", "⟦ma", "⟦mar", "⟦mark", "⟦mark 1 cir", "⟦marker"]) {
    assert.equal(drain(createMarkStream(), [`x ${start}`]), "x ", start);
    const noted = drain(createMarkStream(), [`x ${start}`, NOTE]);
    assert.ok(!noted.includes("⟦"), start);
    assert.ok(noted.endsWith("\n\n(Answer cut short.)"), start);
  }
  assert.equal(drain(createMarkStream(), ["x ⟦ not a tag"]), "x ⟦ not a tag");
  assert.equal(drain(createMarkStream(), ["x ⟦max⟧ y"]), "x ⟦max⟧ y");
});

test("an over-long partial tag is dropped to the end of its line, however it is chunked", () => {
  const long = `a ⟦mark 1 circle "${"w".repeat(MARKUP.maxTagChars)} tail"`;
  for (const [rest, out] of [
    ["", "a "],
    ["\nnext", "a \nnext"],
    ["⟧ next", "a  next"],
    ['⟦mark 1 circle "b"⟧ c', "a  c"],
  ]) {
    assert.equal(drain(createMarkStream(), [long + rest]), out);
    assert.equal(drain(createMarkStream(), [...(long + rest)]), out);
  }
  const s = createMarkStream();
  s.push(long);
  s.end();
  assert.equal(s.push("fresh").text, "fresh");
});

test("stripMarks drops a cut-off tag start at the end of the text", () => {
  for (const start of ["⟦", "⟦m", "⟦ma", "⟦mar", "⟦mark", "⟦mark 1 cir"]) {
    assert.equal(stripMarks(`x ${start}`), "x ", start);
  }
  assert.equal(stripMarks("x ⟦ not a tag"), "x ⟦ not a tag");
  assert.equal(stripMarks("x ⟦max"), "x ⟦max");
});

test("evidence filter keeps word marks as underlines, drops boxes, caps the count", () => {
  const f = createEvidenceFilter(2);
  let out = f.push('A. ⟦mark 0 circle box=0.1,0.2,0.3,0.4⟧B. ⟦mark 0 highlight "x y"⟧ C. ⟦ma');
  out += f.push('rk 1 arrow "z"⟧ D. ⟦mark 2 underline "w"⟧ E.');
  out += f.end();
  assert.equal(out, 'A. B. ⟦mark 0 underline "x y"⟧ C. ⟦mark 1 underline "z"⟧ D.  E.');
});

test("findPhrase reads a text box beside a diagram column by column", () => {
  // Left: a 3-line text box. Right: diagram labels on the same lines.
  const b = (text: string, x: number, line: number) => ({ text, x, y: line * 0.05, w: 0.06, h: 0.04, line });
  const boxes = [
    b("yields", 0.05, 0), b("best", 0.12, 0), b("3", 0.6, 0),
    b("scoring", 0.05, 1), b("alignment", 0.12, 1), b("A", 0.6, 1),
    b("through", 0.05, 2), b("each", 0.12, 2), b("node!", 0.19, 2), b("2", 0.6, 2),
  ];
  assert.deepEqual(findPhrase(boxes, "yields best scoring alignment through each node!"), [0, 1, 3, 4, 6, 7, 8]);
});
