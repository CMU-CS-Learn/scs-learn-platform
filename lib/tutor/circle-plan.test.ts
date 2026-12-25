import assert from "node:assert/strict";
import test from "node:test";
import { circleSearchPlan } from "./circle.ts";

const rich = "Rotary embeddings rotate query key vectors by position angle";

test("enough meaningful words: search with words and question, no describe", () => {
  const plan = circleSearchPlan({ words: rich, image: "abc" }, "Explain this.", true);
  assert.deepEqual(plan, { describe: false, text: `${rich}\nExplain this.` });
});

test("thin words with an image and a model: describe the picture", () => {
  const plan = circleSearchPlan({ words: "x = y", image: "abc" }, "Explain this.", true);
  assert.equal(plan.describe, true);
});

test("thin words without an image: no describe, words and question", () => {
  const plan = circleSearchPlan({ words: "x = y" }, "Explain this.", true);
  assert.deepEqual(plan, { describe: false, text: "x = y\nExplain this." });
});

test("thin words with an image but no model: no describe, words and question", () => {
  const plan = circleSearchPlan({ words: "x = y", image: "abc" }, "Explain this.", false);
  assert.deepEqual(plan, { describe: false, text: "x = y\nExplain this." });
});

test("the question's words count toward the threshold", () => {
  const plan = circleSearchPlan({ words: "softmax", image: "abc" }, "why does attention scale raw scores", true);
  assert.equal(plan.describe, false);
});
