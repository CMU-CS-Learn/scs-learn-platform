import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Groups, assignmentKeys, matchByName } from "./match.ts";

describe("assignmentKeys", () => {
  it("reads the common ways courses name an assignment", () => {
    assert.deepEqual(assignmentKeys("Individual Assignment 4: Agent Security and Safety").base, ["i4"]);
    assert.deepEqual(assignmentKeys("i4").base, ["i4"]);
    assert.deepEqual(assignmentKeys("assignments/i4").base, ["i4"]);
    assert.deepEqual(assignmentKeys("Lab 08: Monitoring with Prometheus").base, ["lab8"]);
    assert.deepEqual(assignmentKeys("hw6_battleship_tests.py").base, ["hw6"]);
    assert.deepEqual(assignmentKeys("Check2 (Programming): Conditionals").base, ["check2"]);
    assert.deepEqual(assignmentKeys("Homework 3").base, ["hw3"]);
  });

  it("does not read an individual assignment as a generic one", () => {
    assert.deepEqual(assignmentKeys("Individual Assignment 2").base, ["i2"]);
  });

  it("adds the word after the id to tell same-numbered assignments apart", () => {
    assert.ok(assignmentKeys("Hw6 - Battleship (Check6-1, Check6-2)").specific.includes("hw6:battleship"));
    assert.ok(assignmentKeys("hw6_battleship_starter.zip").specific.includes("hw6:battleship"));
    assert.deepEqual(assignmentKeys("hw2.py").specific, []);
  });

  it("finds nothing in names without an assignment id", () => {
    assert.deepEqual(assignmentKeys("mlipcli").base, []);
    assert.deepEqual(assignmentKeys("Kafka for Data Streaming").base, []);
    assert.deepEqual(assignmentKeys("i18n helpers").base, []);
  });
});

describe("matchByName", () => {
  const mlipLessons = [
    { id: "1.4", texts: ["Individual Assignment 1: Building LLM-Enabled Features in Zulip"] },
    { id: "2.6", texts: ["Individual Assignment 2: Learning a Movie Recommendation Model"] },
    { id: "12.4", texts: ["Individual Assignment 4: Agent Security and Safety"] },
    { id: "15.7", texts: ["Individual Assignment 5: Explainability for a Diabetic Retinopathy Screening App"] },
    { id: "lab4", texts: ["Lab 4: Model Testing with Weights & Biases"] },
  ];

  it("matches a grader's assignment id to the course's lesson", () => {
    assert.equal(matchByName(["Individual Assignment 4: Agent Security and Safety", "i4"], mlipLessons)?.id, "12.4");
    assert.equal(matchByName(["i2"], mlipLessons)?.id, "2.6");
    assert.equal(matchByName(["i3"], mlipLessons), null);
  });

  const hw6 = ["Battleship", "Circuit Simulator", "Language Modeling", "Protein Sequencing"].map((name) => ({
    id: name,
    texts: [`Hw6 - ${name}`],
  }));

  it("uses the specific id when several assignments share a number", () => {
    assert.equal(matchByName(["hw6_battleship_tests.py"], hw6)?.id, "Battleship");
    assert.equal(matchByName(["hw6_language_tests.py"], hw6)?.id, "Language Modeling");
  });

  it("refuses to guess between same-numbered assignments", () => {
    assert.equal(matchByName(["hw6_tests.py"], hw6), null);
  });
});

describe("Groups", () => {
  it("joins chains of matches into one assignment", () => {
    const g = new Groups();
    g.union("f:0", "l:12.4");
    g.union("f:1", "l:12.4");
    g.union("a:x", "l:12.4");
    g.find("f:2");
    const groups = g.components((id) => id.startsWith("f:"));
    assert.equal(groups.length, 2);
    assert.deepEqual(groups.find((c) => c.includes("f:0"))?.sort(), ["a:x", "f:0", "f:1", "l:12.4"]);
  });
});
