import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  chunkTranscript,
  cleanClips,
  clipUrl,
  formatTime,
  isFirstCut,
  parseSubtitles,
  transcriptEnd,
  transcriptFilesForCourse,
  transcriptText,
  splitLongClips,
} from "./transcripts.ts";

const SRT = `﻿1
00:00:05,000 --> 00:00:09,500
So today we're going to talk

2
00:00:09,500 --> 00:00:12,000
about <i>functions</i>.

3
00:01:02,250 --> 00:01:05,000
Let's define one.
`;

describe("parseSubtitles", () => {
  it("reads .srt cues, stripping tags and the BOM", () => {
    assert.deepEqual(parseSubtitles(SRT), [
      { startSec: 5, endSec: 9.5, text: "So today we're going to talk" },
      { startSec: 9.5, endSec: 12, text: "about functions." },
      { startSec: 62.25, endSec: 65, text: "Let's define one." },
    ]);
  });

  it("reads .vtt with CRLF, hour-less stamps and cue settings", () => {
    const vtt = "WEBVTT\r\n\r\n00:01.000 --> 00:04.000 align:start\r\nHello\r\nthere\r\n\r\nNOTE skip me\r\n";
    assert.deepEqual(parseSubtitles(vtt), [{ startSec: 1, endSec: 4, text: "Hello there" }]);
  });
});

describe("chunks and text", () => {
  const cues = parseSubtitles(SRT);
  it("groups cues into timestamped lines", () => {
    assert.deepEqual(chunkTranscript(cues, 45), [
      { startSec: 5, text: "So today we're going to talk about functions." },
      { startSec: 62.25, text: "Let's define one." },
    ]);
  });
  it("slices what was said between two times", () => {
    assert.equal(transcriptText(cues, 60, 70), "Let's define one.");
    assert.equal(transcriptEnd(cues), 65);
  });
  it("formats times", () => {
    assert.equal(formatTime(62.4), "1:02");
    assert.equal(formatTime(3725), "1:02:05");
  });
});

describe("cleanClips", () => {
  const chunks = [0, 60, 300, 420, 900, 960, 1500].map((startSec) => ({ startSec, text: "x" }));
  const p = (startSec: number, title: string, isLogistics = false) => ({ startSec, title, keyIdea: `${title} idea`, isLogistics });

  it("snaps starts to real lines and makes contiguous clips to the end", () => {
    const clips = cleanClips([p(305, "Calling"), p(0, "Intro"), p(910, "Returning")], chunks, 1800);
    assert.deepEqual(clips.map((c) => [c.title, c.startSec, c.endSec]), [
      ["Intro", 0, 300],
      ["Calling", 300, 900],
      ["Returning", 900, 1800],
    ]);
  });

  it("drops logistics, out-of-range and duplicate starts, and folds clips under two minutes into the one before", () => {
    const clips = cleanClips(
      [p(0, "Announcements", true), p(60, "Intro"), p(299, "Dup of 300"), p(300, "Calling"), p(420, "Tiny aside"), p(450, "Same line as 420"), p(900, "Return"), p(960, "Short"), p(5000, "Past the end")],
      chunks,
      1800
    );
    assert.deepEqual(clips.map((c) => [c.title, c.startSec, c.endSec]), [
      ["Intro", 60, 300],
      ["Dup of 300", 300, 420],
      // "Return" (900-960) is under two minutes, so it joins "Tiny aside".
      ["Tiny aside", 420, 960],
      ["Short", 960, 1800],
    ]);
  });

  it("folds a too-short first clip forward", () => {
    const clips = cleanClips([p(0, "Hi"), p(60, "Real start")], chunks, 1800);
    assert.deepEqual(clips.map((c) => [c.title, c.startSec]), [["Real start", 0]]);
  });

  it("returns nothing without a transcript", () => {
    assert.deepEqual(cleanClips([p(0, "A")], [], 0), []);
  });
});

describe("files and URLs", () => {
  it("picks this course's subtitle files out of a shared folder", () => {
    const files = [
      { name: "S26_15-110_L04.srt", folderPath: ["15-110"] },
      { name: "S26_17-445_L02.srt", folderPath: ["17-445"] },
      { name: "README.txt", folderPath: [] },
      { name: "L09 (first cut).vtt", folderPath: ["15110 transcripts"] },
    ];
    assert.deepEqual(transcriptFilesForCourse(files, "15-110").map((f) => f.name), ["S26_15-110_L04.srt", "L09 (first cut).vtt"]);
    assert.equal(transcriptFilesForCourse(files, "99-999").length, 3);
  });

  it("spots first cuts and builds clip URLs", () => {
    assert.equal(isFirstCut("S26_15-110_L08 (first cut).srt"), true);
    assert.equal(isFirstCut("S26_15-110_L07.srt"), false);
    assert.equal(clipUrl("https://www.youtube.com/watch?v=abc", 62.4, 300.2), "https://www.youtube.com/watch?v=abc&start=62&end=301");
  });
});

describe("splitLongClips", () => {
  const chunks = Array.from({ length: 80 }, (_, i) => ({ startSec: i * 45, text: "" })); // 60 min
  it("cuts a whole-lecture clip into even parts at chunk starts", () => {
    const parts = splitLongClips([{ title: "While loops", keyIdea: "k", startSec: 0, endSec: 3600 }], chunks);
    assert.equal(parts.length, 6);
    assert.equal(parts[0]!.title, "While loops (part 1 of 6)");
    assert.equal(parts[0]!.startSec, 0);
    assert.equal(parts.at(-1)!.endSec, 3600);
    for (let i = 1; i < parts.length; i++) {
      assert.equal(parts[i]!.startSec, parts[i - 1]!.endSec);
      assert.equal(parts[i]!.startSec % 45, 0);
    }
  });
  it("leaves clips of normal length alone", () => {
    const clips = [{ title: "a", keyIdea: "k", startSec: 0, endSec: 600 }, { title: "b", keyIdea: "k", startSec: 600, endSec: 1500 }];
    assert.deepEqual(splitLongClips(clips, chunks), clips);
  });
});
