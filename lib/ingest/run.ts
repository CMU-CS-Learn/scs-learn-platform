import { extractYoutubeVideoId } from "@/lib/google/youtube";
import { prepareAssessments } from "@/lib/ingest/assessments";
import { classifyFiles } from "@/lib/ingest/classify";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { blocksAsText, resolveFile } from "@/lib/ingest/normalize";
import { addPracticeAndSkillChecks } from "@/lib/ingest/practice";
import { publishPlan } from "@/lib/ingest/publish";
import { importProgrammingAssignments, type ProgrammingImportResult } from "@/lib/ingest/programming";
import { openSources } from "@/lib/ingest/sources";
import { moveFinalReviewUnitsToEnd, markProgrammingWriteups } from "@/lib/ingest/plan";
import { buildCoursePlan } from "@/lib/ingest/structure";
import type { ImportContext, SourceFile } from "@/lib/ingest/types";
import { clipLecturesWithTranscripts } from "@/lib/ingest/segments";
import { checkUnit, describeFlags } from "@/lib/ingest/unit-template";
import { addYoutubeVideosToPlan } from "@/lib/ingest/videos";
import { addChapterReadings, addHomeworkFromListings, loadReferenceBooks } from "@/lib/ingest/references";
import { findHomeworkListings } from "@/lib/ingest/reference-index";
import {
  getCogniterraCourseConfig,
  saveCogniterraCourseConfig,
  syncCogniterraAssignments,
  wireExternalLessonsToCogniterra,
  type CogniterraSetupInput,
} from "@/lib/instructor/data/cogniterra";
import { createClient } from "@/lib/supabase/server";

// The import pipeline, start to finish:
//   sources -> normalize -> classify -> structure -> videos -> assessments
//     -> practice -> unit checks -> publish
// Everything before publish only builds a CoursePlan in memory. Units follow
// the learner-first template in unit-template.ts.

/** Sources rate-limit (Drive per user), and a course can hold 1000+ files. */
const DRIVE_CONCURRENCY = 8;

export type ImportRequest = {
  courseCode: string;
  /** Drive folders, GitHub repositories and/or course websites, imported as one course. */
  sourceLinks: string[];
  youtubeUrl: string | null;
  /** A Drive folder of .srt/.vtt lecture transcripts: lectures are cut into short clips. */
  transcriptsUrl?: string | null;
  /** Reference books (a textbook PDF link): never lessons; homework pulls the exercises it names. */
  referenceLinks?: string[];
  /** Instructor's unit names, in order (already normalized). Empty = AI decides units. */
  outline: string[];
  cogniterra?: CogniterraSetupInput;
};

export type ImportResult = {
  unitIds: string[];
  lessonIds: string[];
  youtubePlaylistWarning?: string | null;
  cogniterraWired: number;
  skippedAlreadyImportedCount: number;
  failedUnitTitles: string[];
  /** Scaffolded import only: instructor-named units that received no lessons. */
  emptyUnitTitles?: string[];
  /** From the source adapter, e.g. "only the first 40 pages were read". */
  sourceWarnings?: string[];
  /** Programming assignments stored privately this run (starter code, graders), and any problems. */
  programming?: ProgrammingImportResult;
  /** One line per unit that misses the unit template, for a TA to fix. */
  unitChecks?: string[];
  /** Transcripts that matched no video, lectures left whole, first-cut timing. */
  transcriptWarnings?: string[];
};

/**
 * Dev switch: build the course from folder layout and filenames only, with
 * zero Claude calls, to exercise the publish path for free. Never set it for
 * a real course.
 */
function skipAi(): boolean {
  return process.env.DRIVE_IMPORT_SKIP_AI === "1";
}

/**
 * Every source file and YouTube video this course already has, so re-running
 * an import over the same folder/playlist adds only what is new instead of
 * duplicating whole units.
 */
async function alreadyImported(courseId: string): Promise<{ sourceRefs: Set<string>; youtubeVideoIds: Set<string> }> {
  const supabase = await createClient();
  const sourceRefs = new Set<string>();
  const youtubeVideoIds = new Set<string>();

  const { data: units } = await supabase.from("units").select("id").eq("course_id", courseId);
  const unitIds = (units ?? []).map((u) => u.id as string);
  if (unitIds.length === 0) return { sourceRefs, youtubeVideoIds };

  const { data: lessons } = await supabase.from("lessons").select("id, source_drive_file_id").in("unit_id", unitIds);
  for (const lesson of lessons ?? []) {
    if (lesson.source_drive_file_id) sourceRefs.add(lesson.source_drive_file_id as string);
  }
  const lessonIds = (lessons ?? []).map((l) => l.id as string);
  if (lessonIds.length === 0) return { sourceRefs, youtubeVideoIds };

  const [{ data: blocks }, { data: groups }] = await Promise.all([
    supabase.from("lesson_blocks").select("source_drive_file_id, video_url").in("lesson_id", lessonIds),
    supabase.from("question_groups").select("source_drive_file_id").in("lesson_id", lessonIds),
  ]);
  for (const block of blocks ?? []) {
    if (block.source_drive_file_id) sourceRefs.add(block.source_drive_file_id as string);
    const videoId = block.video_url ? extractYoutubeVideoId(block.video_url as string) : null;
    if (videoId) youtubeVideoIds.add(videoId);
  }
  for (const group of groups ?? []) {
    if (group.source_drive_file_id) sourceRefs.add(group.source_drive_file_id as string);
  }
  return { sourceRefs, youtubeVideoIds };
}

async function saveCogniterraConfigIfGiven(courseCode: string, input: CogniterraSetupInput | undefined): Promise<void> {
  if (!input?.cogniterraCourseId || !input.consumerKey) return;
  // A missing secret is fine only when a config (with its secret) already exists.
  if (!input.sharedSecret && (await getCogniterraCourseConfig(courseCode)) === null) return;
  await saveCogniterraCourseConfig(courseCode, input);
}

async function wireCogniterra(
  courseCode: string,
  externalAssignments: Parameters<typeof wireExternalLessonsToCogniterra>[1]
): Promise<number> {
  const { wired } = await wireExternalLessonsToCogniterra(courseCode, externalAssignments);
  if (wired > 0) console.log(`import: wired ${wired} external lesson(s) to Cogniterra`);
  else if (externalAssignments.length > 0) {
    console.warn(`import: ${externalAssignments.length} external assignment(s) but none wired to Cogniterra (is cogniterra config saved?)`);
  }

  // Then give Cogniterra assignments with no Drive file at all a lesson by
  // topic. After the wiring above, so none gets a second lesson.
  try {
    const { placed, warning } = await syncCogniterraAssignments(courseCode);
    if (placed > 0) console.log(`import: placed ${placed} Cogniterra assignment(s) with no Drive file`);
    if (warning) console.warn(`import: syncCogniterraAssignments warning: ${warning}`);
    return wired + placed;
  } catch (error) {
    console.warn("import: syncCogniterraAssignments failed:", error instanceof Error ? error.message : error);
    return wired;
  }
}

/** A PDF of a whole textbook, by its name ("HarcholBalterWholeBook.pdf", "textbook.pdf", "full-book.pdf"). */
function isWholeBookPdf(file: SourceFile): boolean {
  const isPdf = file.mimeType === "application/pdf" || /\.pdf$/i.test(file.name);
  return isPdf && /(whole|full|complete|entire)[\s_-]*book|text[\s_-]?book/i.test(file.name.replace(/\.pdf$/i, ""));
}

export async function runImport(request: ImportRequest): Promise<ImportResult> {
  const noAi = skipAi();
  if (noAi) {
    console.warn("import: DRIVE_IMPORT_SKIP_AI=1 - building from folder layout and filenames only. No Claude calls, no quizzes, no video placement.");
  }

  const supabase = await createClient();
  const { data: course, error: courseError } = await supabase
    .from("courses")
    .select("id, code, title, department")
    .eq("code", request.courseCode)
    .single();
  if (courseError || !course) throw new Error("Unknown courseware code");

  await saveCogniterraConfigIfGiven(request.courseCode, request.cogniterra);

  // 1. Sources: every file the link leads to, minus what this course already has.
  const source = await openSources(request.sourceLinks);
  const ctx: ImportContext = { course: { title: course.title, department: course.department }, source };
  const listing = await source.list();
  // Reference books: the instructor's links, or else a whole-textbook PDF the sources lead to.
  const bookFiles = request.referenceLinks?.length ? [] : listing.files.filter(isWholeBookPdf);
  const referenceLinks = request.referenceLinks?.length ? request.referenceLinks : bookFiles.flatMap((f) => (f.url ? [f.url] : []));
  if (bookFiles.length > 0) console.log(`import: using ${bookFiles.map((f) => `"${f.name}"`).join(", ")} from the sources as reference material`);
  const references = referenceLinks.length > 0 && !noAi ? await loadReferenceBooks(referenceLinks) : { books: [], warnings: [] as string[] };
  ctx.references = references.books;
  listing.warnings.push(...references.warnings);
  // A book used as a reference is never also a lesson.
  if (references.books.length > 0 && bookFiles.length > 0) listing.files = listing.files.filter((f) => !bookFiles.includes(f));
  for (const warning of listing.warnings) console.warn(`import: ${warning}`);
  const filesById = new Map<string, SourceFile>(listing.files.map((f) => [f.id, f]));

  const already = await alreadyImported(course.id);
  const newFiles = listing.files.filter((f) => !already.sourceRefs.has(f.id));
  const skippedAlreadyImportedCount = listing.files.length - newFiles.length;
  if (skippedAlreadyImportedCount > 0) {
    console.log(`import: skipping ${skippedAlreadyImportedCount} file(s) already imported into "${request.courseCode}"`);
  }

  // 2. Normalize, 3. classify.
  const resolved = await mapWithConcurrencyLimit(newFiles, DRIVE_CONCURRENCY, async (file) => ({
    file,
    resolved: await resolveFile(ctx, file),
  }));
  const { kept, excluded } = await classifyFiles(ctx, resolved, { skipAi: noAi });
  for (const { file, reason } of excluded) console.log(`import: excluding "${file.name}" - not course content (${reason})`);

  // A folder with nothing usable is a dead end only when no playlist or
  // outline can build the course instead.
  if (kept.length === 0 && !request.youtubeUrl && request.outline.length === 0) {
    const programming = await importProgrammingAssignments({ ctx, courseId: course.id, bundles: listing.code, filesById, stagedById: new Map(), skipAi: noAi });
    return {
      programming,
      unitIds: [],
      lessonIds: [],
      youtubePlaylistWarning: null,
      cogniterraWired: 0,
      skippedAlreadyImportedCount,
      failedUnitTitles: [],
      sourceWarnings: listing.warnings,
    };
  }

  // 4. Structure, 5. videos.
  const plan = await buildCoursePlan(ctx, kept, { outline: request.outline, skipAi: noAi });
  const youtubePlaylistWarning = request.youtubeUrl
    ? await addYoutubeVideosToPlan(ctx, plan, request.youtubeUrl, {
        // Also skip videos the source itself linked (a course site's YouTube links).
        alreadyPlacedVideoIds: new Set([
          ...already.youtubeVideoIds,
          ...kept.filter((s) => s.file.id.startsWith("youtube:")).map((s) => s.file.id.slice("youtube:".length)),
        ]),
        skipAi: noAi,
      })
    : null;
  // Lab handouts paired with code are instructions, not quizzes.
  const mainWriteups = new Set(listing.code.map((bundle) => bundle.writeupFileIds[0]).filter((id): id is string => Boolean(id)));
  const titles = new Map(kept.map((s) => [s.file.id, s.analysis.title]));
  for (const title of markProgrammingWriteups(plan, mainWriteups, titles)) console.log(`import: "${title}" is a programming handout - an assignment, not a quiz`);
  // A course-wide review goes last whatever the AI said; an instructor's own order is kept.
  if (!plan.scaffolded) plan.units = moveFinalReviewUnitsToEnd(plan.units);
  // Lectures with transcripts become short clips; units that got too big split.
  const transcriptWarnings =
    request.transcriptsUrl && !noAi
      ? await clipLecturesWithTranscripts(ctx, plan, request.transcriptsUrl, request.courseCode).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          console.error("import: transcripts step failed, lectures stay whole:", message);
          return [`Couldn't use the transcripts: ${message}`];
        })
      : request.youtubeUrl && !noAi
        ? ["No transcripts folder was given, so lectures were kept as whole videos with no practice questions. Add the folder of .srt/.vtt files to cut them into short clips."]
        : [];
  for (const warning of transcriptWarnings) console.warn(`import: ${warning}`);
  for (const item of plan.unclassified) console.log(`import: unclassified "${item.name}" (${item.fileId}): ${item.reason}`);

  // Each unit's textbook chapters, linked from its overview.
  if (references.books.length === 0) {
    const listed = resolved.filter((r) => r.resolved.kind === "document_text" && findHomeworkListings(blocksAsText(r.resolved.blocks).join("\n")).length > 0);
    if (listed.length > 0) {
      listing.warnings.push(`"${listed[0]!.file.name}" lists homework as textbook exercises, but no textbook was given. Add the book's PDF link under Reference materials to turn those into homework.`);
    }
  } else {
    await addChapterReadings(plan, references.books);
    // Homework the course page lists as textbook exercises ("[HW 2: Events] 2.7, 2.9 ...").
    for (const line of addHomeworkFromListings(plan, resolved, references.books)) console.log(`import: homework from the course page - ${line}`);
  }

  // 6. Assessments, 7. publish.
  const stagedById = new Map(kept.map((s) => [s.file.id, s]));
  await prepareAssessments(ctx, plan, stagedById);
  if (!noAi) await addPracticeAndSkillChecks(ctx, plan, stagedById);
  const unitChecks = describeFlags(plan.units.map((unit, i) => ({ title: unit.title, flags: checkUnit(unit, i) })));
  for (const line of unitChecks) console.log(`import: unit check - ${line}`);
  const published = await publishPlan({ ctx, courseCode: request.courseCode, courseId: course.id, plan, stagedById, filesById });

  // 8. Programming assignments: after publish, so each can point at its writeup's lesson.
  const programming = await importProgrammingAssignments({ ctx, courseId: course.id, bundles: listing.code, filesById, stagedById, skipAi: noAi });
  for (const warning of programming.warnings) console.warn(`import: ${warning}`);

  return {
    unitIds: published.unitIds,
    lessonIds: published.lessonIds,
    youtubePlaylistWarning,
    cogniterraWired: await wireCogniterra(request.courseCode, published.externalAssignments),
    skippedAlreadyImportedCount,
    failedUnitTitles: published.failedUnitTitles,
    emptyUnitTitles: published.emptyUnitTitles,
    sourceWarnings: listing.warnings,
    programming,
    unitChecks,
    transcriptWarnings,
  };
}
