import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  duplicatesByBasename,
  groupingFromOutlineAnswers,
  moveFinalReviewUnitsToEnd,
  normalizeUnitOutline,
  planFromClassification,
  markProgrammingWriteups,
  type LessonPlan,
} from "./plan.ts";
import type { FileCategory, PlanUnit, SourceFile, StagedFile } from "./types.ts";

function file(id: string, name: string, mimeType = "application/pdf"): SourceFile {
  return { id, name, mimeType, url: `https://drive/${id}`, folderPath: [] };
}

function staged(f: SourceFile, category: FileCategory = "lecture"): StagedFile {
  return {
    file: f,
    resolved: { kind: "unsupported" },
    analysis: { title: f.name, category, topicSummary: `about ${f.name}`, isCourseContent: true, notCourseContentReason: "" },
  };
}

function lesson(partial: Partial<LessonPlan> & { title: string; order: number }): LessonPlan {
  return { type: "lesson", videoFileIds: [], contentFileIds: [], fileTabFileIds: [], quizFileIds: [], ...partial };
}

function unit(title: string): PlanUnit {
  return { title, lessons: [], assessments: [] };
}

describe("normalizeUnitOutline", () => {
  it("trims, collapses spaces, and drops blanks and case-insensitive repeats", () => {
    assert.deepEqual(normalizeUnitOutline(["  Sorting  ", "", "sorting", "Graphs\t and  Trees", 7]), [
      "Sorting",
      "Graphs and Trees",
    ]);
  });

  it("rejects non-arrays and caps count and length", () => {
    assert.deepEqual(normalizeUnitOutline("Sorting"), []);
    assert.equal(normalizeUnitOutline(Array.from({ length: 80 }, (_, i) => `Unit ${i}`)).length, 60);
    assert.equal(normalizeUnitOutline(["x".repeat(500)])[0]!.length, 200);
  });
});

describe("moveFinalReviewUnitsToEnd", () => {
  it("moves course-wide reviews last and leaves per-topic reviews in place", () => {
    const titles = moveFinalReviewUnitsToEnd([
      unit("Final Exam Review"),
      unit("Recursion Review"),
      unit("Midterm 1 Review"),
      unit("Graphs"),
    ]).map((u) => u.title);
    assert.deepEqual(titles, ["Recursion Review", "Midterm 1 Review", "Graphs", "Final Exam Review"]);
  });
});

describe("duplicatesByBasename", () => {
  it("keeps the PDF and marks other formats of the same name as its duplicates", () => {
    const dupes = duplicatesByBasename([
      file("pptx", "Lecture_3.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
      file("pdf", "lecture-3.pdf"),
      file("other", "Lecture 4.pdf"),
    ]);
    assert.deepEqual(
      dupes.map((d) => [d.driveFileId, d.duplicateOfDriveFileId]),
      [["pptx", "pdf"]]
    );
  });

  it("only compares names within the same dedupeScope", () => {
    const readme = (id: string, dir: string) => ({ ...file(id, "README.md", "text/markdown"), dedupeScope: dir });
    assert.deepEqual(duplicatesByBasename([readme("a", "lab1"), readme("b", "lab2")]), []);
    assert.equal(duplicatesByBasename([readme("a", "lab1"), { ...file("c", "README.pdf"), dedupeScope: "lab1" }]).length, 1);
  });
});

describe("groupingFromOutlineAnswers", () => {
  const files = [
    { driveFileId: "a", fileName: "a.pdf" },
    { driveFileId: "b", fileName: "b.pdf" },
    { driveFileId: "c", fileName: "c.pdf" },
  ];

  it("keeps instructor unit order and drops invented ids, bad unit numbers and repeats", () => {
    const grouping = groupingFromOutlineAnswers(
      ["Intro", "Sorting"],
      files,
      [
        { driveFileId: "a", unitNumber: 2 },
        { driveFileId: "a", unitNumber: 1 },
        { driveFileId: "ghost", unitNumber: 1 },
        { driveFileId: "b", unitNumber: 9 },
      ],
      []
    );
    assert.deepEqual(
      grouping.units.map((u) => [u.title, u.fileIds]),
      [
        ["Intro", []],
        ["Sorting", ["a"]],
      ]
    );
  });

  it("reports every file the model skipped as unclassified", () => {
    const grouping = groupingFromOutlineAnswers(["Intro"], files, [{ driveFileId: "a", unitNumber: 1 }], [
      { driveFileId: "b", name: "b.pdf", reason: "syllabus" },
    ]);
    assert.deepEqual(
      grouping.unclassified.map((u) => [u.driveFileId, u.reason]),
      [
        ["b", "syllabus"],
        ["c", "Not assigned to any of the instructor's units."],
      ]
    );
  });
});

describe("planFromClassification", () => {
  const slides = file("slides", "Sorting slides.pdf");
  const notes = file("notes", "Sorting notes.pdf");
  const hw = file("hw", "HW1.pdf");
  const key = file("key", "HW1 solutions.pdf");
  const all = [staged(slides), staged(notes), staged(hw, "homework"), staged(key, "homework")];

  it("builds content lessons and quizzes, using each file at most once", () => {
    const plan = planFromClassification(
      {
        units: [
          {
            title: "Sorting",
            order: 1,
            lessons: [
              lesson({ title: "Merge sort", order: 1, fileTabFileIds: ["slides"], contentFileIds: ["notes"] }),
              lesson({ title: "Again", order: 2, fileTabFileIds: ["slides", "ghost"] }),
              lesson({ title: "Homework 1", order: 3, type: "quiz", quizFileIds: ["hw", "key"] }),
            ],
          },
        ],
        unclassified: [],
        duplicates: [],
      },
      all,
      []
    );

    const [sorting] = plan.units;
    assert.deepEqual(sorting!.lessons.map((l) => l.title), ["Merge sort"]);
    assert.deepEqual(sorting!.lessons[0]!.notesFiles.map((f) => f.id), ["notes"]);
    assert.equal(sorting!.assessments.length, 1);
    const quiz = sorting!.assessments[0]!;
    assert.equal(quiz.file.id, "hw");
    assert.deepEqual(quiz.extraFiles.map((f) => f.id), ["key"]);
    assert.equal(quiz.kind, "quiz");
    // The answer key is also linked in the quiz's sidebar.
    assert.deepEqual(plan.duplicatesBySurvivorId.get("hw"), ["key"]);
  });

  it("turns a quiz file mis-tagged onto a content lesson into its own quiz", () => {
    const plan = planFromClassification(
      {
        units: [{ title: "Sorting", order: 1, lessons: [lesson({ title: "Merge sort", order: 1, fileTabFileIds: ["slides"], quizFileIds: ["hw"] })] }],
        unclassified: [],
        duplicates: [],
      },
      all,
      []
    );
    assert.deepEqual(plan.units[0]!.assessments.map((a) => [a.title, a.file.id]), [["HW1", "hw"]]);
  });

  it("drops empty units, but keeps every outline unit in the instructor's order", () => {
    const classification = {
      units: [
        { title: "sorting", order: 1, lessons: [lesson({ title: "Merge sort", order: 1, fileTabFileIds: ["slides"] })] },
        { title: "Empty", order: 2, lessons: [] },
      ],
      unclassified: [],
      duplicates: [],
    };
    assert.deepEqual(planFromClassification(classification, all, []).units.map((u) => u.title), ["sorting"]);

    const scaffolded = planFromClassification(classification, all, ["Intro", "Sorting"]);
    assert.equal(scaffolded.scaffolded, true);
    assert.deepEqual(scaffolded.units.map((u) => [u.title, u.lessons.length]), [
      ["Intro", 0],
      ["sorting", 1],
    ]);
  });

  it("never places a file the model marked as a duplicate", () => {
    const plan = planFromClassification(
      {
        units: [{ title: "Sorting", order: 1, lessons: [lesson({ title: "Merge sort", order: 1, fileTabFileIds: ["notes", "slides"] })] }],
        unclassified: [],
        duplicates: [{ driveFileId: "notes", duplicateOfDriveFileId: "slides", reason: "same deck" }],
      },
      all,
      []
    );
    assert.deepEqual(plan.units[0]!.lessons[0]!.slideFiles.map((f) => f.id), ["slides"]);
    assert.deepEqual(plan.duplicatesBySurvivorId.get("slides"), ["notes"]);
  });
});

describe("markProgrammingWriteups", () => {
  it("makes a code bundle's handout a programming assignment and leaves real quizzes alone", () => {
    const quiz = (f: SourceFile) => ({
      title: f.name, file: f, extraFiles: [], category: "homework" as FileCategory, topicSummary: "", kind: "quiz" as "quiz" | "external" | "programming", questions: [],
    });
    const plan = {
      units: [{ ...unit("Labs"), assessments: [quiz(file("lab1", "lab01.md", "text/markdown")), quiz(file("hw1", "hw1.pdf"))] }],
      scaffolded: false,
      duplicatesBySurvivorId: new Map<string, string[]>(),
      unclassified: [],
    };
    assert.deepEqual(markProgrammingWriteups(plan, new Set(["lab1"])), ["lab01.md"]);
    assert.deepEqual(plan.units[0]!.assessments.map((a) => [a.file.id, a.kind]), [["lab1", "programming"], ["hw1", "quiz"]]);
  });
});
describe("markProgrammingWriteups splitting", () => {
  it("splits a programming handout out of the written quiz it was grouped with", () => {
    const hw1 = file("hw1", "hw1.pdf");
    const prog = file("hw1p", "hw1-prog.pdf");
    const key = file("key", "hw1-solutions.pdf");
    const written = { title: "Hw1", file: hw1, extraFiles: [prog, key], category: "homework" as FileCategory, topicSummary: "", kind: "quiz" as "quiz" | "external" | "programming", questions: [] };
    const later = { ...written, title: "Hw2", file: file("hw2", "hw2.pdf"), extraFiles: [] };
    const plan = { units: [{ title: "U", lessons: [], assessments: [written, later] }], scaffolded: false, duplicatesBySurvivorId: new Map(), unclassified: [] };

    const marked = markProgrammingWriteups(plan, new Set(["hw1p"]), new Map([["hw1p", "Hw1 programming: functions"]]));
    assert.deepEqual(marked, ["Hw1 programming: functions"]);
    assert.deepEqual(plan.units[0]!.assessments.map((a) => [a.title, a.kind, a.file.id, a.extraFiles.map((f) => f.id)]), [
      ["Hw1", "quiz", "hw1", ["key"]],
      ["Hw1 programming: functions", "programming", "hw1p", []],
      ["Hw2", "quiz", "hw2", []],
    ]);
  });
});

