import assert from "node:assert/strict";
import test from "node:test";
import {
  chunkCues,
  courseTitleFromLectureTitle,
  courseTitleFromPath,
  formatTimestamp,
  isExcludedPath,
  lectureTitleFromPublishTitle,
  parseLectureFilename,
  parseSrt,
  pickCanonicalFiles,
  type CandidateFile,
} from "./transcripts.ts";

test("parseLectureFilename accepts final and versioned names", () => {
  assert.deepEqual(parseLectureFilename("F26_10-423_L04.srt"), {
    lectureKey: "F26_10-423_L04",
    courseCode: "F26_10-423",
    term: "F26",
    courseNumber: "10-423",
    lectureNumber: 4,
    version: 0,
  });
  assert.equal(parseLectureFilename("F26_10-423_L8_v4.srt")?.lectureKey, "F26_10-423_L08");
  assert.equal(parseLectureFilename("F26_10-423_L8_v4.srt")?.version, 4);
  assert.equal(parseLectureFilename("s26_15-110_L01.srt")?.term, "S26");
});

test("parseLectureFilename keeps the full code of cross-listed courses", () => {
  assert.deepEqual(parseLectureFilename("F26_10-301-601_L02.srt"), {
    lectureKey: "F26_10-301-601_L02",
    courseCode: "F26_10-301-601",
    term: "F26",
    courseNumber: "10-301",
    lectureNumber: 2,
    version: 0,
  });
  assert.equal(parseLectureFilename("F26_10-301-601_L02_v3.srt")?.version, 3);
});
test("parseLectureFilename rejects translations and pipeline JSON", () => {
  assert.equal(parseLectureFilename("F26_10-423_L04.es.srt"), null);
  assert.equal(parseLectureFilename("F26_10-423_L04.publish.json"), null);
  assert.equal(parseLectureFilename("notes.srt"), null);
});

test("parseSrt handles CRLF, BOM, multi-line cues and junk blocks", () => {
  const raw =
    "﻿1\r\n00:00:05,379 --> 00:00:07,761\r\n Welcome to 10-423.\r\n\r\n" +
    "2\r\n00:00:09,342 --> 00:00:19,290\r\nThis is Generative AI,\r\nand we're glad.\r\n\r\n" +
    "garbage block\r\n\r\n3\r\n00:00:20,000 --> 00:00:21,000\r\n\r\n";
  const cues = parseSrt(raw);
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], { start: 5.379, end: 7.761, text: "Welcome to 10-423." });
  assert.equal(cues[1].text, "This is Generative AI, and we're glad.");
});

test("parseSrt returns nothing for empty input", () => {
  assert.deepEqual(parseSrt(""), []);
});

function wordsCue(n: number, start: number, end: number) {
  return { start, end, text: Array.from({ length: n }, (_, i) => `w${i}`).join(" ") };
}

test("chunkCues makes overlapping windows with timestamps and chapters", () => {
  const cues = [wordsCue(500, 0, 500)];
  const chunks = chunkCues(cues, {
    wordsPerChunk: 100,
    overlap: 0.2,
    chapters: [
      { seconds: 0, title: "Intro" },
      { seconds: 160, title: "Main" },
    ],
  });
  // step 80: windows at 0,80,...,400 (400 ends at word 500 exactly)
  assert.equal(chunks.length, 6);
  assert.equal(chunks[0].text.split(" ").length, 100);
  assert.equal(chunks[0].t0, 0);
  assert.equal(chunks[0].chapter, "Intro");
  assert.equal(chunks[2].t0, 160);
  assert.equal(chunks[2].chapter, "Main");
  assert.deepEqual(
    chunks.map((c) => c.chunkIndex),
    [0, 1, 2, 3, 4, 5],
  );
  // overlap: chunk 1 starts with word 80, which chunk 0 also has
  assert.ok(chunks[0].text.includes("w80"));
  assert.ok(chunks[1].text.startsWith("w80"));
});

test("chunkCues drops a short tail but keeps a short whole lecture", () => {
  const tail = chunkCues([wordsCue(110, 0, 110)], { wordsPerChunk: 100, overlap: 0 });
  assert.equal(tail.length, 1); // 10-word tail < 30% is dropped
  const tiny = chunkCues([wordsCue(12, 0, 12)], { wordsPerChunk: 100 });
  assert.equal(tiny.length, 1);
  assert.equal(chunkCues([]).length, 0);
});

test("formatTimestamp", () => {
  assert.equal(formatTimestamp(95), "1:35");
  assert.equal(formatTimestamp(3725), "1:02:05");
  assert.equal(formatTimestamp(0), "0:00");
  assert.equal(formatTimestamp(-4), "0:00");
});

test("isExcludedPath skips archive and pre-QA folders", () => {
  assert.equal(isExcludedPath("t/10-423 Generative AI/Final (after QA)/F26_10-423_L01.srt"), false);
  assert.equal(isExcludedPath("t/Final (after QA)/Archive/2026-11-11/F26_10-423_L01.srt"), true);
  assert.equal(isExcludedPath("t/First cut/F26_10-423_L01_v4.srt"), true);
  assert.equal(isExcludedPath("t/__MACOSX/x.srt"), true);
});

function cand(path: string, version: number, mtimeMs = 0): CandidateFile {
  const name = path.split("/").pop()!;
  return { ...parseLectureFilename(name)!, path, version, mtimeMs };
}

test("pickCanonicalFiles prefers Final folder, then unsuffixed, then newest version", () => {
  const picked = pickCanonicalFiles([
    cand("x/First/F26_10-423_L01_v4.srt", 4),
    cand("x/Final (after QA)/F26_10-423_L01.srt", 0),
    cand("x/F26_10-423_L02_v3.srt", 3),
    cand("x/F26_10-423_L02_v4.srt", 4),
  ]);
  assert.deepEqual(
    picked.map((p) => p.path),
    ["x/Final (after QA)/F26_10-423_L01.srt", "x/F26_10-423_L02_v4.srt"],
  );
});

test("course title helpers", () => {
  assert.equal(
    courseTitleFromLectureTitle("10-423 Generative AI, Lecture 4: Pretraining vs. Finetuning", "10-423"),
    "Generative AI",
  );
  assert.equal(courseTitleFromPath("dl/Fall 2026/10-423 Generative AI/Final (after QA)/a.srt", "10-423"), "Generative AI");
  assert.equal(courseTitleFromPath("dl/a.srt", "10-423"), null);
});

test("lectureTitleFromPublishTitle uses the published lecture number and name", () => {
  assert.deepEqual(
    lectureTitleFromPublishTitle("17-445 Machine Learning in Production, Lecture 1: Correctness and Risk"),
    { number: 1, title: "Lecture 1: Correctness and Risk" },
  );
  assert.deepEqual(lectureTitleFromPublishTitle("15-442 ML Systems, Lecture 4"), { number: 4, title: "Lecture 4" });
  assert.equal(lectureTitleFromPublishTitle("No lecture here"), null);
});
