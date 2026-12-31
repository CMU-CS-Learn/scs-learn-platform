import type { DriveAssignmentForMatch } from "@/lib/cogniterra/match-lessons";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { renderFile, uploadedPdfDraft, type BlockDraft } from "@/lib/ingest/render";
import { bookPagesPdf } from "@/lib/ingest/references";
import { escapeHtml } from "@/lib/ingest/text";
import { mergeClipsIntoCheckpoints } from "@/lib/ingest/checkpoint-lessons";
import { serializeCheckpoints } from "@/lib/lesson/checkpoints";
import {
  quizLessonCategory,
  type CoursePlan,
  type ExtractedQuestion,
  type ImportContext,
  type PlanAssessment,
  type PlanContentLesson,
  type PlanUnit,
  type SourceFile,
  type StagedFile,
} from "@/lib/ingest/types";
import { addAttachment } from "@/lib/instructor/data/attachments";
import { addLessonBlock, type LessonBlockPatch } from "@/lib/instructor/data/lesson-blocks";
import { addLessonFromImport, addUnitFromImport } from "@/lib/instructor/data/lessons";
import { addQuestion, addQuestionGroup, persistQuestionVariants } from "@/lib/instructor/data/questions";
import { createClient } from "@/lib/supabase/server";

// Publish: the only stage that writes course tables. Each unit is rendered
// first and created only if something in it survived, so a failed render
// never leaves an empty lesson or unit behind to clean up.

const VARIANT_CONCURRENCY = 3;

export type PublishResult = {
  unitIds: string[];
  lessonIds: string[];
  failedUnitTitles: string[];
  /** Scaffolded import only: instructor-named units that received no lessons. */
  emptyUnitTitles: string[];
  /** Graded work shown as a file, for Cogniterra wiring. */
  externalAssignments: DriveAssignmentForMatch[];
};

type PublishContext = {
  ctx: ImportContext;
  courseCode: string;
  plan: CoursePlan;
  stagedById: Map<string, StagedFile>;
  /** Every file seen this run, for sidebar links to duplicates. */
  filesById: Map<string, SourceFile>;
};

/** A content lesson ready to write: its rendered blocks, and the files to link in the sidebar. */
type RenderedLesson = { lesson: PlanContentLesson; drafts: BlockDraft[]; linkedFileIds: string[] };

async function renderContentLesson(p: PublishContext, lesson: PlanContentLesson): Promise<RenderedLesson> {
  const drafts: BlockDraft[] = [];
  const linkedFileIds: string[] = [];

  // The first video goes on top; a YouTube lecture fills in when there is none.
  const videoFile = lesson.videoFiles[0];
  const videoStaged = videoFile ? p.stagedById.get(videoFile.id) : undefined;
  if (videoStaged) {
    const draft = await renderFile(p.ctx, videoStaged);
    if (draft) drafts.push(draft);
    linkedFileIds.push(videoStaged.file.id);
  } else if (!videoFile && lesson.externalVideo) {
    drafts.push({
      block: {
        kind: "video",
        title: lesson.externalVideo.title || null,
        sourceDriveFileId: null,
        videoUrl: lesson.externalVideo.url,
        checkpointsJson: lesson.checkpoints?.length ? serializeCheckpoints(lesson.checkpoints) : null,
      },
    });
  }

  // Then each slide deck and notes file, shown as-is; nothing is re-summarized.
  for (const file of [...lesson.slideFiles, ...lesson.notesFiles]) {
    const staged = p.stagedById.get(file.id);
    if (!staged || staged.resolved.kind === "unsupported") continue;
    const draft = await renderFile(p.ctx, staged);
    if (draft) drafts.push(draft);
    linkedFileIds.push(file.id);
  }

  return { lesson, drafts, linkedFileIds };
}

/** A reading lesson's blocks: the chapter's pages as an inline PDF (a link if cutting them fails). */
async function readingDrafts(p: PublishContext, reading: NonNullable<PlanUnit["readings"]>[number], chapterTitle: string): Promise<BlockDraft[]> {
  const book = (p.ctx.references ?? []).find((b) => reading.url.startsWith(b.url));
  const [start, end] = reading.pages.split("-").map(Number);
  const pdf =
    book && start && end
      ? await bookPagesPdf(book, start, end)
          .then((bytes) => uploadedPdfDraft(`${book.url}#pages=${start}-${end}`, bytes, `${chapterTitle}.pdf`, chapterTitle))
          .catch((error: unknown) => {
            console.warn(`publish: couldn't cut "${chapterTitle}" from the book:`, error instanceof Error ? error.message : error);
            return null;
          })
      : null;
  // The chapter alone, so the lesson opens straight on it (no "Notes" tab holding one line).
  if (pdf) return [{ ...pdf, block: { ...pdf.block, title: `${chapterTitle} (book pages ${reading.pages})` } }];
  return [
    {
      block: {
        kind: "course_notes",
        title: null,
        sourceDriveFileId: null,
        bodyHtml: `<p>Read <a href="${escapeHtml(reading.url)}" target="_blank" rel="noreferrer">${escapeHtml(reading.label)}</a> (PDF pages ${escapeHtml(reading.pages)}).</p>`,
      },
    },
  ];
}

async function writeBlocks(lessonId: string, drafts: BlockDraft[]): Promise<void> {
  for (const [index, draft] of drafts.entries()) {
    const block = await addLessonBlock(lessonId, { ...draft.block, position: index + 1 } as LessonBlockPatch);
    if (draft.pdf) {
      await addAttachment(lessonId, {
        name: draft.pdf.name,
        url: draft.pdf.url,
        storagePath: draft.pdf.storagePath,
        contentType: "application/pdf",
        sizeBytes: draft.pdf.sizeBytes,
        lessonBlockId: block.id,
      });
    }
  }
}

/** Sidebar links to the originals of these files (in Drive, GitHub, on the site) and their duplicates. */
async function linkSourceFiles(p: PublishContext, lessonId: string, fileIds: string[]): Promise<void> {
  for (const fileId of fileIds) {
    for (const id of [fileId, ...(p.plan.duplicatesBySurvivorId.get(fileId) ?? [])]) {
      const file = p.filesById.get(id);
      if (!file?.url) continue;
      await addAttachment(lessonId, {
        name: file.name,
        url: file.url,
        storagePath: null,
        contentType: file.mimeType,
        sizeBytes: 0,
      });
    }
  }
}

async function writeQuestions(
  lessonId: string,
  { sourceRef, title, questions }: { sourceRef: string; title: string; questions: ExtractedQuestion[] }
): Promise<void> {
  const group = await addQuestionGroup(lessonId, {
    sourceDriveFileId: sourceRef,
    title,
    position: 1,
  });

  const created = [];
  for (const question of questions) {
    created.push(
      await addQuestion(group.id, {
        position: question.position,
        promptText: question.promptText,
        promptSource: "llm_transcribed",
        choices: question.choices,
        answerKey: question.answerKey,
        questionType: question.questionType,
        points: question.points,
        sourceSlideOrPageIndex: null,
        needsReview: question.needsReview,
      })
    );
  }

  await mapWithConcurrencyLimit(created, VARIANT_CONCURRENCY, (q) =>
    persistQuestionVariants(q.id, {
      promptText: q.promptText,
      questionType: q.questionType,
      choices: q.choices,
      answerKey: q.answerKey,
    })
  );

  await addLessonBlock(lessonId, {
    kind: "question_group",
    position: 1,
    title,
    sourceDriveFileId: sourceRef,
    questionGroupId: group.id,
  });
}

/** The unit template's overview: what the unit is for and what a learner will be able to do. */
function overviewHtml(unit: PlanUnit): string | null {
  const skills = unit.skills ?? [];
  if (!unit.summary && skills.length === 0) return null;
  return [
    unit.summary ? `<p>${escapeHtml(unit.summary)}</p>` : "",
    skills.length > 0 ? `<h3>You'll be able to</h3><ul>${skills.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}</ul>` : "",
  ].join("");
}

/** A generated question set as its own quiz lesson (practice or skill check). */
async function addGeneratedQuizLesson(
  unitId: string,
  position: number,
  { title, sourceRef, questions }: { title: string; sourceRef: string; questions: ExtractedQuestion[] }
): Promise<string> {
  const created = await addLessonFromImport(unitId, {
    title,
    type: "quiz",
    position,
    sourceDriveFileId: null,
    contentSource: "blocks",
  });
  await writeQuestions(created.id, { sourceRef, title, questions });
  return created.id;
}

async function publishUnit(
  p: PublishContext,
  unit: PlanUnit,
  existingUnit: { id: string; maxLessonPosition: number } | undefined,
  result: PublishResult
): Promise<void> {
  // Render before any write, so a unit whose files all fail never gets created.
  const rendered: RenderedLesson[] = [];
  for (const lesson of unit.lessons) {
    const r = await renderContentLesson(p, lesson);
    if (r.drafts.length > 0) rendered.push(r);
    else console.warn(`publish: dropping "${lesson.title}" - no content block could be built from its file(s)`);
  }
  const externalDrafts = new Map<PlanAssessment, BlockDraft | null>();
  for (const assessment of unit.assessments) {
    if (assessment.kind === "quiz") continue;
    const staged = p.stagedById.get(assessment.file.id);
    externalDrafts.set(
      assessment,
      staged && staged.resolved.kind !== "unsupported" ? await renderFile(p.ctx, staged) : null
    );
  }

  const overview = existingUnit ? null : overviewHtml(unit);
  const skillCheck = rendered.length > 0 ? (unit.skillCheck ?? []) : [];
  // A chapter a lesson already shows (its PDF came in as a source) gets no separate reading lesson.
  const readings = existingUnit ? [] : (unit.readings ?? []).filter((r) => !r.inLessons);
  const lessonCount = rendered.length + unit.assessments.length;
  if (lessonCount === 0 && !p.plan.scaffolded) {
    console.warn(`publish: skipping empty unit "${unit.title}"`);
    return;
  }

  const unitId = existingUnit?.id ?? (await addUnitFromImport(p.courseCode, unit.title, p.ctx.source.rootRef)).id;
  let position = existingUnit?.maxLessonPosition ?? 0;

  // Template order: overview, each lesson followed by its practice, skill check, graded work.
  if (overview && lessonCount > 0) {
    const created = await addLessonFromImport(unitId, {
      title: "Unit overview",
      type: "lesson",
      position: ++position,
      sourceDriveFileId: null,
      contentSource: "blocks",
    });
    await addLessonBlock(created.id, { kind: "course_notes", position: 1, title: null, sourceDriveFileId: null, bodyHtml: overview });
    result.lessonIds.push(created.id);
  }

  // Textbook chapters to read: the chapter's pages cut from the book and shown here, so students stay on the site.
  for (const reading of lessonCount > 0 ? readings : []) {
    const chapterTitle = reading.label.replace(/^.*?, (Chapter \d+)/, "$1");
    const created = await addLessonFromImport(unitId, {
      title: `Read: ${chapterTitle}`,
      type: "lesson",
      position: ++position,
      sourceDriveFileId: null,
      contentSource: "blocks",
    });
    await writeBlocks(created.id, await readingDrafts(p, reading, chapterTitle));
    result.lessonIds.push(created.id);
  }

  for (const { lesson, drafts, linkedFileIds } of rendered) {
    const primaryFile = lesson.videoFiles[0] ?? lesson.slideFiles[0] ?? lesson.notesFiles[0];
    const created = await addLessonFromImport(unitId, {
      title: lesson.title,
      type: "lesson",
      position: ++position,
      sourceDriveFileId: primaryFile?.id ?? null,
      contentSource: "blocks",
    });
    await writeBlocks(created.id, drafts);
    await linkSourceFiles(p, created.id, linkedFileIds);
    result.lessonIds.push(created.id);

    if (lesson.practice?.length) {
      result.lessonIds.push(
        await addGeneratedQuizLesson(unitId, ++position, {
          title: `Practice: ${lesson.title}`,
          sourceRef: `generated:practice:${primaryFile?.id ?? lesson.title}`,
          questions: lesson.practice,
        })
      );
    }
  }

  if (skillCheck.length > 0) {
    result.lessonIds.push(
      await addGeneratedQuizLesson(unitId, ++position, {
        title: `Skill check: ${unit.title}`,
        sourceRef: `generated:skill-check:${unitId}`,
        questions: skillCheck,
      })
    );
  }

  for (const assessment of unit.assessments) {
    const lessonPatch = {
      title: assessment.title,
      type: assessment.kind,
      position: ++position,
      sourceDriveFileId: assessment.file.id,
      contentSource: "blocks" as const,
      category: quizLessonCategory(assessment.category),
    };
    const created = await addLessonFromImport(unitId, lessonPatch).catch((error: unknown) => {
      // Before add-programming-lesson-type.sql is run the database only knows external lessons.
      if (assessment.kind !== "programming" || !/lessons_type_check/.test(String(error))) throw error;
      console.warn("publish: run supabase/migrations/add-programming-lesson-type.sql - saving a programming assignment as an external lesson for now");
      return addLessonFromImport(unitId, { ...lessonPatch, type: "external" });
    });
    if (assessment.kind === "quiz") {
      await writeQuestions(created.id, { sourceRef: assessment.file.id, title: assessment.title, questions: assessment.questions });
    } else {
      const draft = externalDrafts.get(assessment);
      if (draft) await writeBlocks(created.id, [draft]);
      // Cogniterra matching is for external activities; a programming assignment has its own submission box.
      if (assessment.kind === "external") result.externalAssignments.push({
        lessonId: created.id,
        title: assessment.title,
        topicSummary: assessment.topicSummary,
      });
    }
    // Quiz lessons show only questions in the main pane; the file is a sidebar link.
    await linkSourceFiles(p, created.id, [assessment.file.id]);
    result.lessonIds.push(created.id);
  }

  if (lessonCount === 0) {
    // Instructor-named: kept, and reported so they know it still needs content.
    result.emptyUnitTitles.push(unit.title);
    if (!existingUnit) result.unitIds.push(unitId);
    return;
  }
  result.unitIds.push(unitId);
}

/** Same-titled units already in the course, for a scaffolded import to fill in place. */
async function existingUnitsByTitle(courseId: string): Promise<Map<string, { id: string; maxLessonPosition: number }>> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("units").select("id, title, lessons(position)").eq("course_id", courseId);
  if (error) throw new Error(error.message);

  const byTitle = new Map<string, { id: string; maxLessonPosition: number }>();
  for (const row of data ?? []) {
    const key = (row.title as string).trim().toLowerCase();
    if (byTitle.has(key)) continue;
    const positions = ((row.lessons ?? []) as { position: number }[]).map((l) => l.position);
    byTitle.set(key, { id: row.id as string, maxLessonPosition: Math.max(0, ...positions) });
  }
  return byTitle;
}

export async function publishPlan(
  p: PublishContext & { courseId: string }
): Promise<PublishResult> {
  const result: PublishResult = {
    unitIds: [],
    lessonIds: [],
    failedUnitTitles: [],
    emptyUnitTitles: [],
    externalAssignments: [],
  };
  const existing = p.plan.scaffolded ? await existingUnitsByTitle(p.courseId) : new Map();
  // Each lecture's clips become one video that pauses for their practice questions.
  mergeClipsIntoCheckpoints(p.plan.units);

  for (const unit of p.plan.units) {
    // One unit's DB hiccup must not discard the rest of the course. Its files
    // were never recorded as imported, so re-running import retries them.
    try {
      await publishUnit(p, unit, existing.get(unit.title.trim().toLowerCase()), result);
    } catch (error) {
      console.error(
        `publish: unit "${unit.title}" failed, continuing (re-run import to retry it):`,
        error instanceof Error ? error.message : error
      );
      result.failedUnitTitles.push(unit.title);
    }
  }
  return result;
}
