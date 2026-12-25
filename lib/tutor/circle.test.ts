import assert from "node:assert/strict";
import test from "node:test";
import {
  circledText,
  isUsableLoop,
  meaningfulWordCount,
  needsImage,
  pointInPolygon,
  polygonArea,
  selectWords,
  coverage,
  loopBounds,
  pageTextAround,
} from "./circle.ts";
import { CIRCLE } from "./config.ts";

const square = [{x:0.1,y:0.1},{x:0.5,y:0.1},{x:0.5,y:0.5},{x:0.1,y:0.5}];
test("pointInPolygon", () => {
  assert.equal(pointInPolygon({x:0.3,y:0.3}, square), true);
  assert.equal(pointInPolygon({x:0.6,y:0.3}, square), false);
});
test("polygonArea of square", () => assert.ok(Math.abs(polygonArea(square) - 0.16) < 1e-9));
test("isUsableLoop rejects tiny or sparse loops", () => {
  assert.equal(isUsableLoop(square), false); // 4 points < 8
  const tiny = Array.from({length: 10}, (_, i) => ({x: 0.5 + 0.001*Math.cos(i), y: 0.5 + 0.001*Math.sin(i)}));
  assert.equal(isUsableLoop(tiny), false);
  const ok = Array.from({length: 12}, (_, i) => ({x: 0.3 + 0.1*Math.cos(i/2), y: 0.3 + 0.1*Math.sin(i/2)}));
  assert.equal(isUsableLoop(ok), true);
});
test("selectWords keeps words mostly inside and returns reading order", () => {
  const boxes = [
    {text:"inside", x:0.15,y:0.15,w:0.1,h:0.03,line:0},
    {text:"half",   x:0.45,y:0.15,w:0.1,h:0.03,line:0}, // 50% in -> excluded (needs > half)
    {text:"out",    x:0.7, y:0.15,w:0.1,h:0.03,line:0},
    {text:"also",   x:0.15,y:0.3, w:0.1,h:0.03,line:1},
  ];
  assert.deepEqual(selectWords(boxes, square), [0, 3]);
});
test("circledText extends to whole lines", () => {
  const boxes = [
    {text:"The",x:0,y:0,w:.1,h:.03,line:0},{text:"Needleman-Wunsch",x:.1,y:0,w:.2,h:.03,line:0},
    {text:"recurrence",x:.3,y:0,w:.1,h:.03,line:0},{text:"next",x:0,y:.1,w:.1,h:.03,line:1},
  ];
  assert.equal(circledText(boxes, [1]), "The Needleman-Wunsch recurrence");
});
test("meaningfulWordCount ignores stopwords and punctuation", () => {
  assert.equal(meaningfulWordCount("the"), 0);
  assert.equal(meaningfulWordCount("Why is the score of this alignment negative?"), 3); // score, alignment, negative
  assert.equal(meaningfulWordCount("dynamic programming fills a table cell by cell"), 6);
});
test("needsImage", () => {
  assert.equal(needsImage({meaningful: 4, coverage: 0.9}), true);
  assert.equal(needsImage({meaningful: 5, coverage: 0.39}), true);
  assert.equal(needsImage({meaningful: 5, coverage: 0.4}), false);
  assert.equal(needsImage({meaningful: 0, coverage: 0}), true); // image-only page
});
test("circledText caps length", () => {
  const boxes = [{text: "a".repeat(2000), x: 0, y: 0, w: .1, h: .03, line: 0}];
  assert.equal(circledText(boxes, [0]).length, CIRCLE.maxWordsChars);
});
test("coverage is selected area over loop area, clamped", () => {
  const box = (w: number, h: number) => ({text: "a", x: 0.1, y: 0.1, w, h, line: 0});
  assert.ok(Math.abs(coverage([box(0.2, 0.2)], [0], square) - 0.25) < 1e-9);
  assert.equal(coverage([box(0.9, 0.9)], [0], square), 1);
  assert.equal(coverage([box(0.2, 0.2)], [0], []), 0);
});
test("loopBounds", () => {
  const b = loopBounds(square);
  assert.ok(Math.abs(b.x - 0.1) < 1e-9 && Math.abs(b.y - 0.1) < 1e-9);
  assert.ok(Math.abs(b.w - 0.4) < 1e-9 && Math.abs(b.h - 0.4) < 1e-9);
  assert.deepEqual(loopBounds([]), {x: 0, y: 0, w: 0, h: 0});
});

// A circle round (0.1..0.5) drawn twice: the pen goes round once, then again.
function ring(cx: number, cy: number, r: number, n: number, turns: number) {
  return Array.from({ length: n * turns }, (_, k) => {
    const a = (2 * Math.PI * k) / n;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });
}
const doubleLoop = [...ring(0.3, 0.3, 0.2, 40, 1), ...ring(0.3, 0.3, 0.19, 40, 1)];

test("selectWords keeps words inside a loop drawn twice around", () => {
  const boxes = [
    { text: "alpha", x: 0.2, y: 0.25, w: 0.08, h: 0.04, line: 0 },
    { text: "beta", x: 0.3, y: 0.25, w: 0.08, h: 0.04, line: 0 },
    { text: "gamma", x: 0.7, y: 0.25, w: 0.08, h: 0.04, line: 0 },
  ];
  assert.deepEqual(selectWords(boxes, doubleLoop), [0, 1]);
  assert.equal(pointInPolygon({ x: 0.3, y: 0.3 }, doubleLoop), true);
});

test("polygonArea of a twice-wound loop is not doubled", () => {
  const once = polygonArea(ring(0.3, 0.3, 0.2, 40, 1));
  const twice = polygonArea(ring(0.3, 0.3, 0.2, 40, 2));
  assert.ok(Math.abs(twice - once) / once < 0.1, `once ${once} twice ${twice}`);
});

test("coverage of a twice-wound loop matches a single loop", () => {
  const boxes = [{ text: "x", x: 0.15, y: 0.15, w: 0.3, h: 0.3, line: 0 }];
  const once = coverage(boxes, [0], ring(0.3, 0.3, 0.2, 40, 1));
  const twice = coverage(boxes, [0], ring(0.3, 0.3, 0.2, 40, 2));
  assert.ok(Math.abs(twice - once) < 0.08, `once ${once} twice ${twice}`);
});

test("pageTextAround keeps the whole page when it fits", () => {
  const boxes = [
    { text: "b", x: 0.5, y: 0, w: 0.1, h: 0.1, line: 0 },
    { text: "a", x: 0.1, y: 0, w: 0.1, h: 0.1, line: 0 },
  ];
  assert.equal(pageTextAround(boxes, [], 100), "a b");
});

test("pageTextAround centres a capped window on the first circled word", () => {
  const boxes = Array.from({ length: 1000 }, (_, i) => ({ text: `w${i}`, x: 0, y: i / 1000, w: 0.1, h: 0.001, line: i }));
  const out = pageTextAround(boxes, [800, 801], 100);
  assert.ok(out.length <= 100, `length ${out.length}`);
  assert.match(out, /\bw800\b/);
  assert.ok(!/\bw700\b/.test(out) && !/\bw900\b/.test(out));
  const words = out.split(" ");
  const at = words.indexOf("w800");
  assert.ok(Math.abs(at - (words.length - 1 - at)) <= 2, `w800 at ${at} of ${words.length}`);
});

test("pageTextAround with nothing circled starts at the top", () => {
  const boxes = Array.from({ length: 100 }, (_, i) => ({ text: `w${i}`, x: 0, y: 0, w: 0.1, h: 0.1, line: i }));
  assert.match(pageTextAround(boxes, [], 20), /^w0 w1/);
});
