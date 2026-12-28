import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { guessCourseCodeAndTitle } from "./parse-course-folder-name.ts";

describe("guessCourseCodeAndTitle", () => {
  it("takes the code and title from the first name that has a course code", () => {
    assert.deepEqual(guessCourseCodeAndTitle(["15-451 Algorithm Design and Analysis", null]), {
      code: "15-451",
      title: "Algorithm Design and Analysis",
    });
    assert.deepEqual(guessCourseCodeAndTitle(["algos-site", "Course materials for 15-210: Parallel Algorithms"]).code, "15-210");
  });

  it("drops a cross-listed number after the code", () => {
    assert.equal(guessCourseCodeAndTitle(["15-451/651 Algorithms, Fall 2024"]).title, "Algorithms, Fall 2024");
  });

  it("leaves the code blank when no name carries one", () => {
    assert.deepEqual(guessCourseCodeAndTitle(["nn-zero-to-hero", "Neural Networks: Zero to Hero"]), {
      code: "",
      title: "nn zero to hero",
    });
  });
});
