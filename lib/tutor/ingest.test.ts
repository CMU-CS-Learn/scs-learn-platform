import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  BudgetExceededError,
  buildLecture,
  deleteCaptionSource,
  parsePublishJson,
  writeLecture,
} from "./ingest.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseLectureFilename } from "./transcripts.ts";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

const SRT = `1
00:00:01,000 --> 00:00:04,000
Welcome to the lecture on risk.

2
00:00:04,500 --> 00:00:08,000
Today we talk about correctness.

3
00:01:00,000 --> 00:01:05,000
And then about monitoring models in production.
`;

const PUBLISH_RAW = {
  title: "17-445 ML in Production, Lecture 1: Correctness and Risk",
  layers: { lecture: { topic: "Correctness and Risk", lecture_number: 2, chapters: [{ seconds: 60, title: "Monitoring" }] } },
};

test("buildLecture: sourceHash matches the formula the stored lectures used", () => {
  const file = parseLectureFilename("F26_17-445_L02.srt")!;
  const publish = parsePublishJson(PUBLISH_RAW);
  const lec = buildLecture({ file, srt: SRT, publish });
  assert.equal(lec.sourceHash, sha256(`v1|text-embedding-3-small|${JSON.stringify(publish)}|${SRT}`));
  assert.equal(lec.sourceKey, "caption:F26_17-445_L02");
  assert.ok(lec.chunks.length > 0);
  for (const c of lec.chunks) assert.equal(c.contentHash, sha256(`text-embedding-3-small|${c.embedInput}`));
});

test("buildLecture: published lecture number wins over the file number", () => {
  const file = parseLectureFilename("F26_17-445_L02.srt")!;
  const lec = buildLecture({ file, srt: SRT, publish: parsePublishJson(PUBLISH_RAW) });
  assert.equal(lec.lectureNumber, 1);
  assert.equal(lec.courseTitle, "ML in Production");
});

test("buildLecture: course title falls back to the course folder name", () => {
  const file = parseLectureFilename("F26_10-605_L01.srt")!;
  const lec = buildLecture({
    file,
    srt: SRT,
    publish: null,
    courseFolder: "10-605 Machine Learning with Large Datasets",
  });
  assert.equal(lec.courseTitle, "Machine Learning with Large Datasets");
  assert.equal(lec.lectureNumber, 1);
});

test("buildLecture: no publish and no folder leaves courseTitle null", () => {
  const file = parseLectureFilename("F26_10-605_L01.srt")!;
  assert.equal(buildLecture({ file, srt: SRT, publish: null }).courseTitle, null);
});

test("parsePublishJson: reads layers.lecture.chapters and ignores malformed chapters", () => {
  const info = parsePublishJson({
    title: "T",
    layers: {
      lecture: {
        topic: "Topic",
        lecture_number: 3,
        chapters: [{ seconds: 0, title: "Intro" }, { seconds: "5", title: "bad" }, { title: "no time" }, null],
      },
    },
  });
  assert.deepEqual(info, { title: "T", topic: "Topic", lectureNumber: 3, chapters: [{ seconds: 0, title: "Intro" }] });
  assert.equal(parsePublishJson(null), null);
  assert.equal(parsePublishJson("text"), null);
  assert.deepEqual(parsePublishJson({ chapters: "nope" }), {
    title: undefined,
    topic: undefined,
    lectureNumber: undefined,
    chapters: [],
  });
});

// A minimal stand-in for the Supabase query builder: records each call and
// resolves to the queued result for the table.
function fakeDb(results: Record<string, { data?: unknown; error?: { message: string } | null }[]>) {
  const calls: { table: string; ops: [string, unknown[]][] }[] = [];
  const db = {
    from(table: string) {
      const rec = { table, ops: [] as [string, unknown[]][] };
      calls.push(rec);
      const builder: object = new Proxy(
        {},
        {
          get(_t, prop: string) {
            if (prop === "then") {
              const r = results[table]?.shift() ?? { data: null, error: null };
              return (res: (v: unknown) => void) => res({ data: r.data ?? null, error: r.error ?? null });
            }
            return (...args: unknown[]) => {
              rec.ops.push([prop, args]);
              return builder;
            };
          },
        },
      );
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

test("deleteCaptionSource: deletes only caption rows of that source", async () => {
  const { db, calls } = fakeDb({});
  await deleteCaptionSource(db, "caption:F26_10-423_L01");
  assert.deepEqual(calls[0].ops, [
    ["delete", []],
    ["eq", ["source_key", "caption:F26_10-423_L01"]],
    ["eq", ["source_type", "caption"]],
  ]);
  await assert.rejects(deleteCaptionSource(db, "pdf:abc"), /not a caption source/);
});

test("writeLecture: unchanged lecture embeds nothing", async () => {
  const file = parseLectureFilename("F26_17-445_L02.srt")!;
  const lec = buildLecture({ file, srt: SRT, publish: parsePublishJson(PUBLISH_RAW) });
  const existing = lec.chunks.map((c) => ({ chunk_index: c.chunkIndex, content_hash: c.contentHash, source_hash: lec.sourceHash, embedding: "[0]" }));
  const { db } = fakeDb({ lesson_embeddings: [{ data: existing }] });
  let embedCalls = 0;
  const r = await writeLecture(db, "course-id", lec, async () => {
    embedCalls++;
    return { vectors: [], tokens: 0 };
  }, { canSpend: () => true, spent: () => {} });
  assert.equal(r.status, "unchanged");
  assert.equal(embedCalls, 0);
});

test("writeLecture: a refused budget throws before calling the embedder", async () => {
  const file = parseLectureFilename("F26_17-445_L02.srt")!;
  const lec = buildLecture({ file, srt: SRT, publish: null });
  const { db } = fakeDb({ lesson_embeddings: [{ data: [] }] });
  let embedCalls = 0;
  await assert.rejects(
    writeLecture(db, "course-id", lec, async () => {
      embedCalls++;
      return { vectors: [], tokens: 0 };
    }, { canSpend: () => false, spent: () => {} }),
    BudgetExceededError,
  );
  assert.equal(embedCalls, 0);
});

test("writeLecture: new lecture embeds, upserts, trims and reports spend", async () => {
  const file = parseLectureFilename("F26_17-445_L02.srt")!;
  const lec = buildLecture({ file, srt: SRT, publish: null });
  const { db, calls } = fakeDb({ lesson_embeddings: [{ data: [] }] });
  let spent = 0;
  const r = await writeLecture(db, "course-id", lec, async (texts) => ({
    vectors: texts.map(() => [0.1, 0.2]),
    tokens: 1_000_000,
  }), { canSpend: () => true, spent: (usd) => (spent += usd) });
  assert.equal(r.status, "written");
  assert.equal(r.embedded, lec.chunks.length);
  assert.equal(spent, 0.02);
  const ops = calls.map((c) => c.ops[0][0]);
  assert.deepEqual(ops, ["select", "upsert", "delete"]);
});
