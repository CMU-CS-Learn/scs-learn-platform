// One Drive sync run: lock, list Drive, plan, apply removals, import new and
// changed lectures within the per-run and daily limits, record, unlock.
// All storage goes through a SyncStore so the run can be tested in memory.
//
// Alias-free on purpose: the sync CLI imports this file directly.

import { SYNC } from "./config.ts";
import { BudgetExceededError, buildLecture, parsePublishJson, type BuiltLecture, type SpendGuard, type WriteResult } from "./ingest.ts";
import { classifyFinal, planSync, sourceKeyOf, type Listing, type SourceRow, type SourceStatus } from "./sync-plan.ts";

export type SavedSource = SourceRow & {
  tutorCourseId?: string | null;
  reason?: string | null;
  driveFolder?: string | null;
  /** set last_seen_at to now */
  seen?: boolean;
  /** set last_imported_at to now */
  imported?: boolean;
};

export interface SyncStore {
  /** Takes the run lock if it is free or expired. */
  acquireLock(now: Date, lockMs: number): Promise<boolean>;
  releaseLock(result: { ok: boolean; error: string | null; report: SyncReport }): Promise<void>;
  loadSources(): Promise<SourceRow[]>;
  saveSource(row: SavedSource): Promise<void>;
  /** Embedding spend recorded for today (UTC); 0 on a new day. */
  spentTodayUsd(now: Date): Promise<number>;
  addSpend(now: Date, usd: number): Promise<void>;
  /** Finds or creates the tutor course and links it to a platform course if unlinked. */
  ensureCourse(c: { code: string; term: string; courseNumber: string; title: string }): Promise<string>;
  /** The source_hash stored for a lecture, or null if it has no chunks. */
  storedSourceHash(sourceKey: string): Promise<string | null>;
  writeLecture(courseId: string, lec: BuiltLecture, guard: SpendGuard): Promise<WriteResult>;
  deleteCaptionSource(sourceKey: string): Promise<void>;
  /** lecture_count = imported caption sources, for courses the sync manages. */
  refreshLectureCounts(): Promise<void>;
}

export type SyncReport = {
  status: "ok" | "busy" | "problem" | "error";
  dryRun: boolean;
  startedAt: string;
  durationMs: number;
  listingComplete: boolean;
  lecturesInDrive: number;
  /** written (embedded) this run; in a dry run, would be written */
  imported: string[];
  /** checked this run and found identical to what is stored */
  unchanged: number;
  held: string[];
  failed: string[];
  /** counted missing once (deleted if still missing next run) */
  missing: string[];
  removed: string[];
  /** failed lectures no longer retried */
  skippedFailed: number;
  /** left for the next run by the per-run or time limit */
  deferred: number;
  problem: string | null;
  spentUsd: number;
  unrecognized: string[];
  duplicates: string[];
  errors: string[];
};

export type SyncDeps = {
  store: SyncStore;
  listing: () => Promise<Listing>;
  readText: (fileId: string) => Promise<string>;
  now?: () => Date;
};

function message(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 300);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function runSync(
  deps: SyncDeps,
  opts: { dryRun?: boolean; limits?: typeof SYNC } = {},
): Promise<SyncReport> {
  const limits = opts.limits ?? SYNC;
  const dryRun = opts.dryRun ?? false;
  const now = deps.now ?? (() => new Date());
  const { store } = deps;
  const started = Date.now();
  const report: SyncReport = {
    status: "ok",
    dryRun,
    startedAt: now().toISOString(),
    durationMs: 0,
    listingComplete: false,
    lecturesInDrive: 0,
    imported: [],
    unchanged: 0,
    held: [],
    failed: [],
    missing: [],
    removed: [],
    skippedFailed: 0,
    deferred: 0,
    problem: null,
    spentUsd: 0,
    unrecognized: [],
    duplicates: [],
    errors: [],
  };

  if (!dryRun && !(await store.acquireLock(now(), limits.lockMs))) {
    report.status = "busy";
    report.durationMs = Date.now() - started;
    return report;
  }

  const problems: string[] = [];
  let fatal: string | null = null;
  try {
    const listing = await deps.listing();
    report.listingComplete = listing.complete;
    report.lecturesInDrive = listing.lectures.length;
    report.unrecognized = listing.unrecognized;
    report.duplicates = listing.duplicates;
    report.errors = listing.errors;

    const sources = await store.loadSources();
    const rows = new Map(sources.map((r) => [r.sourceKey, r]));
    const { actions, problem } = planSync(listing, sources, limits);
    if (problem) problems.push(problem);

    for (const a of actions) {
      const row = "sourceKey" in a ? rows.get(a.sourceKey) : undefined;
      if (a.kind === "unchanged") {
        if (a.wasMissing && row && !dryRun) await store.saveSource({ ...row, missingCount: 0, seen: true });
      } else if (a.kind === "skip_failed") {
        report.skippedFailed++;
      } else if (a.kind === "mark_missing") {
        report.missing.push(a.sourceKey);
        if (row && !dryRun) await store.saveSource({ ...row, missingCount: a.missingCount });
      } else if (a.kind === "remove") {
        report.removed.push(a.sourceKey);
        if (row && !dryRun) {
          await store.deleteCaptionSource(a.sourceKey);
          await store.saveSource({ ...row, status: "removed", missingCount: 0, reason: "no longer in Drive" });
        }
      }
    }

    // Imports. Lectures found unchanged are cheap and do not count toward
    // the per-run limit; the time budget still bounds the whole loop.
    const spentBefore = dryRun ? 0 : await store.spentTodayUsd(now());
    let spentRun = 0;
    let unsaved = 0;
    const guard: SpendGuard = {
      canSpend: (usd) => spentBefore + spentRun + usd <= limits.dailyEmbedBudgetUsd,
      spent: (usd) => {
        spentRun += usd;
        unsaved += usd;
      },
    };
    const flushSpend = async () => {
      if (unsaved > 0 && !dryRun) await store.addSpend(now(), unsaved);
      unsaved = 0;
    };

    let written = 0;
    let stopped = false;
    for (const a of actions) {
      if (a.kind !== "import") continue;
      if (stopped || written >= limits.maxLecturesPerRun || Date.now() - started > limits.timeBudgetMs) {
        report.deferred++;
        continue;
      }
      const l = a.lecture;
      const sourceKey = sourceKeyOf(l);
      const base: SourceRow = { sourceKey, status: "imported", fingerprint: a.fingerprint, attempts: 0, missingCount: 0 };
      const priorAttempts = a.row && a.row.fingerprint === a.fingerprint && a.row.status === "failed" ? a.row.attempts : 0;
      try {
        const [srt, publishText, finalText] = await Promise.all([
          deps.readText(l.srt.id),
          l.publish ? deps.readText(l.publish.id) : Promise.resolve(null),
          l.final ? deps.readText(l.final.id) : Promise.resolve(null),
        ]);
        const verdict = classifyFinal(finalText === null ? null : parseJson(finalText));
        if (verdict.hold) {
          report.held.push(sourceKey);
          if (!dryRun) {
            await store.deleteCaptionSource(sourceKey);
            await store.saveSource({ ...base, status: "held", reason: verdict.reason, driveFolder: l.courseFolderName, seen: true });
          }
          continue;
        }
        const publish = publishText === null ? null : parsePublishJson(parseJson(publishText));
        const lec = buildLecture({ file: l, srt, publish, courseFolder: l.courseFolderName });
        if (lec.chunks.length === 0) throw new Error("transcript is empty");

        if (dryRun) {
          if ((await store.storedSourceHash(sourceKey)) === lec.sourceHash) report.unchanged++;
          else {
            report.imported.push(sourceKey);
            written++;
          }
          continue;
        }

        const courseId = await store.ensureCourse({
          code: l.courseCode,
          term: l.term,
          courseNumber: l.courseNumber,
          title: lec.courseTitle ?? l.courseNumber,
        });
        const r = await store.writeLecture(courseId, lec, guard);
        await flushSpend();
        await store.saveSource({
          ...base,
          tutorCourseId: courseId,
          reason: null,
          driveFolder: l.courseFolderName,
          seen: true,
          imported: r.status === "written",
        });
        if (r.status === "written") {
          report.imported.push(sourceKey);
          written++;
        } else {
          report.unchanged++;
        }
      } catch (err) {
        await flushSpend();
        if (err instanceof BudgetExceededError) {
          problems.push("daily embedding budget reached; remaining lectures wait for tomorrow");
          stopped = true;
          report.deferred++;
          continue;
        }
        const reason = message(err);
        report.failed.push(`${sourceKey}: ${reason}`);
        if (!dryRun) {
          await store.saveSource({
            ...base,
            status: "failed",
            attempts: priorAttempts + 1,
            reason,
            driveFolder: l.courseFolderName,
            seen: true,
          });
        }
      }
    }
    await flushSpend();
    report.spentUsd = Math.round(spentRun * 1e6) / 1e6;

    if (!dryRun) await store.refreshLectureCounts();
  } catch (err) {
    fatal = message(err);
  }

  report.problem = fatal ?? (problems.length ? problems.join("; ") : null);
  report.status = fatal ? "error" : problems.length ? "problem" : "ok";
  report.durationMs = Date.now() - started;
  if (!dryRun) {
    await store.releaseLock({ ok: report.status === "ok", error: report.problem, report });
  }
  return report;
}

export type { SourceRow, SourceStatus };
