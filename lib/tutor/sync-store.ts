// SyncStore backed by Supabase (service role). Thin wrappers over
// tutor_sources, tutor_sync_state, tutor_courses and the shared ingest code.
// Only caption rows of lesson_embeddings are ever written or deleted.
//
// Alias-free on purpose: the sync CLI imports this file directly.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { EmbedResult } from "./embeddings.ts";
import { deleteCaptionSource, writeLecture } from "./ingest.ts";
import { choosePlatformLink, type SourceRow } from "./sync-plan.ts";
import type { SavedSource, SyncStore } from "./sync.ts";

const PAGE = 1000;
const utcDay = (d: Date) => d.toISOString().slice(0, 10);

export function createSupabaseSyncStore(
  db: SupabaseClient,
  embed: (texts: string[]) => Promise<EmbedResult>,
): SyncStore {
  let platformCourses: { id: string; code: string }[] | null = null;

  async function state() {
    const { data, error } = await db.from("tutor_sync_state").select("spend_day, spend_usd").eq("id", 1).single();
    if (error || !data) throw new Error(`read tutor_sync_state failed: ${error?.message}`);
    return data as { spend_day: string | null; spend_usd: number | string };
  }

  return {
    async acquireLock(now, lockMs) {
      const { data, error } = await db
        .from("tutor_sync_state")
        .update({ locked_until: new Date(now.getTime() + lockMs).toISOString(), last_started_at: now.toISOString() })
        .eq("id", 1)
        .lt("locked_until", now.toISOString())
        .select("id");
      if (error) throw new Error(`acquire lock failed: ${error.message}`);
      return (data?.length ?? 0) === 1;
    },

    async releaseLock({ ok, error, report }) {
      const now = new Date().toISOString();
      const patch: Record<string, unknown> = { locked_until: now, last_error: error, last_report: report };
      if (ok) patch.last_success_at = now;
      const { error: err } = await db.from("tutor_sync_state").update(patch).eq("id", 1);
      if (err) throw new Error(`release lock failed: ${err.message}`);
    },

    async loadSources() {
      const out: SourceRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db
          .from("tutor_sources")
          .select("source_key, status, fingerprint, attempts, missing_count")
          .order("source_key")
          .range(from, from + PAGE - 1);
        if (error) throw new Error(`read tutor_sources failed: ${error.message}`);
        for (const r of data ?? []) {
          out.push({
            sourceKey: r.source_key,
            status: r.status,
            fingerprint: r.fingerprint,
            attempts: r.attempts,
            missingCount: r.missing_count,
          });
        }
        if (!data || data.length < PAGE) return out;
      }
    },

    async saveSource(row: SavedSource) {
      const now = new Date().toISOString();
      const rec: Record<string, unknown> = {
        source_key: row.sourceKey,
        status: row.status,
        fingerprint: row.fingerprint,
        attempts: row.attempts,
        missing_count: row.missingCount,
        updated_at: now,
      };
      if (row.tutorCourseId !== undefined) rec.tutor_course_id = row.tutorCourseId;
      if (row.reason !== undefined) rec.reason = row.reason;
      if (row.driveFolder !== undefined) rec.drive_folder = row.driveFolder;
      if (row.seen) rec.last_seen_at = now;
      if (row.imported) rec.last_imported_at = now;
      const { error } = await db.from("tutor_sources").upsert(rec, { onConflict: "source_key" });
      if (error) throw new Error(`save ${row.sourceKey} failed: ${error.message}`);
    },

    async spentTodayUsd(now) {
      const s = await state();
      return s.spend_day === utcDay(now) ? Number(s.spend_usd) : 0;
    },

    async addSpend(now, usd) {
      // Safe without a transaction: only the lock holder writes spend.
      const s = await state();
      const today = utcDay(now);
      const total = (s.spend_day === today ? Number(s.spend_usd) : 0) + usd;
      const { error } = await db.from("tutor_sync_state").update({ spend_day: today, spend_usd: total }).eq("id", 1);
      if (error) throw new Error(`record spend failed: ${error.message}`);
    },

    async ensureCourse(c) {
      const { data: found, error } = await db
        .from("tutor_courses")
        .select("id, title, platform_course_id")
        .eq("code", c.code)
        .maybeSingle();
      if (error) throw new Error(`read tutor_courses failed: ${error.message}`);

      let id: string;
      let linked: string | null;
      if (found) {
        id = found.id;
        linked = found.platform_course_id;
        // Replace a placeholder title (just the course number) when a real one appears.
        if ((!found.title || found.title === c.courseNumber) && c.title !== c.courseNumber) {
          await db.from("tutor_courses").update({ title: c.title }).eq("id", id);
        }
      } else {
        const { data, error: insErr } = await db
          .from("tutor_courses")
          .insert({ code: c.code, term: c.term, course_number: c.courseNumber, title: c.title, lecture_count: 0 })
          .select("id")
          .single();
        if (insErr || !data) throw new Error(`create tutor course ${c.code} failed: ${insErr?.message}`);
        id = data.id;
        linked = null;
      }

      // Never override an existing link (02-180's was set by hand).
      if (!linked) {
        if (!platformCourses) {
          const { data, error: pErr } = await db.from("courses").select("id, code");
          if (pErr) throw new Error(`read courses failed: ${pErr.message}`);
          platformCourses = (data ?? []).filter((p) => typeof p.code === "string") as { id: string; code: string }[];
        }
        const link = choosePlatformLink(c.courseNumber, platformCourses);
        if (link) await db.from("tutor_courses").update({ platform_course_id: link }).eq("id", id);
      }
      return id;
    },

    async storedSourceHash(sourceKey) {
      const { data, error } = await db
        .from("lesson_embeddings")
        .select("source_hash")
        .eq("source_key", sourceKey)
        .eq("source_type", "caption")
        .limit(1);
      if (error) throw new Error(`read stored hash failed: ${error.message}`);
      return data?.[0]?.source_hash ?? null;
    },

    writeLecture(courseId, lec, guard) {
      return writeLecture(db, courseId, lec, embed, guard);
    },

    deleteCaptionSource(sourceKey) {
      return deleteCaptionSource(db, sourceKey);
    },

    async refreshLectureCounts() {
      const counts = new Map<string, number>();
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db
          .from("tutor_sources")
          .select("tutor_course_id, status")
          .not("tutor_course_id", "is", null)
          .order("source_key")
          .range(from, from + PAGE - 1);
        if (error) throw new Error(`count lectures failed: ${error.message}`);
        for (const r of data ?? []) {
          const id = r.tutor_course_id as string;
          counts.set(id, (counts.get(id) ?? 0) + (r.status === "imported" ? 1 : 0));
        }
        if (!data || data.length < PAGE) break;
      }
      for (const [id, n] of counts) {
        const { error } = await db.from("tutor_courses").update({ lecture_count: n }).eq("id", id);
        if (error) throw new Error(`update lecture count failed: ${error.message}`);
      }
    },
  };
}
