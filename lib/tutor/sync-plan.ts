// Drive sync decisions, kept pure so they can be tested without Drive,
// OpenAI or Supabase. Given what Drive holds now and what tutor_sources
// remembers, decide what to do with every lecture.
//
// Alias-free on purpose: the sync CLI imports this file directly.

import { SYNC } from "./config.ts";
import type { LectureFile } from "./transcripts.ts";

export type DriveFile = { id: string; name: string; md5: string | null; modifiedTime: string };

export type FoundLecture = LectureFile & {
  /** e.g. "10-605 Machine Learning with Large Datasets" */
  courseFolderName: string;
  srt: DriveFile;
  publish: DriveFile | null;
  final: DriveFile | null;
};

export type Listing = {
  lectures: FoundLecture[];
  /** .srt files directly in a Final folder whose names do not parse */
  unrecognized: string[];
  /** lecture keys found in more than one course folder (newest kept) */
  duplicates: string[];
  /** false if any Drive request failed: then nothing may be counted missing */
  complete: boolean;
  /** short descriptions of failed requests, with no IDs or file contents */
  errors: string[];
};

export type SourceStatus = "imported" | "held" | "failed" | "removed";

export type SourceRow = {
  sourceKey: string;
  status: SourceStatus;
  fingerprint: string | null;
  attempts: number;
  missingCount: number;
};

export type Action =
  | { kind: "import"; lecture: FoundLecture; fingerprint: string; row: SourceRow | null }
  | { kind: "unchanged"; sourceKey: string; wasMissing: boolean }
  | { kind: "skip_failed"; sourceKey: string }
  | { kind: "mark_missing"; sourceKey: string; missingCount: number }
  | { kind: "remove"; sourceKey: string };

type Limits = Pick<typeof SYNC, "maxAttempts" | "removeAfterMissing" | "massRemovalFraction">;

export const sourceKeyOf = (l: { lectureKey: string }) => `caption:${l.lectureKey}`;

/** Drive checksums of the three files; any edit to any of them changes it. */
export function fingerprintOf(l: FoundLecture): string {
  return `${l.srt.md5 ?? l.srt.modifiedTime}|${l.publish?.md5 ?? ""}|${l.final?.md5 ?? ""}`;
}

export function planSync(
  listing: Listing,
  sources: SourceRow[],
  opts: Limits = SYNC,
): { actions: Action[]; problem: string | null } {
  const rows = new Map(sources.map((r) => [r.sourceKey, r]));
  const seen = new Set<string>();
  const imports: Action[] = [];
  const actions: Action[] = [];

  for (const lecture of listing.lectures) {
    const sourceKey = sourceKeyOf(lecture);
    seen.add(sourceKey);
    const fingerprint = fingerprintOf(lecture);
    const row = rows.get(sourceKey) ?? null;

    if (!row || row.status === "removed" || row.fingerprint !== fingerprint) {
      imports.push({ kind: "import", lecture, fingerprint, row });
    } else if (row.status === "failed") {
      if (row.attempts >= opts.maxAttempts) actions.push({ kind: "skip_failed", sourceKey });
      else imports.push({ kind: "import", lecture, fingerprint, row });
    } else {
      actions.push({ kind: "unchanged", sourceKey, wasMissing: row.missingCount > 0 });
    }
  }

  const known = sources.filter((r) => r.status !== "removed");
  const missing = known.filter((r) => !seen.has(r.sourceKey));
  let problem: string | null = null;

  if (!listing.complete) {
    problem = "Drive listing incomplete; nothing was counted as missing";
  } else if (missing.length > 0 && missing.length > known.length * opts.massRemovalFraction) {
    problem =
      `mass removal blocked: ${missing.length} of ${known.length} lectures are missing from Drive at once; ` +
      "nothing was deleted (check that the Renders folder is still shared and in place)";
  } else {
    for (const r of missing) {
      const missingCount = r.missingCount + 1;
      actions.push(
        missingCount >= opts.removeAfterMissing
          ? { kind: "remove", sourceKey: r.sourceKey }
          : { kind: "mark_missing", sourceKey: r.sourceKey, missingCount },
      );
    }
  }

  imports.sort((a, b) =>
    a.kind === "import" && b.kind === "import" ? a.lecture.lectureKey.localeCompare(b.lecture.lectureKey) : 0,
  );
  return { actions: [...actions, ...imports], problem };
}

/**
 * Hold a lecture only when the pipeline's .final.json exists and says its QA
 * checks failed. A missing or unreadable file, or consent mode "consented",
 * never holds (consented lectures are allowed, per Phillip, 2026-12-19).
 */
export function classifyFinal(finalJson: unknown): { hold: boolean; reason: string | null } {
  if (!finalJson || typeof finalJson !== "object") return { hold: false, reason: null };
  const checks = (finalJson as { checks?: unknown }).checks;
  if (checks && typeof checks === "object" && (checks as { ok?: unknown }).ok === false) {
    const failed = (checks as { failed?: unknown }).failed;
    const names = Array.isArray(failed)
      ? failed.map((f) => (typeof f === "string" ? f : (f as { name?: unknown })?.name)).filter((x) => typeof x === "string")
      : [];
    return {
      hold: true,
      reason: `pipeline QA checks failed${names.length ? `: ${names.slice(0, 5).join(", ")}` : " (.final.json checks.ok is false)"}`,
    };
  }
  return { hold: false, reason: null };
}

/** The platform course with exactly this number, if there is exactly one. */
export function choosePlatformLink(courseNumber: string, platform: { id: string; code: string }[]): string | null {
  const matches = platform.filter((p) => p.code.trim() === courseNumber);
  return matches.length === 1 ? matches[0].id : null;
}
