import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SourceStatus } from "./sync-plan.ts";
import type { SyncReport } from "./sync.ts";

/** Minutes after the last fully successful run before the page warns. */
export const STALE_AFTER_MINUTES = 60;

export type SyncAttention = {
  sourceKey: string;
  status: SourceStatus;
  reason: string | null;
  driveFolder: string | null;
  missingCount: number;
  attempts: number;
  updatedAt: string;
};

export type SyncStatus = {
  configured: boolean;
  lastStartedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastReport: SyncReport | null;
  locked: boolean;
  spentTodayUsd: number;
  stale: boolean;
  counts: Record<SourceStatus, number>;
  attention: SyncAttention[];
};

export async function getSyncStatus(now = new Date()): Promise<SyncStatus> {
  const empty: SyncStatus = {
    configured: false,
    lastStartedAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastReport: null,
    locked: false,
    spentTodayUsd: 0,
    stale: true,
    counts: { imported: 0, held: 0, failed: 0, removed: 0 },
    attention: [],
  };
  const db = createAdminClient();
  if (!db) return empty;

  const [{ data: state }, { data: sources }] = await Promise.all([
    db
      .from("tutor_sync_state")
      .select("locked_until, last_started_at, last_success_at, last_error, last_report, spend_day, spend_usd")
      .eq("id", 1)
      .maybeSingle(),
    db
      .from("tutor_sources")
      .select("source_key, status, reason, drive_folder, missing_count, attempts, updated_at")
      .order("source_key")
      .limit(10_000),
  ]);
  if (!state) return empty;

  const counts = { imported: 0, held: 0, failed: 0, removed: 0 } as Record<SourceStatus, number>;
  const attention: SyncAttention[] = [];
  for (const r of sources ?? []) {
    counts[r.status as SourceStatus]++;
    if (r.status === "held" || r.status === "failed" || r.missing_count > 0) {
      attention.push({
        sourceKey: r.source_key,
        status: r.status,
        reason: r.reason,
        driveFolder: r.drive_folder,
        missingCount: r.missing_count,
        attempts: r.attempts,
        updatedAt: r.updated_at,
      });
    }
  }

  const lastSuccess = state.last_success_at ? Date.parse(state.last_success_at) : null;
  const today = now.toISOString().slice(0, 10);
  return {
    configured: true,
    lastStartedAt: state.last_started_at,
    lastSuccessAt: state.last_success_at,
    lastError: state.last_error,
    lastReport: (state.last_report as SyncReport | null) ?? null,
    locked: Date.parse(state.locked_until) > now.getTime(),
    spentTodayUsd: state.spend_day === today ? Number(state.spend_usd) : 0,
    stale: lastSuccess === null || now.getTime() - lastSuccess > STALE_AFTER_MINUTES * 60_000,
    counts,
    attention,
  };
}
