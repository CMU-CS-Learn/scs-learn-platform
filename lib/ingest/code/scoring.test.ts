import assert from "node:assert/strict";
import { test } from "node:test";
import { autogradedScoring } from "./scoring.ts";

test("staff-graded categories are left out of the total", () => {
  const r = autogradedScoring({
    resultFormat: "test_commands",
    commands: [
      { name: "testReadFile", points: 10 },
      { name: "testDnaToRna", points: 10 },
    ],
    categories: [
      { name: "Check6-1 Step 0: Written Assignment", maxScore: 45 },
      { name: "Check6-1 Step 1: Get the DNA data (readFile)", maxScore: 10 },
      { name: "Check6-1 Step 2: dnaToRna", maxScore: 10 },
    ],
    points: null,
  });
  assert.equal(r.points, 20);
  assert.deepEqual(r.categories, [
    { name: "testReadFile", maxScore: 10 },
    { name: "testDnaToRna", maxScore: 10 },
  ]);
  assert.deepEqual(r.removed.map((c) => c.maxScore), [45]);
  assert.match(r.note!, /Written Assignment.*45 points in all/);
});

test("Check2: the interactive part's points are dropped", () => {
  const r = autogradedScoring({
    resultFormat: "test_commands",
    commands: [
      { name: "numSign", points: 10 },
      { name: "mysteryFunction", points: 15 },
    ],
    categories: [
      { name: "numSign", maxScore: 10 },
      { name: "mysteryFunction", maxScore: 15 },
      { name: "interactiveProgram", maxScore: 15 },
    ],
    points: 40,
  });
  assert.equal(r.points, 25);
  assert.deepEqual(r.removed, [{ name: "interactiveProgram", maxScore: 15 }]);
});

test("formats that score themselves, or commands without points, are left alone", () => {
  const categories = [{ name: "a", maxScore: 5 }];
  assert.equal(autogradedScoring({ resultFormat: "autolab_scores_line", commands: [{ name: "x", points: 5 }], categories, points: 5 }).note, null);
  assert.equal(autogradedScoring({ resultFormat: "test_commands", commands: [{ name: "x", points: null }], categories, points: 5 }).points, 5);
});
