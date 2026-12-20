import type { Metadata } from "next";
import { AlertTriangle, CheckCircle2, RefreshCw } from "lucide-react";
import AppHeader from "@/components/app/AppHeader";
import { card, eyebrow, pageTitle } from "@/components/app/ui";
import { requireAdmin } from "@/lib/admin/session";
import { getSyncStatus, STALE_AFTER_MINUTES } from "@/lib/tutor/sync-status";

export const metadata: Metadata = { title: "Tutor sync | Admin" };
export const dynamic = "force-dynamic";

function when(iso: string | null): string {
  if (!iso) return "never";
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
}

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-xs font-semibold text-gray-500">
        {title} ({items.length})
      </p>
      <ul className="mt-1 space-y-0.5 font-mono text-xs text-gray-700">
        {items.slice(0, 50).map((i) => (
          <li key={i} className="break-all">
            {i}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Read-only view of the Drive transcript sync: when it last ran, what it did,
// and which lectures need a person (held, failed or going missing).
export default async function TutorSyncPage() {
  await requireAdmin();
  const s = await getSyncStatus();
  const r = s.lastReport;

  return (
    <main className="min-h-screen bg-gray-50 text-black">
      <AppHeader mode="admin" />

      <section className="border-b border-gray-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 md:py-10">
          <p className={`${eyebrow} mb-2`}>Admin</p>
          <h1 className={pageTitle}>AI tutor: Drive transcript sync</h1>
          <p className="mt-2 text-gray-600">
            Every 10 minutes the app reads the Renders folder in Drive and updates the tutor&apos;s lecture transcripts.
          </p>
        </div>
      </section>

      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        {!s.configured ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Sync tables not found. Apply <code>supabase/migrations/add-tutor-sync.sql</code>.
          </p>
        ) : s.stale ? (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            No fully successful run in the last {STALE_AFTER_MINUTES} minutes (last: {when(s.lastSuccessAt)}). New
            lectures are not reaching the tutor.{s.lastError ? ` Last problem: ${s.lastError}` : ""}
          </p>
        ) : s.lastError ? (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" />
            {s.lastError}
          </p>
        ) : (
          <p className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800">
            <CheckCircle2 size={16} />
            Sync is healthy.
          </p>
        )}

        <section className={`${card} grid gap-4 p-5 sm:grid-cols-4`}>
          <div>
            <p className="text-xs font-semibold text-gray-500">Last run started</p>
            <p className="text-sm">{when(s.lastStartedAt)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold text-gray-500">Last full success</p>
            <p className="text-sm">{when(s.lastSuccessAt)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold text-gray-500">Embedding spend today</p>
            <p className="text-sm tabular-nums">${s.spentTodayUsd.toFixed(4)}</p>
          </div>
          <div>
            <p className="text-xs font-semibold text-gray-500">Running now</p>
            <p className="flex items-center gap-1 text-sm">
              {s.locked ? (
                <>
                  <RefreshCw size={14} className="animate-spin" /> yes
                </>
              ) : (
                "no"
              )}
            </p>
          </div>
        </section>

        <section className={`${card} p-5`}>
          <h2 className="mb-3 font-serif text-xl font-semibold">Lectures</h2>
          <div className="grid gap-4 text-sm sm:grid-cols-4">
            {(["imported", "held", "failed", "removed"] as const).map((k) => (
              <div key={k}>
                <p className="text-xs font-semibold text-gray-500 capitalize">{k}</p>
                <p className="text-2xl font-semibold tabular-nums">{s.counts[k]}</p>
              </div>
            ))}
          </div>
        </section>

        <section className={`${card} p-5`}>
          <h2 className="mb-1 font-serif text-xl font-semibold">Needs attention</h2>
          <p className="mb-3 text-sm text-gray-600">
            Held (pipeline QA failed), failed (could not be read or embedded), or missing from Drive (deleted after two
            complete runs).
          </p>
          {s.attention.length === 0 ? (
            <p className="text-sm text-gray-500">Nothing.</p>
          ) : (
            <ul className="divide-y divide-gray-100 text-sm">
              {s.attention.map((a) => (
                <li key={a.sourceKey} className="flex flex-wrap items-baseline gap-x-3 py-2">
                  <span className="font-mono text-xs">{a.sourceKey.replace(/^caption:/, "")}</span>
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-600">
                    {a.missingCount > 0 ? `missing ${a.missingCount}x` : a.status}
                    {a.status === "failed" ? `, ${a.attempts} tries` : ""}
                  </span>
                  <span className="text-gray-600">{a.reason}</span>
                  {a.driveFolder && <span className="text-xs text-gray-400">{a.driveFolder}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        {r && (
          <section className={`${card} p-5`}>
            <h2 className="mb-1 font-serif text-xl font-semibold">Last run</h2>
            <p className="mb-3 text-sm text-gray-600">
              {r.status} · {r.lecturesInDrive} lectures in Drive · listing {r.listingComplete ? "complete" : "incomplete"} ·{" "}
              {r.unchanged} unchanged · {r.deferred} left for next run · {(r.durationMs / 1000).toFixed(1)}s · $
              {r.spentUsd.toFixed(4)}
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <List title="Imported" items={r.imported} />
              <List title="Removed" items={r.removed} />
              <List title="Missing (first time)" items={r.missing} />
              <List title="Held" items={r.held} />
              <List title="Failed" items={r.failed} />
              <List title="Drive errors" items={r.errors} />
              <List title="Unrecognized .srt names" items={r.unrecognized} />
              <List title="Same lecture in two folders (newest used)" items={r.duplicates} />
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
