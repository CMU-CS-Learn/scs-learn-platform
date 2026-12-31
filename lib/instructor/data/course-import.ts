"use server";

import { revalidatePath } from "next/cache";
import { getServiceAccountEmail } from "@/lib/google/drive";
import { guessCourseCodeAndTitle } from "@/lib/google/parse-course-folder-name";
import { normalizeUnitOutline } from "@/lib/ingest/plan";
import { runImport, type ImportResult } from "@/lib/ingest/run";
import { openSources } from "@/lib/ingest/sources";
import type { SourcePart } from "@/lib/ingest/types";
import type { CogniterraSetupInput } from "@/lib/instructor/data/cogniterra";
import { requireCourseInstructor, requireInstructor } from "@/lib/instructor/data/current-instructor";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

// Server actions for importing course materials from any mix of Google Drive
// folders, GitHub repositories and course websites: the preview both import
// dialogs show, and the import itself. Auth, the per-course lock and cache
// revalidation live here; the pipeline is lib/ingest/run.ts.

/** A lock older than this (a crashed server process) is taken over, not waited on. */
const IMPORT_LOCK_STALE_MS = 30 * 60 * 1000;

/**
 * Claims the course's import lock with one conditional UPDATE, atomic in
 * Postgres. Needed because closing the dialog doesn't stop a running server
 * action, and two runs over one folder each create a full copy of the course.
 */
async function acquireImportLock(courseId: string): Promise<boolean> {
  const supabase = createServiceClient();
  const staleCutoff = new Date(Date.now() - IMPORT_LOCK_STALE_MS).toISOString();
  const { data, error } = await supabase
    .from("courses")
    .update({ import_lock_started_at: new Date().toISOString() })
    .eq("id", courseId)
    .or(`import_lock_started_at.is.null,import_lock_started_at.lt.${staleCutoff}`)
    .select("id");
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

async function releaseImportLock(courseId: string): Promise<void> {
  const supabase = createServiceClient();
  await supabase.from("courses").update({ import_lock_started_at: null }).eq("id", courseId);
}

/** Null when only GOOGLE_API_KEY is configured - "Anyone with the link" is then the only way to share a Drive folder. */
export async function getDriveShareEmail(): Promise<string | null> {
  await requireInstructor();
  return getServiceAccountEmail();
}

export type ImportPreview = {
  /** One per link, in the order given. */
  sources: SourcePart[];
  fileCount: number;
  /** Top-level folders that hold files - a starting point for a unit outline. */
  folderNames: string[];
  warnings: string[];
  /** For a new course: suggested from the sources' names. code is "" when none names one. */
  suggestedCode: string;
  suggestedTitle: string;
};

/** What the links lead to, before importing. Accepts the same links as the import. */
export async function previewImport(sourceLinks: string[]): Promise<ImportPreview> {
  await requireInstructor();
  const listing = await (await openSources(sourceLinks)).list();
  const sources = listing.parts ?? [];
  const { code, title } = guessCourseCodeAndTitle([...sources.map((s) => s.title), listing.summary]);
  return {
    sources,
    fileCount: listing.files.length,
    folderNames: listing.groupNames,
    warnings: listing.warnings,
    suggestedCode: code,
    suggestedTitle: title,
  };
}

export type CourseImportOptions = {
  /** Drive folders, GitHub repositories and/or course websites, imported as one course. */
  sourceLinks: string[];
  /** A YouTube playlist or channel whose videos are matched to lectures. */
  youtubeUrl?: string;
  /** A Drive folder of .srt/.vtt lecture transcripts for the playlist's lectures. */
  transcriptsUrl?: string;
  /** Reference PDFs (a textbook): not lessons; homework that names its exercises pulls them in. */
  referenceLinks?: string[];
  cogniterra?: CogniterraSetupInput;
  /**
   * Scaffolded import: the instructor's own unit names, in order. AI only
   * sorts files into these units; a unit whose title matches an existing
   * one in the course is filled in place, not duplicated.
   */
  unitOutline?: string[];
};

export async function runCourseImport(courseCode: string, options: CourseImportOptions): Promise<ImportResult> {
  await requireCourseInstructor(courseCode);
  const supabase = await createClient();
  const { data: course, error } = await supabase.from("courses").select("id").eq("code", courseCode).single();
  if (error || !course) throw new Error("Unknown courseware code");

  if (!(await acquireImportLock(course.id))) {
    throw new Error(
      "An import is already running for this courseware. Wait for it to finish before starting another. If it has been stuck for more than 30 minutes, try again. The lock clears itself."
    );
  }

  try {
    return await runImport({
      courseCode,
      sourceLinks: options.sourceLinks,
      youtubeUrl: options.youtubeUrl?.trim() || null,
      transcriptsUrl: options.transcriptsUrl?.trim() || null,
      referenceLinks: (options.referenceLinks ?? []).map((l) => l.trim()).filter(Boolean),
      outline: normalizeUnitOutline(options.unitOutline),
      cogniterra: options.cogniterra,
    });
  } finally {
    await releaseImportLock(course.id);
    revalidatePath(`/instructor/${courseCode}`, "layout");
  }
}
