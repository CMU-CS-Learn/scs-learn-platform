export type LessonType = "lesson" | "quiz" | "external" | "programming";

import type { QuestionChoices, QuestionType } from "@/lib/quiz/types";
import type { QuestionVariant } from "@/lib/quiz/variants";
import type { VideoCheckpoint } from "@/lib/lesson/checkpoints";

export type StudentQuestion = {
  id: string;
  promptText: string;
  choices: QuestionChoices;
  /** Used client-side for instant grading — never shown until the learner submits. */
  answerKey: string | null;
  questionType: QuestionType;
  /** Weight toward the quiz's 100-point total — see supabase/migrations/add-question-points.sql. */
  points: number;
  /** Full rotation pool (length 10) when generated; empty/absent = no rotation. */
  variants?: QuestionVariant[];
};

export type StudentLessonBlock = {
  id: string;
  kind: "slide_file" | "video" | "question_group" | "course_notes";
  title: string | null;
  renderMode: "pdf_embed" | "slide_card_images" | "slide_rendered_images" | null;
  bodyHtml: string | null;
  renderedImageUrls: string[] | null;
  pdfUrl: string | null;
  videoUrl: string | null;
  /** Video blocks only: ungraded questions the video pauses for. */
  checkpoints: VideoCheckpoint[] | null;
  questions: StudentQuestion[] | null;
};

/** Cogniterra LTI activity linked to this lesson — see lib/lti/tools.ts. */
export type LtiStatus = {
  linkId: string;
  title: string;
  pointsPossible: number;
  score: number | null;
  reportedAt: string | null;
  /** Direct (non-LTI) browsable URL for the same activity - see cogniterraLessonUrl. Fallback link shown alongside the LTI iframe since Cogniterra's LTI deep-link doesn't reliably land on the right lesson. */
  directUrl: string | null;
};

/** A pulled Autolab score for the current stub learner, joined onto its lesson — see lib/autolab/grades.ts for the sync side. */
export type AutolabStatus = {
  title: string;
  pointsPossible: number;
  courseName: string;
  assessmentName: string;
  embedInIframe: boolean;
  score: number | null;
  noSubmission: boolean;
  syncedAt: string | null;
};

/**
 * A programming assignment attached to a lesson (captured by the course
 * import; see lib/programming/types.ts). Only what a student may see: no
 * grader files, solutions or storage paths.
 */
export type ProgrammingAssignmentStatus = {
  id: string;
  title: string;
  language: string | null;
  submission: {
    files: { path: string; required: boolean }[];
    acceptedExtensions: string[];
    maxBytes: number;
    maxSubmissions: number | null;
    isLinkSubmission: boolean;
  };
  points: number | null;
  scoreCategories: { name: string; maxScore: number | null }[];
  hasStarterFiles: boolean;
  /** False until the grading engine exists: the submit box shows but doesn't send. */
  acceptingSubmissions: boolean;
};

/** Saved in-app quiz attempt for the current learner. */
export type QuizSubmissionStatus = {
  submittedAt: string;
  correctCount: number;
  gradableCount: number;
  scorePercent: number;
  responses: Record<string, string>;
  /** Active quiz version index (0–9 when variants exist). */
  variantIndex: number;
  /** Per-question grading — fraction 0..1 (partial credit for free_response) plus any LLM feedback. */
  scores: Record<string, { fraction: number; feedback: string | null; feedbackRating?: "up" | "down" | null }>;
};

export type StudentLesson = {
  id: string;
  code: string;
  title: string;
  type: LessonType;
  contentHtml: string;
  contentSource: "html" | "blocks";
  blocks: StudentLessonBlock[];
  autolab: AutolabStatus | null;
  lti: LtiStatus | null;
  programming: ProgrammingAssignmentStatus | null;
  quizSubmission: QuizSubmissionStatus | null;
  /** Minimum score (%) required to mark this quiz complete; only applies to quizzes. */
  quizCompletionThreshold: number;
  /** Whether the instructor has enabled showing free_response (AI-graded) reference answers to students after submitting; off by default. */
  showReferenceAnswers: boolean;
  /** ISO timestamp when the learner marked this lesson complete; null if not complete. */
  completedAt: string | null;
  /** Signed-out preview only: content withheld until the visitor signs in. */
  locked?: boolean;
  /** Set on locked lessons (whose blocks are withheld) so the outline can still say "Video". */
  hasVideo?: boolean;
};

export type StudentUnit = {
  id: string;
  code: string;
  title: string;
  lessons: StudentLesson[];
};

export type StudentCourse = {
  code: string;
  title: string;
  department: string;
  track: string;
  units: StudentUnit[];
};

export type StudentCourseSummary = {
  code: string;
  title: string;
  department: string;
  track: string;
  unitCount: number;
  contentLessonCount: number;
  quizLessonCount: number;
  completedLessonCount: number;
  totalLessonCount: number;
  percentComplete: number;
  /** First incomplete published lesson in course order; null if none. */
  resumeLessonId: string | null;
  resumeLessonCode: string | null;
  resumeLessonTitle: string | null;
  resumeLessonType: LessonType | null;
  /** 0-based index into `units` of the resume lesson's unit. */
  resumeUnitIndex: number | null;
  units: { code: string; title: string; done: number; total: number }[];
  /** When each of this learner's completions in the course happened (for the streak). */
  completionDates: string[];
};

