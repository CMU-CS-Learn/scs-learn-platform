import assert from "node:assert/strict";
import test from "node:test";
import {
  choosePlatformLink,
  classifyFinal,
  fingerprintOf,
  planSync,
  type FoundLecture,
  type Listing,
  type SourceRow,
} from "./sync-plan.ts";
import { parseLectureFilename } from "./transcripts.ts";

function lecture(name: string, md5 = "a"): FoundLecture {
  return {
    ...parseLectureFilename(`${name}.srt`)!,
    courseFolderName: "10-423 Generative AI",
    srt: { id: `id-${name}`, name: `${name}.srt`, md5, modifiedTime: "2026-12-01T00:00:00Z" },
    publish: null,
    final: null,
  };
}
const listing = (lectures: FoundLecture[], complete = true): Listing => ({
  lectures,
  unrecognized: [],
  duplicates: [],
  complete,
  errors: complete ? [] : ["x"],
});
const row = (key: string, over: Partial<SourceRow> = {}): SourceRow => ({
  sourceKey: `caption:${key}`,
  status: "imported",
  fingerprint: "a||",
  attempts: 0,
  missingCount: 0,
  ...over,
});
const kinds = (r: ReturnType<typeof planSync>) => r.actions.map((a) => a.kind);

test("planSync: new lecture imports", () => {
  const r = planSync(listing([lecture("F26_10-423_L01")]), []);
  assert.deepEqual(kinds(r), ["import"]);
  assert.equal(r.problem, null);
});

test("planSync: same fingerprint is unchanged; a null stored fingerprint imports", () => {
  const l = lecture("F26_10-423_L01");
  assert.equal(fingerprintOf(l), "a||");
  assert.deepEqual(kinds(planSync(listing([l]), [row("F26_10-423_L01")])), ["unchanged"]);
  assert.deepEqual(kinds(planSync(listing([l]), [row("F26_10-423_L01", { fingerprint: null })])), ["import"]);
});

test("planSync: an edited file imports again", () => {
  const r = planSync(listing([lecture("F26_10-423_L01", "b")]), [row("F26_10-423_L01")]);
  assert.deepEqual(kinds(r), ["import"]);
});

test("planSync: failed retries until maxAttempts on the same files; new files import again", () => {
  const l = lecture("F26_10-423_L01");
  assert.deepEqual(kinds(planSync(listing([l]), [row("F26_10-423_L01", { status: "failed", attempts: 4 })])), ["import"]);
  assert.deepEqual(kinds(planSync(listing([l]), [row("F26_10-423_L01", { status: "failed", attempts: 5 })])), ["skip_failed"]);
  const edited = lecture("F26_10-423_L01", "b");
  assert.deepEqual(
    kinds(planSync(listing([edited]), [row("F26_10-423_L01", { status: "failed", attempts: 5 })])),
    ["import"],
  );
});

test("planSync: missing once is mark_missing(1); missing again is remove; removed rows are left alone", () => {
  const present = Array.from({ length: 9 }, (_, i) => lecture(`F26_10-423_L${10 + i}`));
  const presentRows = present.map((l) => row(l.lectureKey));
  const r1 = planSync(listing(present), [...presentRows, row("F26_10-423_L01")]);
  assert.deepEqual(r1.actions.find((a) => a.kind === "mark_missing"), {
    kind: "mark_missing",
    sourceKey: "caption:F26_10-423_L01",
    missingCount: 1,
  });
  const r2 = planSync(listing(present), [...presentRows, row("F26_10-423_L01", { missingCount: 1 })]);
  assert.deepEqual(r2.actions.find((a) => a.kind === "remove"), { kind: "remove", sourceKey: "caption:F26_10-423_L01" });
  const r3 = planSync(listing(present), [...presentRows, row("F26_10-423_L01", { status: "removed" })]);
  assert.equal(r3.actions.filter((a) => a.kind === "remove" || a.kind === "mark_missing").length, 0);
});

test("planSync: a reappearing lecture resets missing", () => {
  const l = lecture("F26_10-423_L01");
  assert.deepEqual(planSync(listing([l]), [row("F26_10-423_L01", { missingCount: 1 })]).actions, [
    { kind: "unchanged", sourceKey: "caption:F26_10-423_L01", wasMissing: true },
  ]);
  assert.deepEqual(kinds(planSync(listing([l]), [row("F26_10-423_L01", { status: "removed" })])), ["import"]);
});

test("planSync: an incomplete listing never marks missing or removes", () => {
  const r = planSync(listing([], false), [row("F26_10-423_L01", { missingCount: 1 }), row("F26_10-423_L02")]);
  assert.deepEqual(r.actions, []);
  assert.match(r.problem!, /incomplete/);
});

test("planSync: more than 20% missing at once removes nothing", () => {
  const all = Array.from({ length: 10 }, (_, i) => lecture(`F26_10-423_L${10 + i}`));
  const rows = all.map((l) => row(l.lectureKey, { missingCount: 1 }));
  const r = planSync(listing(all.slice(3)), rows);
  assert.equal(r.actions.filter((a) => a.kind === "remove" || a.kind === "mark_missing").length, 0);
  assert.match(r.problem!, /mass removal/);
  // 2 of 10 (20%) is allowed.
  const ok = planSync(listing(all.slice(2)), rows);
  assert.equal(ok.actions.filter((a) => a.kind === "remove").length, 2);
  assert.equal(ok.problem, null);
});

test("planSync: imports come in lecture key order", () => {
  const r = planSync(listing([lecture("F26_10-423_L03"), lecture("F26_10-423_L01")]), []);
  assert.deepEqual(
    r.actions.map((a) => (a.kind === "import" ? a.lecture.lectureKey : "")),
    ["F26_10-423_L01", "F26_10-423_L03"],
  );
});

test("classifyFinal: only checks.ok false holds", () => {
  assert.equal(classifyFinal({ checks: { ok: false } }).hold, true);
  assert.match(classifyFinal({ checks: { ok: false, failed: ["mute_check"] } }).reason!, /mute_check/);
  assert.equal(classifyFinal({ checks: { ok: true } }).hold, false);
  assert.equal(classifyFinal(null).hold, false);
  assert.equal(classifyFinal("garbage").hold, false);
  assert.equal(classifyFinal({ consent: { mode: "consented" }, checks: { ok: true } }).hold, false);
});

test("choosePlatformLink: exactly one match links", () => {
  const platform = [
    { id: "p1", code: "17-445" },
    { id: "p2", code: "15-110" },
    { id: "p3", code: "15-110" },
  ];
  assert.equal(choosePlatformLink("17-445", platform), "p1");
  assert.equal(choosePlatformLink("15-110", platform), null);
  assert.equal(choosePlatformLink("10-423", platform), null);
});
