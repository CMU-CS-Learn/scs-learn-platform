import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runSync } from "@/lib/tutor/sync";
import { missingSyncEnv, syncDepsFromEnv } from "@/lib/tutor/sync-env";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// POST /api/tutor/sync[?dryRun=1]
//
// Called every 10 minutes by Supabase Cron with
// "Authorization: Bearer <TUTOR_SYNC_SECRET>". Makes lesson_embeddings match
// the finished transcripts in the Drive Renders folder and returns the run
// report (counts and lecture keys only, never transcript text or IDs).
// Not behind login: the shared secret is the only way in.

function authorized(request: Request): boolean {
  const secret = process.env.TUTOR_SYNC_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const given = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function POST(request: Request) {
  if (!process.env.TUTOR_SYNC_SECRET?.trim()) {
    return NextResponse.json({ error: "Sync not configured: TUTOR_SYNC_SECRET is not set" }, { status: 503 });
  }
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const missing = missingSyncEnv();
  if (missing.length) {
    return NextResponse.json({ error: `Sync not configured: ${missing.join(", ")} not set` }, { status: 503 });
  }

  const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";
  try {
    const report = await runSync(syncDepsFromEnv(), { dryRun });
    const code = report.status === "error" ? 500 : report.status === "busy" ? 409 : 200;
    return NextResponse.json(report, { status: code });
  } catch (err) {
    console.error("tutor sync failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Sync failed" }, { status: 500 });
  }
}
