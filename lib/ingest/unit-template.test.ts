import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  acceptGeneratedQuestion,
  checkUnit,
  describeFlags,
  pickReviewQuestions,
  titleNamesSkill,
  unitsFromSplit,
} from "./unit-template.ts";
import { cleanSkills, matchSkills } from "./plan.ts";
import type { GeneratedQuestion, PlanAssessment, PlanContentLesson, PlanUnit, SourceFile } from "./types.ts";

const file = (id: string): SourceFile => ({ id, name: `${id}.pdf`, mimeType: "application/pdf", url: null, folderPath: [] });

function question(skill: string | null, review = false): GeneratedQuestion {
  return { position: 1, promptText: "Q", questionType: "multiple_choice", choices: ["a", "b", "c", "d"], answerKey: "a", points: 1, needsReview: true, skill, review };
}

function lesson(title: string, skills: string[], practice = [question(skills[0] ?? null)]): PlanContentLesson {
  return { title, order: 1, videoFiles: [], slideFiles: [file(title)], notesFiles: [], externalVideo: null, skills, practice };
}

function assessment(title: string): PlanAssessment {
  return { title, file: file(title), extraFiles: [], category: "homework", topicSummary: "", kind: "quiz", questions: [] };
}

const SKILLS = ["Define a function", "Return a value"];

function goodUnit(title = "Writing your own functions"): PlanUnit {
  return {
    title,
    summary: "Write functions of your own.",
    skills: [...SKILLS],
    lessons: [lesson("def", [SKILLS[0]!]), lesson("return", [SKILLS[1]!]), lesson("trace", SKILLS)],
    skillCheck: Array.from({ length: 6 }, () => question(SKILLS[0]!)).concat([question(null, true)]),
    assessments: [assessment("hw3")],
  };
}

const rules = (unit: PlanUnit, index = 1) => checkUnit(unit, index).map((f) => `${f.severity}:${f.rule}`);

describe("checkUnit", () => {
  it("passes a unit that follows the template", () => {
    assert.deepEqual(rules(goodUnit()), []);
  });

  it("fails a unit of graded work with nothing that teaches it", () => {
    const lab: PlanUnit = { title: "Kafka lab", lessons: [], assessments: [assessment("lab3")], skills: SKILLS };
    assert.ok(rules(lab).includes("hard:teaches_before_tests"));
  });

  it("fails lessons without practice and names them", () => {
    const unit = goodUnit();
    unit.lessons[1]!.practice = [];
    const flag = checkUnit(unit, 1).find((f) => f.rule === "segment_practice");
    assert.equal(flag?.severity, "hard");
    assert.match(flag!.message, /"return"/);
  });

  it("fails too few skills, and skills no lesson teaches", () => {
    assert.ok(rules({ ...goodUnit(), skills: ["Only one"] }).includes("hard:skills"));
    const unit = goodUnit();
    unit.skills = [...SKILLS, "Trace nested calls"];
    const flag = checkUnit(unit, 1).find((f) => f.rule === "skills");
    assert.match(flag!.message, /Trace nested calls/);
  });

  it("fails a unit that ends with nothing to check learning", () => {
    assert.ok(rules({ ...goodUnit(), skillCheck: [], assessments: [] }).includes("hard:closes_loop"));
    // The course's own graded work closes the loop on its own.
    assert.ok(!rules({ ...goodUnit(), skillCheck: [] }).includes("hard:closes_loop"));
  });

  it("flags size, calendar titles, many capstones and missing review as soft", () => {
    const unit = goodUnit("Week 4");
    unit.lessons = unit.lessons.slice(0, 2);
    unit.lessons[0]!.skills = SKILLS;
    unit.assessments = [assessment("a"), assessment("b"), assessment("c")];
    unit.skillCheck = Array.from({ length: 6 }, () => question(SKILLS[0]!));
    assert.deepEqual(rules(unit).sort(), [
      "soft:capstone_count",
      "soft:segment_count",
      "soft:skill_check_review",
      "soft:skill_title",
    ]);
    // The first unit has nothing earlier to review.
    assert.ok(!rules(unit, 0).includes("soft:skill_check_review"));
  });

  it("describes flagged units with hard rules first", () => {
    const unit = goodUnit("Week 2");
    unit.lessons[0]!.practice = [];
    const [line] = describeFlags([{ title: unit.title, flags: checkUnit(unit, 1) }, { title: "fine", flags: [] }]);
    assert.match(line!, /^Week 2: \[must fix\] .*names a slot in the calendar/);
  });
});

describe("titleNamesSkill", () => {
  it("rejects calendar slots only", () => {
    for (const title of ["Week 4", "Lecture 5", "unit 3", "Module #2", "Lec. 10"]) assert.equal(titleNamesSkill(title), false, title);
    for (const title of ["Writing functions", "Week 4 review: recursion", "Streaming with Kafka"]) assert.equal(titleNamesSkill(title), true, title);
  });
});

describe("acceptGeneratedQuestion", () => {
  const source = "A function with no return statement gives back None.\n\ndef f():\n    print('hi')";
  const raw = {
    prompt: "What does a function with no return give back?",
    options: ["None", "0", "The printed value", "An error"],
    correctOption: 0,
    skill: "return a value",
    sourceQuote: "with no  return statement gives back None",
  };

  it("keeps a question backed by a real quote, matching the skill's spelling", () => {
    assert.deepEqual(acceptGeneratedQuestion(raw, source, SKILLS), {
      prompt: raw.prompt,
      options: raw.options,
      answer: "None",
      skill: "Return a value",
    });
  });

  it("drops invented quotes, bad answers and repeated options", () => {
    assert.equal(acceptGeneratedQuestion({ ...raw, sourceQuote: "functions always return zero by default" }, source, SKILLS), null);
    assert.equal(acceptGeneratedQuestion({ ...raw, sourceQuote: "None" }, source, SKILLS), null);
    assert.equal(acceptGeneratedQuestion({ ...raw, correctOption: 4 }, source, SKILLS), null);
    assert.equal(acceptGeneratedQuestion({ ...raw, options: ["None", "none", "0", "1"] }, source, SKILLS), null);
    assert.equal(acceptGeneratedQuestion({ ...raw, options: ["None", "0"] }, source, SKILLS), null);
  });

  it("keeps a question whose skill matches none, with no skill", () => {
    assert.equal(acceptGeneratedQuestion({ ...raw, skill: "" }, source, SKILLS)?.skill, null);
  });
});

describe("pickReviewQuestions", () => {
  it("takes the newest unit first, one question per skill", () => {
    const unit1 = [question("loops"), question("strings")];
    const unit2 = [question("functions"), question("functions"), question("scope")];
    const picked = pickReviewQuestions([unit1, unit2], 3);
    assert.deepEqual(picked.map((q) => q.skill), ["functions", "scope", "loops"]);
    assert.deepEqual(pickReviewQuestions([], 2), []);
  });
});

describe("cleanSkills / matchSkills", () => {
  it("dedupes skills and keeps only a lesson's claims that are unit skills", () => {
    assert.deepEqual(cleanSkills(["  Define a  function ", "define a function", "", "Return a value"]), ["Define a function", "Return a value"]);
    assert.deepEqual(matchSkills(["return A VALUE", "Something else"], SKILLS), ["Return a value"]);
  });
});

describe("unitsFromSplit", () => {
  const clipLesson = (title: string) => lesson(title, []);
  const big: PlanUnit = {
    title: "Everything",
    skills: ["Old skill"],
    lessons: ["a", "b", "c", "d", "e", "f"].map(clipLesson),
    assessments: [assessment("hw1"), assessment("hw2"), assessment("check")],
  };

  it("splits into consecutive runs, keeping order and every lesson and assessment once", () => {
    const units = unitsFromSplit(big, {
      units: [
        // Lessons listed out of order and with a gap: the start is what counts.
        { title: "Second", summary: "s2", skills: ["Return values", "Use scope"], lessons: [{ lessonId: "l4", skills: ["return values"] }, { lessonId: "l3", skills: [] }], assessmentIds: ["a1", "a1", "a9"] },
        { title: "First", summary: "s1", skills: ["Call functions", "Call functions", "Read errors"], lessons: [{ lessonId: "l1", skills: ["Call functions", "Made up"] }], assessmentIds: ["a0"] },
      ],
    });
    assert.deepEqual(units.map((u) => [u.title, u.lessons.map((l) => l.title), u.assessments.map((a) => a.title)]), [
      ["First", ["a", "b", "c"], ["hw1"]],
      ["Second", ["d", "e", "f"], ["hw2", "check"]],
    ]);
    assert.deepEqual(units[0]!.skills, ["Call functions", "Read errors"]);
    assert.deepEqual(units[0]!.lessons.map((l) => l.skills), [[], ["Call functions"], []]);
    assert.deepEqual(units[1]!.lessons.map((l) => l.skills), [[], ["Return values"], []]);
  });

  it("keeps the unit as it was when the answer is unusable", () => {
    assert.deepEqual(unitsFromSplit(big, { units: [] }), [big]);
    assert.deepEqual(unitsFromSplit(big, { units: [{ title: "x", summary: "", skills: [], lessons: [{ lessonId: "zz", skills: [] }], assessmentIds: [] }] }), [big]);
  });
});

describe("unitsFromSplit at lecture boundaries", () => {
  it("moves a unit start that falls inside a lecture back to the lecture's start", () => {
    const lesson = (title: string) => ({ title, order: 0, videoFiles: [], slideFiles: [], notesFiles: [], externalVideo: null });
    const unit = {
      title: "Big",
      lessons: ["A1", "A2", "A3", "B1", "B2"].map(lesson),
      assessments: [{ title: "Hw", file: { id: "f", name: "f", mimeType: "x", url: "", folderPath: [] }, extraFiles: [], category: "homework" as const, topicSummary: "", kind: "quiz" as const, questions: [] }],
    };
    const answer = {
      units: [
        { title: "One", summary: "", skills: ["Do one thing"], lessons: [{ lessonId: "l0", skills: [] }, { lessonId: "l1", skills: [] }], assessmentIds: [] },
        { title: "Two", summary: "", skills: ["Do two things"], lessons: [{ lessonId: "l2", skills: [] }, { lessonId: "l3", skills: [] }, { lessonId: "l4", skills: [] }], assessmentIds: ["a0"] },
      ],
    };
    // Lectures start at 0 (A) and 3 (B): "Two" started inside A, so it is folded into "One".
    const units = unitsFromSplit(unit, answer, new Set([0, 3]));
    assert.deepEqual(units.map((u) => [u.title, u.lessons.map((l) => l.title), u.assessments.map((a) => a.title)]), [
      ["One", ["A1", "A2", "A3", "B1", "B2"], ["Hw"]],
    ]);
  });
});
