// The contract between the course import (which fills these in) and the
// grading engine (which reads them). The jsonb columns of
// programming_assignments / autograder_artifacts hold these shapes; see
// supabase/migrations/add-programming-assignments.sql.

/**
 * "rubric": a grader project that drafts a rubric per assignment (often with an
 * LLM) from a student's repository, e.g. assignments/<id>/config.yaml + checks.
 * Its scores are drafts for staff review, not final autograded scores.
 */
export type GraderFormat = "autolab" | "gradescope" | "github_classroom" | "rubric" | "tests" | "none";

/** What a student uploads. */
export type SubmissionSpec = {
  /** Files the student hands in, e.g. ["mm.c"] or ["src/recommender.py"]. Empty = any files (a whole project). */
  files: { path: string; required: boolean }[];
  /** Accepted extensions when `files` is empty, e.g. [".py"]. */
  acceptedExtensions: string[];
  /** Upload size cap. */
  maxBytes: number;
  /** Null = unlimited. */
  maxSubmissions: number | null;
  /** Students submit a link instead (a repository, a deployed service) - not gradable in a container. */
  isLinkSubmission: boolean;
};

/** How the score comes out of a grader run. */
export type ResultFormat =
  /** Autolab: the last stdout line is {"scores": {"<problem>": n, ...}}. */
  | "autolab_scores_line"
  /** Gradescope: /autograder/results/results.json with score and per-test results. */
  | "gradescope_results_json"
  /** Each test command passes (exit 0) or fails; score = points of the passing ones. */
  | "test_commands"
  /** One test command; pytest/jest style "N passed, M failed" summary -> fraction of points. */
  | "test_summary"
  /** Rubric grader: a Markdown rubric report with points per check, a draft for staff review. */
  | "rubric_report";

/** Everything needed to grade one submission, apart from the submission. */
export type RunSpec = {
  /** Container image to build from. Autolab names one; otherwise a sensible base for the language. */
  image: string;
  /** Shell commands run once when the image is built (installs). */
  setup: string[];
  /** Working directory inside the container, where the grader archive is unpacked. */
  workdir: string;
  /** Where the student's files are copied, relative to workdir. */
  submissionDestination: string;
  /** Commands that grade, run in workdir. For test_commands, one per test with its points. */
  commands: { name: string; run: string; points: number | null }[];
  resultFormat: ResultFormat;
  timeoutSeconds: number;
  /** Grading never needs the network; a grader that does is flagged for review. */
  needsNetwork: boolean;
  /**
   * Platform helper scripts (lib/programming/runners/<name>) the engine copies
   * into <workdir>/.cslearn/ before setup, e.g. trusted_test.py.
   */
  helpers?: string[];
};

/** How the import read the bundle. Informational; the engine doesn't need it. */
export type AssignmentDetails = {
  role: "starter_code" | "autograder" | "starter_and_autograder" | "solution";
  summary: string;
  confidence: "high" | "medium" | "low";
  /** Where it was found, e.g. "linked from labs/lab01.md". */
  foundAt: string;
  commitSha: string | null;
  /**
   * Every code bundle this assignment was assembled from (starter repo, grader
   * folder, ...), so a re-import recognizes all of them, not just source_ref.
   */
  sourceRefs?: string[];
  /** How bundles from different links were matched into this assignment, for review. */
  matchNotes?: string[];
};

/** One assignment with its grader, as the grading engine receives it. */
export type GradableAssignment = {
  id: string;
  courseId: string;
  lessonId: string | null;
  title: string;
  language: string | null;
  submission: SubmissionSpec;
  points: number | null;
  scoreCategories: { name: string; maxScore: number | null }[];
  status: "ready" | "needs_review";
  reviewNotes: string[];
  grader: {
    id: string;
    format: GraderFormat;
    /** Short-lived signed URL of the private grader archive. */
    archiveUrl: string;
    archiveFormat: "zip" | "tar";
    sha256: string;
    graderFiles: string[];
    testFiles: string[];
    solutionFiles: string[];
    runSpec: RunSpec;
    imageRef: string | null;
  } | null;
};

export type ImageRef = string;
export type Limits = { cpus: number; memoryMb: number; diskMb: number; timeoutSeconds: number };
export type GradeResult = {
  score: number;
  maxScore: number | null;
  tests: { name: string; score: number; maxScore: number | null; output?: string }[];
  output: string;
  status: "graded" | "error" | "timeout";
};

/**
 * Who runs the containers is still open (DEC-001 in the ingestion design):
 * our own Autolab, or pay-per-run containers. Everything else talks to this.
 */
export interface GradingEngine {
  buildImage(assignment: GradableAssignment): Promise<ImageRef>;
  run(job: { assignment: GradableAssignment; image: ImageRef; submissionFiles: { path: string; bytes: Buffer }[]; limits: Limits }): Promise<GradeResult>;
}
