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
