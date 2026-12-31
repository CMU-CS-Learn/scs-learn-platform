import type { drive_v3 } from "googleapis";
import type JSZip from "jszip";
import type { TextBlock } from "@/lib/ingest/text";
import type { ReferenceBook } from "@/lib/ingest/references";
import type { Cue } from "@/lib/ingest/transcripts";
import type { VideoCheckpoint } from "@/lib/lesson/checkpoints";
import type { QuestionChoices, QuestionType } from "@/lib/quiz/types";

// Shapes passed between ingestion stages. The pipeline runs
//   sources -> normalize -> classify -> structure -> videos -> assessments -> publish
// and only publish writes to the course tables. Everything before it builds a
// CoursePlan, which is what a future preview/approve screen will show.

/** One file from a source, in the same shape whatever the source was. */
export type SourceFile = {
  /**
   * Stable across re-imports (a sourceRef): a Drive file id as-is, else
   * "github:owner/repo:path", "web:<url>" or "youtube:<videoId>". Stored in
   * the source_drive_file_id columns, which is how re-imports skip it.
   */
  id: string;
  name: string;
  mimeType: string;
  /** Where an instructor or student can open the original. */
  url: string | null;
  /** Folders (or the page a link sat on) outermost first. A weak grouping hint, never a boundary. */
  folderPath: string[];
  /**
   * Same-named files are only treated as format duplicates (lec3.pdf vs
   * lec3.pptx) within one scope. Undefined = the whole source (Drive), a
   * directory for a repo, so every folder's README.md isn't "the same file".
   */
  dedupeScope?: string;
  /**
   * Recordings only: "key: value" lines from a metadata .json in the same
   * folder (lecture number, title, date...). Read instead of the video itself.
   */
  metadata?: string;
  /** The title that metadata gives, when it has one. */
  metadataTitle?: string;
};

/** Formats a source can hand a file over in. */
export type FetchFormat =
  /** The file's own bytes. Null for files with no bytes of their own (Google-native docs). */
  | "original"
  /** A PDF: the file itself if it is one, or an export (Google Docs/Slides). */
  | "pdf"
  /** An Office Open XML zip: a .pptx/.docx itself, or an export. */
  | "ooxml"
  /** Plain text: an export of a Google Doc. */
  | "text";

export type SourceListing = {
  /** The source's own name: folder name, repository name, site title. Used to name a new course. */
  title: string;
  /** A line describing it when the source has one (a repository description). */
  summary: string | null;
  files: SourceFile[];
  /** Top-level folder names that hold files: suggestions for a unit outline. */
  groupNames: string[];
  /** Anything the instructor should know, e.g. a listing that hit a size cap. */
  warnings: string[];
  /** Programming-assignment material: starter code, graders, solutions. Never lessons. */
  code: CodeBundle[];
  /** Set by openSources: one entry per link, in the order given. */
  parts?: SourcePart[];
};

/**
 * Code that may belong to a programming assignment: a repository a handout
 * links to, a folder of code in an imported repository, or an archive (an
 * Autolab export, a Gradescope autograder zip). The programming step decides
 * what it is and stores it privately; students never see it as a lesson.
 */
export type CodeBundle = {
  /** Its sourceRef: "github-repo:owner/repo[:path]", or an archive's file id. */
  id: string;
  name: string;
  /** Where a person can look at it. */
  url: string;
  kind: "repository" | "folder" | "archive" | "file";
  /** Files that link to it or sit beside it: its writeup is usually one of these. */
  writeupFileIds: string[];
  /** Where it was found, e.g. the handout line that links it. */
  context: string;
  /** For repositories: tells a lab's starter repo from a library the handout mentions. */
  repo?: { description: string | null; stars: number; sizeKb: number; fork: boolean; commitSha: string | null };
  /** The bundle as one archive. Null on failure. */
  download(): Promise<{ bytes: Buffer; fileName: string } | null>;
};

/** What one of several imported links contributed. */
export type SourcePart = {
  kind: "drive" | "github" | "web";
  title: string;
  /** Files first found through this link (a file reachable from two links counts once). */
  fileCount: number;
};

/**
 * A source adapter: where course material comes from. Adapters only list and
 * fetch; every later stage works on SourceFiles and bytes, whatever the source.
 */
export interface Source {
  /** "mixed": several links imported together (see combineSources). */
  kind: "drive" | "github" | "web" | "mixed";
  /** Recorded on created units as their source. */
  rootRef: string;
  /** Names the source in AI prompts: "the Drive folder", "the course website". */
  description: string;
  list(): Promise<SourceListing>;
  /** Null when the file isn't available in that format, or on failure. */
  fetch(file: SourceFile, format: FetchFormat): Promise<Buffer | null>;
  /** Drive only: the Drive client, for rendering Google Slides through Google. */
  drive?: drive_v3.Drive;
}

/** Shared, read-only context for one import run. */
export type ImportContext = {
  course: { title: string; department: string };
  source: Source;
  /** Reference books (a course textbook): pages a problem set points at are fetched from these. */
  references?: ReferenceBook[];
};

// ---------------------------------------------------------------- normalize

export type SlideText = { index: number; texts: string[]; imagePaths: string[] };

/** What a file turned into: something renderable plus text the AI steps can read. */
export type ResolvedFile =
  | { kind: "video"; videoUrl: string }
  | { kind: "google_slides" }
  | { kind: "pdf"; pdfBase64: string }
  | { kind: "pptx"; slides: SlideText[]; zip: JSZip }
  | { kind: "document_text"; blocks: TextBlock[] }
  | { kind: "unsupported" };

// ---------------------------------------------------------------- classify

export type FileCategory =
  | "lecture"
  | "slides"
  | "assignment"
  | "homework"
  | "practice_problems"
  | "reading"
  | "reference"
  | "administrative"
  | "other";

export type FileAnalysis = {
  title: string;
  category: FileCategory;
  topicSummary: string;
  /** False for junk: garbled exports, placeholder data, unrelated admin docs. */
  isCourseContent: boolean;
  /** Empty when isCourseContent is true. */
  notCourseContentReason: string;
};

/** A file after normalize + classify. */
export type StagedFile = { file: SourceFile; resolved: ResolvedFile; analysis: FileAnalysis };

export function isGradedCategory(category: FileCategory): boolean {
  return category === "assignment" || category === "homework" || category === "practice_problems";
}

/**
 * The lesson-level label for graded work. "practice_problems" reads to an
 * instructor as recurring practice, so it shares the "homework" label.
 */
export function quizLessonCategory(category: FileCategory): "assignment" | "homework" | null {
  if (category === "assignment") return "assignment";
  if (category === "homework" || category === "practice_problems") return "homework";
  return null;
}

// ---------------------------------------------------------------- the plan

/** A content lesson: an optional video, then slide decks and notes. */
export type PlanContentLesson = {
  title: string;
  /** Sort key used only when ordering video-only lessons in a new unit. */
  order: number;
  videoFiles: SourceFile[];
  slideFiles: SourceFile[];
  notesFiles: SourceFile[];
  /** A YouTube lecture placed here when the lesson has no video file. */
  externalVideo: { url: string; title: string } | null;
  /** Unit skills this lesson teaches (exact strings from PlanUnit.skills). */
  skills?: string[];
  /** Ungraded check-your-understanding questions shown right after the lesson. */
  practice?: GeneratedQuestion[];
  /** The lecture's transcript, matched to externalVideo, before the lecture is cut into clips. */
  transcript?: { cues: Cue[]; fileName: string; firstCut: boolean };
  /** Set when this lesson is one clip of a longer lecture video. */
  clip?: { startSec: number; endSec: number; keyIdea: string; lectureTitle: string; firstCut: boolean };
  /** What is said in this lesson's clip: the text practice questions are written from. */
  transcriptText?: string;
  /** A whole lecture (or a unit's share of it) played as one video that pauses for questions after each clip. */
  checkpoints?: VideoCheckpoint[];
};

/** A question the importer wrote (practice, skill check), not one found in a source file. */
export type GeneratedQuestion = ExtractedQuestion & {
  /** The unit skill it checks. */
  skill: string | null;
  /** Skill check only: reviews an earlier unit. */
  review: boolean;
};

export type ExtractedQuestion = {
  position: number;
  promptText: string;
  questionType: QuestionType;
  choices: QuestionChoices;
  answerKey: string | null;
  /** Share of the quiz's 100-point total. */
  points: number;
  needsReview: boolean;
};

/**
 * A graded item. Starts as "quiz"; the assessments step either fills in its
 * questions or, when none could be extracted, turns graded work into an
 * "external" lesson (the file itself, shown as-is) or drops it.
 */
export type PlanAssessment = {
  title: string;
  /** The problem set itself. */
  file: SourceFile;
  /** Grouped files, usually the answer key, fed to extraction alongside it. */
  extraFiles: SourceFile[];
  category: FileCategory;
  topicSummary: string;
  /** "programming": a code assignment's handout (see markProgrammingWriteups). */
  kind: "quiz" | "external" | "programming";
  questions: ExtractedQuestion[];
  /** A homework the course site lists as textbook exercises ("[HW 2: Events] 2.7, 2.9 ..."). */
  listing?: { line: string; exercises: string[] };
};

export type PlanUnit = {
  title: string;
  /** Overview: one or two sentences on what the unit is for. */
  summary?: string;
  /** 2-5 "you'll be able to" statements (see unit-template.ts). */
  skills?: string[];
  lessons: PlanContentLesson[];
  /** Generated questions across the unit, between the lessons and the graded work. */
  skillCheck?: GeneratedQuestion[];
  /** The unit's capstones: placed after the skill check. */
  assessments: PlanAssessment[];
  /** Textbook chapters to read for this unit, linked on the book's own site. */
  /** `inLessons`: a lesson already shows this chapter's PDF, so no separate reading lesson is published. */
  readings?: { label: string; url: string; chapter: number; pages: string; inLessons?: boolean }[];
};

export type CoursePlan = {
  units: PlanUnit[];
  /** True when the instructor named the units: their names and order are fixed. */
  scaffolded: boolean;
  /** survivor file id -> ids of other copies (e.g. a .pptx of a kept PDF), linked in the sidebar. */
  duplicatesBySurvivorId: Map<string, string[]>;
  unclassified: { fileId: string; name: string; reason: string }[];
};
