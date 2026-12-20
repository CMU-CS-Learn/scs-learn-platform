import assert from "node:assert/strict";
import test from "node:test";
import { SYNC } from "./config.ts";
import { BudgetExceededError, type BuiltLecture } from "./ingest.ts";
import type { FoundLecture, Listing, SourceRow } from "./sync-plan.ts";
import { runSync, type SavedSource, type SyncStore } from "./sync.ts";
import { parseLectureFilename } from "./transcripts.ts";

const SRT = "1\n00:00:01,000 --> 00:00:04,000\nHello and welcome to the lecture.\n";

function lecture(n: number, extra: Partial<FoundLecture> = {}): FoundLecture {
  const name = `F26_10-423_L${String(n).padStart(2, "0")}`;
  return {
    ...parseLectureFilename(`${name}.srt`)!,
    courseFolderName: "10-423 Generative AI",
    srt: { id: `srt-${n}`, name: `${name}.srt`, md5: `m${n}`, modifiedTime: "2026-12-01T00:00:00Z" },
    publish: null,
    final: null,
    ...extra,
  };
}

const listingOf = (lectures: FoundLecture[], complete = true): Listing => ({
  lectures,
  unrecognized: [],
  duplicates: [],
  complete,
  errors: [],
});

// In-memory store. `chunks` stands in for lesson_embeddings so tests can see
// which source types survive.
function memoryStore(opts: { locked?: boolean; sources?: SourceRow[]; write?: (lec: BuiltLecture) => void } = {}) {
  const sources = new Map((opts.sources ?? []).map((s) => [s.sourceKey, { ...s } as SavedSource]));
  const chunks = [
    { sourceKey: "pdf:02-180-a", type: "pdf" },
    { sourceKey: "notes:02-180-b", type: "notes" },
    ...(opts.sources ?? []).map((s) => ({ sourceKey: s.sourceKey, type: "caption" })),
  ];
  const calls: string[] = [];
  let spend = 0;
  let released: { ok: boolean; error: string | null } | null = null;
  const store: SyncStore = {
    async acquireLock() {
      calls.push("lock");
      return !opts.locked;
    },
    async releaseLock(r) {
      calls.push("release");
      released = r;
    },
    async loadSources() {
      calls.push("load");
      return [...sources.values()];
    },
    async saveSource(row) {
      calls.push(`save:${row.sourceKey}:${row.status}`);
      sources.set(row.sourceKey, { ...sources.get(row.sourceKey), ...row });
    },
    async spentTodayUsd() {
      return spend;
    },
    async addSpend(_now, usd) {
      calls.push("spend");
      spend += usd;
    },
    async ensureCourse() {
      calls.push("course");
      return "course-1";
    },
    async storedSourceHash() {
      return null;
    },
    async writeLecture(_id, lec, guard) {
      calls.push(`write:${lec.sourceKey}`);
      opts.write?.(lec);
      if (!guard.canSpend(0.01)) throw new BudgetExceededError("budget");
      guard.spent(0.01);
      chunks.push({ sourceKey: lec.sourceKey, type: "caption" });
      return { status: "written", embedded: 1, reused: 0, tokens: 500_000 };
    },
    async deleteCaptionSource(key) {
      calls.push(`delete:${key}`);
      for (let i = chunks.length - 1; i >= 0; i--) if (chunks[i].sourceKey === key && chunks[i].type === "caption") chunks.splice(i, 1);
    },
    async refreshLectureCounts() {
      calls.push("counts");
    },
  };
  return { store, sources, chunks, calls, released: () => released };
}

const readSrt = async () => SRT;
const imported = (key: string, extra: Partial<SourceRow> = {}): SourceRow => ({
  sourceKey: key,
  status: "imported",
  fingerprint: "x",
  attempts: 0,
  missingCount: 0,
  ...extra,
});

test("runSync: a held lock returns busy and does no listing", async () => {
  const m = memoryStore({ locked: true });
  let listed = false;
  const r = await runSync({ store: m.store, listing: async () => ((listed = true), listingOf([])), readText: readSrt });
  assert.equal(r.status, "busy");
  assert.equal(listed, false);
  assert.deepEqual(m.calls, ["lock"]);
});

test("runSync: imports at most maxLecturesPerRun and defers the rest", async () => {
  const m = memoryStore();
  const lectures = Array.from({ length: 7 }, (_, i) => lecture(i + 1));
  const r = await runSync({ store: m.store, listing: async () => listingOf(lectures), readText: readSrt });
  assert.equal(r.status, "ok");
  assert.equal(r.imported.length, SYNC.maxLecturesPerRun);
  assert.equal(r.deferred, 7 - SYNC.maxLecturesPerRun);
  assert.equal(m.sources.get("caption:F26_10-423_L01")?.status, "imported");
  assert.equal(m.calls.at(-1), "release");
  assert.equal(m.released()?.ok, true);
});

test("runSync: a lecture whose read throws is failed with attempts 1 and the next still imports", async () => {
  const m = memoryStore();
  const readText = async (id: string) => {
    if (id === "srt-1") throw new Error("Drive download failed");
    return SRT;
  };
  const r = await runSync({ store: m.store, listing: async () => listingOf([lecture(1), lecture(2)]), readText });
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0], /F26_10-423_L01: Drive download failed/);
  assert.equal(m.sources.get("caption:F26_10-423_L01")?.status, "failed");
  assert.equal(m.sources.get("caption:F26_10-423_L01")?.attempts, 1);
  assert.deepEqual(r.imported, ["caption:F26_10-423_L02"]);
});

test("runSync: a repeated failure on the same files counts attempts up", async () => {
  const l = lecture(1);
  const fp = "m1||";
  const m = memoryStore({ sources: [imported("caption:F26_10-423_L01", { status: "failed", fingerprint: fp, attempts: 2 })] });
  await runSync({
    store: m.store,
    listing: async () => listingOf([l]),
    readText: async () => {
      throw new Error("still broken");
    },
  });
  assert.equal(m.sources.get("caption:F26_10-423_L01")?.attempts, 3);
});

test("runSync: reaching the daily budget stops imports and reports a problem", async () => {
  const m = memoryStore();
  const r = await runSync(
    { store: m.store, listing: async () => listingOf([lecture(1), lecture(2), lecture(3)]), readText: readSrt },
    { limits: { ...SYNC, dailyEmbedBudgetUsd: 0.015 } },
  );
  assert.equal(r.status, "problem");
  assert.match(r.problem!, /budget/);
  assert.equal(r.imported.length, 1);
  assert.equal(r.deferred, 2);
  assert.equal(r.failed.length, 0);
});

test("runSync: removal deletes only that lecture's caption chunks", async () => {
  const keep = Array.from({ length: 9 }, (_, i) => lecture(i + 10));
  const sources = [
    ...keep.map((l) => imported(`caption:${l.lectureKey}`, { fingerprint: `${l.srt.md5}||` })),
    imported("caption:F26_10-423_L01", { missingCount: 1 }),
  ];
  const m = memoryStore({ sources });
  const r = await runSync({ store: m.store, listing: async () => listingOf(keep), readText: readSrt });
  assert.deepEqual(r.removed, ["caption:F26_10-423_L01"]);
  assert.equal(m.sources.get("caption:F26_10-423_L01")?.status, "removed");
  assert.ok(m.chunks.some((c) => c.type === "pdf"));
  assert.ok(m.chunks.some((c) => c.type === "notes"));
  assert.ok(!m.chunks.some((c) => c.sourceKey === "caption:F26_10-423_L01"));
  assert.equal(m.calls.filter((c) => c.startsWith("delete:")).length, 1);
});

test("runSync: an incomplete listing removes nothing", async () => {
  const m = memoryStore({ sources: [imported("caption:F26_10-423_L01", { missingCount: 1 })] });
  const r = await runSync({ store: m.store, listing: async () => listingOf([], false), readText: readSrt });
  assert.equal(r.status, "problem");
  assert.deepEqual(r.removed, []);
  assert.equal(m.calls.filter((c) => c.startsWith("delete:")).length, 0);
});

test("runSync: a final.json with checks.ok false is held and its chunks deleted", async () => {
  const l = lecture(1, { final: { id: "final-1", name: "F26_10-423_L01.final.json", md5: "f", modifiedTime: "" } });
  const m = memoryStore({ sources: [imported("caption:F26_10-423_L01")] });
  const readText = async (id: string) => (id === "final-1" ? JSON.stringify({ checks: { ok: false, failed: ["privacy"] } }) : SRT);
  const r = await runSync({ store: m.store, listing: async () => listingOf([l]), readText });
  assert.deepEqual(r.held, ["caption:F26_10-423_L01"]);
  assert.equal(m.sources.get("caption:F26_10-423_L01")?.status, "held");
  assert.match(m.sources.get("caption:F26_10-423_L01")?.reason ?? "", /privacy/);
  assert.ok(m.calls.includes("delete:caption:F26_10-423_L01"));
  assert.ok(!m.calls.some((c) => c.startsWith("write:")));
});

test("runSync: dry run writes nothing, takes no lock and still reports imports", async () => {
  const present = Array.from({ length: 9 }, (_, i) => lecture(i + 1));
  const m = memoryStore({
    sources: [
      ...present.map((l) => imported(`caption:${l.lectureKey}`, { fingerprint: null })),
      imported("caption:F26_10-423_L10", { missingCount: 1 }),
    ],
  });
  const r = await runSync({ store: m.store, listing: async () => listingOf(present), readText: readSrt }, { dryRun: true });
  assert.equal(r.dryRun, true);
  assert.equal(r.imported.length, SYNC.maxLecturesPerRun);
  assert.equal(r.deferred, 9 - SYNC.maxLecturesPerRun);
  assert.deepEqual(r.removed, ["caption:F26_10-423_L10"]);
  assert.deepEqual(m.calls, ["load"]);
});

test("runSync: a publish.json title and the folder name feed the lecture", async () => {
  let seen: BuiltLecture | null = null;
  const l = lecture(1, { publish: { id: "pub-1", name: "F26_10-423_L01.publish.json", md5: "p", modifiedTime: "" } });
  const m = memoryStore({ write: (lec) => (seen = lec) });
  const readText = async (id: string) =>
    id === "pub-1" ? JSON.stringify({ title: "10-423 Generative AI, Lecture 1: Intro" }) : SRT;
  await runSync({ store: m.store, listing: async () => listingOf([l]), readText });
  assert.equal(seen!.lectureTitle, "Lecture 1: Intro");
  assert.equal(seen!.courseTitle, "Generative AI");
});

test("runSync: a listing that throws is an error and the lock is released", async () => {
  const m = memoryStore();
  const r = await runSync({
    store: m.store,
    listing: async () => {
      throw new Error("no network");
    },
    readText: readSrt,
  });
  assert.equal(r.status, "error");
  assert.match(r.problem!, /no network/);
  assert.equal(m.calls.at(-1), "release");
});
