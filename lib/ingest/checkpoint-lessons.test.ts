import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mergeClipsIntoCheckpoints } from "./checkpoint-lessons.ts";
import { parseCheckpoints, serializeCheckpoints, checkpointReached, segmentAt, spaceCheckpoints } from "../lesson/checkpoints.ts";
import type { PlanContentLesson, PlanUnit } from "./types.ts";

function clip(lecture: string, video: string, start: number, end: number, title: string): PlanContentLesson {
  return {
    title,
    order: start,
    videoFiles: [],
    slideFiles: [],
    notesFiles: [],
    externalVideo: { url: `https://www.youtube.com/watch?v=${video}&start=${start}&end=${end}`, title: `Course | ${lecture} (0:00–1:00)` },
    skills: [title],
    clip: { startSec: start, endSec: end, keyIdea: "", lectureTitle: lecture, firstCut: false },
    practice: [
      { position: 1, promptText: `Q ${title}`, questionType: "multiple_choice", choices: ["a", "b", "c"], answerKey: "b", points: 100, needsReview: true, skill: null, review: false },
    ],
  };
}
const unit = (title: string, lessons: PlanContentLesson[]): PlanUnit => ({ title, lessons, assessments: [] });

describe("mergeClipsIntoCheckpoints", () => {
  it("folds a lecture's clips into one lesson with a checkpoint per clip", () => {
    const other: PlanContentLesson = { title: "Slides only", order: 0, videoFiles: [], slideFiles: [], notesFiles: [], externalVideo: null };
    const units = [unit("U1", [other, clip("Loops", "abc", 5, 200, "Why loops"), clip("Loops", "abc", 200, 500, "Syntax")])];
    mergeClipsIntoCheckpoints(units);
    const lessons = units[0]!.lessons;
    assert.equal(lessons.length, 2);
    assert.equal(lessons[0], other);
    const merged = lessons[1]!;
    assert.equal(merged.title, "Loops");
    assert.equal(merged.practice, undefined);
    assert.equal(merged.externalVideo!.url, "https://www.youtube.com/watch?v=abc&start=5&end=500");
    assert.equal(merged.externalVideo!.title, "Course | Loops");
    assert.deepEqual(merged.skills, ["Why loops", "Syntax"]);
    assert.deepEqual(merged.checkpoints, [
      // Under 10 minutes in all: one pause, at the end, with both segments' questions.
      { startSec: 5, endSec: 200, title: "Why loops", questions: [] },
      {
        startSec: 200,
        endSec: 500,
        title: "Syntax",
        questions: [
          { prompt: "Q Why loops", choices: ["a", "b", "c"], answerIndex: 1 },
          { prompt: "Q Syntax", choices: ["a", "b", "c"], answerIndex: 1 },
        ],
      },
    ]);
  });

  it("numbers the parts of a lecture split across units", () => {
    const units = [unit("U1", [clip("Calls", "v", 0, 300, "A"), clip("Calls", "v", 300, 600, "B")]), unit("U2", [clip("Calls", "v", 600, 900, "C")])];
    mergeClipsIntoCheckpoints(units);
    assert.deepEqual(units.map((u) => u.lessons.map((l) => l.title)), [["Calls (part 1 of 2)"], ["Calls (part 2 of 2)"]]);
    assert.equal(units[1]!.lessons[0]!.externalVideo!.url, "https://www.youtube.com/watch?v=v&start=600&end=900");
  });

  it("keeps different lectures apart", () => {
    const units = [unit("U1", [clip("A", "v1", 0, 300, "a1"), clip("B", "v2", 0, 300, "b1")])];
    mergeClipsIntoCheckpoints(units);
    assert.deepEqual(units[0]!.lessons.map((l) => l.title), ["A", "B"]);
  });
});

describe("checkpoints format", () => {
  const cps = [
    { startSec: 0, endSec: 100, title: "One", questions: [{ prompt: "p", choices: ["x", "y"], answerIndex: 0 }] },
    { startSec: 100, endSec: 250, title: "Two", questions: [] },
  ];
  it("round-trips and ignores ordinary bodies", () => {
    assert.deepEqual(parseCheckpoints(serializeCheckpoints(cps)), cps);
    assert.equal(parseCheckpoints(null), null);
    assert.equal(parseCheckpoints("<p>notes</p>"), null);
    assert.equal(parseCheckpoints('{"checkpoints":[{"startSec":5,"endSec":1,"title":"bad"}]}'), null);
  });
  it("fires a checkpoint only when playback crosses it, not on a seek", () => {
    assert.equal(checkpointReached(cps, 99.5, 100.2, new Set()), 0);
    assert.equal(checkpointReached(cps, 99.5, 100.2, new Set([0])), null);
    assert.equal(checkpointReached(cps, 50, 120, new Set()), null);
    assert.equal(checkpointReached(cps, 249.8, 250.1, new Set()), null); // no questions
    assert.equal(segmentAt(cps, 150), 1);
  });
});

describe("spaceCheckpoints", () => {
  const q = (name: string) => ({ prompt: name, choices: ["a", "b"], answerIndex: 0 });
  const seg = (start: number, end: number, name: string) => ({ startSec: start, endSec: end, title: name, questions: [q(`${name}1`), q(`${name}2`)] });
  it("pauses about every 10 minutes with up to 3 questions spread over the stretch", () => {
    // 4-minute segments: pauses after the 3rd (12 min) and the 6th (24 min).
    const segments = Array.from({ length: 6 }, (_, i) => seg(i * 240, (i + 1) * 240, String.fromCharCode(65 + i)));
    const spaced = spaceCheckpoints(segments);
    assert.deepEqual(spaced.map((s) => s.questions.map((x) => x.prompt)), [[], [], ["A1", "B1", "C1"], [], [], ["D1", "E1", "F1"]]);
    assert.deepEqual(spaced.map((s) => s.title), ["A", "B", "C", "D", "E", "F"]);
  });
  it("folds a short last stretch into the one before", () => {
    const spaced = spaceCheckpoints([seg(0, 660, "A"), seg(660, 780, "B")]);
    assert.deepEqual(spaced.map((s) => s.questions.map((x) => x.prompt)), [[], ["A1", "B1", "A2"]]);
  });
});
