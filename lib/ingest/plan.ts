import type {
  CoursePlan,
  PlanAssessment,
  PlanContentLesson,
  PlanUnit,
  SourceFile,
  StagedFile,
} from "@/lib/ingest/types";

// Pure plan transforms (no AI, no I/O): checks that turn the structure
// model's file-id answers into a valid CoursePlan. Kept free of runtime
// imports so plan.test.ts runs under plain node.

export function cleanFilenameTitle(name: string): string {
  return name.replace(/\.[a-zA-Z0-9]+$/, "").replace(/[_-]+/g, " ").trim();
}

export type Unclassified = { driveFileId: string; name: string; reason: string };
export type Duplicate = { driveFileId: string; duplicateOfDriveFileId: string; reason: string };

export type FileForModel = {
  driveFileId: string;
  fileName: string;
  mimeType: string;
  folderPathHint: string | null;
  title: string;
  category: string;
  type: "lesson" | "quiz";
  topicSummary: string | null;
  /** Recordings only: metadata the video team filed beside it. */
  lectureMetadata?: string;
};

export type Grouping = { units: { title: string; order: number; fileIds: string[] }[]; unclassified: Unclassified[] };

export type LessonPlan = {
  title: string;
  order: number;
  type: "lesson" | "quiz";
  /** Lecture recordings / docs whose purpose is a video link. */
  videoFileIds: string[];
  /** Notes and readings shown as lesson content. */
  contentFileIds: string[];
  /** Slide decks, lecture PDFs, supporting files. */
  fileTabFileIds: string[];
  /** Problem set first, then its answer key if separate. */
  quizFileIds: string[];
  /** Content lessons: which of the unit's skills this lesson teaches. */
  skills?: string[];
};

export type UnitLessons = {
  /** The unit overview (see unit-template.ts). */
  summary?: string;
  skills?: string[];
  lessons: LessonPlan[];
  unclassified: Unclassified[];
  duplicates: Duplicate[];
};

export type Classification = {
  units: { title: string; order: number; lessons: LessonPlan[]; summary?: string; skills?: string[] }[];
  unclassified: Unclassified[];
  duplicates: Duplicate[];
};

/**
 * Per-file unit numbers -> the grouping shape, keeping only known ids, valid
 * unit numbers and one home per file. A file the model skipped is reported
 * as unclassified rather than dropped silently.
 */
export function groupingFromOutlineAnswers(
  unitTitles: string[],
  files: { driveFileId: string; fileName: string }[],
  assignments: { driveFileId: string; unitNumber: number }[],
  unclassifiedIn: Unclassified[]
): Grouping {
  const known = new Set(files.map((f) => f.driveFileId));
  const units = unitTitles.map((title, i) => ({ title, order: i + 1, fileIds: [] as string[] }));
  const placed = new Set<string>();

  for (const { driveFileId, unitNumber } of assignments) {
    if (!known.has(driveFileId) || placed.has(driveFileId)) continue;
    if (!Number.isInteger(unitNumber) || unitNumber < 1 || unitNumber > units.length) continue;
    units[unitNumber - 1]!.fileIds.push(driveFileId);
    placed.add(driveFileId);
  }

  const unclassified: Unclassified[] = [];
  for (const item of unclassifiedIn) {
    if (!known.has(item.driveFileId) || placed.has(item.driveFileId)) continue;
    placed.add(item.driveFileId);
    unclassified.push(item);
  }
  for (const file of files) {
    if (placed.has(file.driveFileId)) continue;
    unclassified.push({
      driveFileId: file.driveFileId,
      name: file.fileName,
      reason: "Not assigned to any of the instructor's units.",
    });
  }
  return { units, unclassified };
}

const MIME_PRIORITY: Record<string, number> = {
  "application/pdf": 0,
  "application/vnd.google-apps.presentation": 1,
  "application/vnd.google-apps.document": 2,
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": 3,
};

/** Same basename in several formats (lec3.pdf, lec3.pptx) within a dedupeScope: keep the PDF-most one. */
export function duplicatesByBasename(files: SourceFile[]): Duplicate[] {
  const byBase = new Map<string, SourceFile[]>();
  for (const file of files) {
    const base = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().toLowerCase();
    // Only within one scope: every repo folder has its own README.md.
    const key = `${file.dedupeScope ?? ""}\u0000${base}`;
    byBase.set(key, [...(byBase.get(key) ?? []), file]);
  }
  const duplicates: Duplicate[] = [];
  for (const group of byBase.values()) {
    if (group.length < 2) continue;
    const [survivor, ...rest] = [...group].sort(
      (a, b) => (MIME_PRIORITY[a.mimeType] ?? 10) - (MIME_PRIORITY[b.mimeType] ?? 10) || a.name.localeCompare(b.name)
    );
    for (const dup of rest) {
      duplicates.push({ driveFileId: dup.id, duplicateOfDriveFileId: survivor!.id, reason: `Same content as "${survivor!.name}".` });
    }
  }
  return duplicates;
}

// "Final Review", "Course Review", "Cumulative Review"... but not "Midterm 1
// Review" or a per-topic "Recursion Review", which sort with their topic.
const FINAL_REVIEW_PATTERN =
  /\bfinal\b[\s\S]*\breview\b|\breview\b[\s\S]*\bfinal\b|\bcourse\s+review\b|\bcumulative\s+review\b|\bcomprehensive\s+review\b/i;

/** Course-wide review units go last, whatever order the AI gave them. */
export function moveFinalReviewUnitsToEnd(units: PlanUnit[]): PlanUnit[] {
  return [
    ...units.filter((u) => !FINAL_REVIEW_PATTERN.test(u.title)),
    ...units.filter((u) => FINAL_REVIEW_PATTERN.test(u.title)),
  ];
}

const MAX_OUTLINE_UNITS = 60;
const MAX_OUTLINE_TITLE_LENGTH = 200;

/**
 * Cleans an instructor's unit outline: trims, drops blanks and
 * case-insensitive repeats, caps length and count. Server actions are public
 * endpoints, so this never trusts the dialog.
 */
export function normalizeUnitOutline(outline: unknown): string[] {
  if (!Array.isArray(outline)) return [];
  const seen = new Set<string>();
  const titles: string[] = [];
  for (const raw of outline) {
    if (typeof raw !== "string") continue;
    const title = raw.trim().replace(/\s+/g, " ").slice(0, MAX_OUTLINE_TITLE_LENGTH);
    const key = title.toLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    titles.push(title);
    if (titles.length >= MAX_OUTLINE_UNITS) break;
  }
  return titles;
}

/**
 * The model's file-id answer -> a CoursePlan. Each file is used at most once;
 * unknown ids are dropped; extra quiz files (answer keys) are also linked as
 * sidebar files of their quiz.
 */
export function planFromClassification(
  classification: Classification,
  staged: StagedFile[],
  outline: string[]
): CoursePlan {
  const stagedById = new Map(staged.map((s) => [s.file.id, s]));
  const duplicates = [...classification.duplicates];
  const seenDuplicateIds = new Set(duplicates.map((d) => d.driveFileId));
  for (const dup of duplicatesByBasename(staged.map((s) => s.file))) {
    if (!seenDuplicateIds.has(dup.driveFileId)) {
      duplicates.push(dup);
      seenDuplicateIds.add(dup.driveFileId);
    }
  }

  const used = new Set(seenDuplicateIds);
  const take = (ids: string[]): StagedFile[] =>
    ids.flatMap((id) => {
      const entry = stagedById.get(id);
      if (!entry || used.has(id)) return [];
      used.add(id);
      return [entry];
    });

  const assessmentFrom = (title: string, files: StagedFile[]): PlanAssessment => {
    const [primary, ...extras] = files;
    for (const extra of extras) {
      duplicates.push({
        driveFileId: extra.file.id,
        duplicateOfDriveFileId: primary!.file.id,
        reason: `Additional file for quiz lesson "${title}".`,
      });
    }
    return {
      title,
      file: primary!.file,
      extraFiles: extras.map((e) => e.file),
      category: primary!.analysis.category,
      topicSummary: primary!.analysis.topicSummary,
      kind: "quiz",
      questions: [],
    };
  };

  const units: PlanUnit[] = [];
  for (const unit of [...classification.units].sort((a, b) => a.order - b.order)) {
    const skills = cleanSkills(unit.skills ?? []);
    const lessons: PlanContentLesson[] = [];
    const assessments: PlanAssessment[] = [];

    for (const lesson of [...unit.lessons].sort((a, b) => a.order - b.order)) {
      if (lesson.type === "quiz") {
        const quizFiles = take(lesson.quizFileIds);
        if (quizFiles.length > 0) {
          assessments.push(assessmentFrom(lesson.title || cleanFilenameTitle(quizFiles[0]!.file.name), quizFiles));
        }
        continue;
      }

      const videoFiles = take(lesson.videoFileIds).map((s) => s.file);
      const notesFiles = take(lesson.contentFileIds).map((s) => s.file);
      const slideFiles = take(lesson.fileTabFileIds).map((s) => s.file);
      // A quiz file mis-tagged onto a content lesson still becomes its own quiz.
      for (const stray of take(lesson.quizFileIds)) {
        assessments.push(assessmentFrom(cleanFilenameTitle(stray.file.name), [stray]));
      }
      const first = videoFiles[0] ?? slideFiles[0] ?? notesFiles[0];
      if (!first) continue;
      lessons.push({
        title: lesson.title || cleanFilenameTitle(first.name),
        order: lessons.length + 1,
        videoFiles,
        slideFiles,
        notesFiles,
        externalVideo: null,
        skills: matchSkills(lesson.skills ?? [], skills),
      });
    }

    // An instructor-named unit stays even when empty: a video or a later import may fill it.
    if (lessons.length > 0 || assessments.length > 0 || outline.length > 0) {
      units.push({ title: unit.title, summary: unit.summary?.trim() || undefined, skills, lessons, assessments });
    }
  }

  const duplicatesBySurvivorId = new Map<string, string[]>();
  for (const dup of duplicates) {
    duplicatesBySurvivorId.set(dup.duplicateOfDriveFileId, [
      ...(duplicatesBySurvivorId.get(dup.duplicateOfDriveFileId) ?? []),
      dup.driveFileId,
    ]);
  }

  return {
    units: outline.length > 0 ? alignToOutline(units, outline) : units,
    scaffolded: outline.length > 0,
    duplicatesBySurvivorId,
    unclassified: classification.unclassified.map((u) => ({ fileId: u.driveFileId, name: u.name, reason: u.reason })),
  };
}

/** Trimmed, non-empty, no case-insensitive repeats. */
export function cleanSkills(skills: string[]): string[] {
  const seen = new Set<string>();
  return skills
    .map((skill) => skill.trim().replace(/\s+/g, " "))
    .filter((skill) => {
      const key = skill.toLowerCase();
      if (!skill || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** A lesson's claimed skills, kept only when they are (case-insensitively) one of the unit's, in the unit's spelling. */
export function matchSkills(claimed: string[], unitSkills: string[]): string[] {
  const byKey = new Map(unitSkills.map((skill) => [skill.toLowerCase(), skill]));
  return cleanSkills(claimed).flatMap((skill) => byKey.get(skill.toLowerCase()) ?? []);
}

/** Every outline unit, in the instructor's order, even ones no file landed in. */
function alignToOutline(units: PlanUnit[], outline: string[]): PlanUnit[] {
  const byTitle = new Map(units.map((u) => [u.title.toLowerCase(), u]));
  return outline.map((title) => byTitle.get(title.toLowerCase()) ?? { title, lessons: [], assessments: [] });
}


/**
 * A programming assignment's handout is instructions, not a problem set, but
 * the structure step files it as a quiz because labs are graded, and the
 * assessments step would then invent questions from its steps. Mark it a
 * programming assignment instead: the handout plus the submission box. Only each code bundle's main
 * writeup counts, so a homework PDF that merely links a repo keeps its
 * questions.
 */
export function markProgrammingWriteups(
  plan: CoursePlan,
  writeupFileIds: Set<string>,
  /** Content-derived titles by file id, for handouts split out of a quiz. */
  titles: Map<string, string> = new Map()
): string[] {
  const marked: string[] = [];
  for (const unit of plan.units) {
    unit.assessments = unit.assessments.flatMap((assessment) => {
      if (assessment.kind === "quiz" && writeupFileIds.has(assessment.file.id)) {
        assessment.kind = "programming";
        marked.push(assessment.title);
        return [assessment];
      }
      // "hw1-prog.pdf" grouped with "hw1.pdf" as if it were its answer key: the
      // written part stays a quiz, the programming part becomes its own assignment.
      const split = assessment.extraFiles.filter((f) => writeupFileIds.has(f.id));
      if (split.length === 0 || assessment.kind === "programming") return [assessment];
      assessment.extraFiles = assessment.extraFiles.filter((f) => !writeupFileIds.has(f.id));
      const programming = split.map((file): PlanAssessment => {
        const title = titles.get(file.id) ?? `${assessment.title}: programming`;
        marked.push(title);
        return { ...assessment, title, file, extraFiles: [], kind: "programming", questions: [] };
      });
      return [assessment, ...programming];
    });
  }
  return marked;
}
