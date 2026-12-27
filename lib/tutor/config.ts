// Every tunable number for the AI tutor in one place. All are provisional
// (see PROGRESS.md: rate limits and budget await Phillip) and several can be
// overridden by environment variables for local testing.
//
// Alias-free on purpose: the ingestion script imports this file directly.

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export const EMBEDDING = {
  model: "text-embedding-3-small",
  dimensions: 1536,
  /** USD per 1M input tokens (OpenAI list price). */
  pricePerMillion: 0.02,
} as const;

export const CHUNKING = {
  wordsPerChunk: 250,
  overlap: 0.15,
  /** Bump when chunking or the embedded header changes, so ingestion re-embeds. */
  version: 1,
} as const;

export const TUTOR = {
  /** Answering model: start cheap, move up only if the tutor eval fails. */
  model: process.env.TUTOR_MODEL || "claude-haiku-5-5",
  effort: (process.env.TUTOR_EFFORT || "low") as "low" | "medium" | "high",
  /** USD per 1M tokens for the answering model, used for the budget switch. */
  inputPricePerMillion: num("TUTOR_INPUT_PRICE_PER_M", 0.1),
  outputPricePerMillion: num("TUTOR_OUTPUT_PRICE_PER_M", 0.5),
  maxOutputTokens: num("TUTOR_MAX_OUTPUT_TOKENS", 700),

  /** Chunks of course material given to Claude per question. */
  matchCount: 5,
  /**
   * Relevance gate: if the best chunk's cosine similarity is below this, the
   * tutor says "not covered" without calling Claude. Calibrated 2026-12-07 on
   * F26 10-423 L01-L08 with text-embedding-3-small: all 52 eval questions had
   * top-1 >= 0.369 (median 0.570); 19 of 20 off-topic questions fell below 0.35
   * (median 0.227). Small sample, one course; re-check when the model changes.
   */
  minSimilarity: num("TUTOR_MIN_SIMILARITY", 0.35),

  maxQuestionChars: 1000,
  /** Question-and-answer exchanges of history sent with each question. */
  historyExchanges: 6,
  /** Per-answer cap when history is replayed, so history cannot grow unbounded. */
  maxHistoryCharsPerMessage: 2000,

  perUserPerMinute: num("TUTOR_PER_USER_PER_MINUTE", 5),
  perUserPerDay: num("TUTOR_PER_USER_PER_DAY", 20),
  /** Global kill switch: about $25/month divided by 30. */
  dailyBudgetUsd: num("TUTOR_DAILY_BUDGET_USD", 0.83),
} as const;

/** Drive transcript sync (docs/superpowers/specs/2026-12-16-drive-transcript-sync-design.md). */
export const SYNC = {
  /** New or changed lectures embedded per run; the rest wait for the next run. */
  maxLecturesPerRun: 5,
  /** Stop starting new lectures after this long; Vercel allows 60s per run. */
  timeBudgetMs: 40_000,
  /** Embedding spend cap per UTC day, a guard against a re-embedding bug. */
  dailyEmbedBudgetUsd: num("TUTOR_SYNC_DAILY_EMBED_USD", 0.25),
  /** Failed tries on the same files before a lecture is left as failed. */
  maxAttempts: 5,
  /** Complete runs a lecture must be absent from Drive before its chunks go. */
  removeAfterMissing: 2,
  /** If more than this share of known lectures vanish at once, delete nothing. */
  massRemovalFraction: 0.2,
  /** How long a run's lock lasts if the run dies without releasing it. */
  lockMs: 120_000,
  /** Course folders the sync never reads (not yet cleared for publishing). */
  skipFolderNames: ["uncommitted"],
} as const;

/** Circle to ask (docs/superpowers/specs/2026-12-24-circle-to-ask-design.md). */
export const CIRCLE = {
  /** Fewer meaningful circled words than this also sends an image. */
  minMeaningfulWords: 5,
  /** Selected words covering less of the loop than this also sends an image. */
  minCoverage: 0.4,
  maxWordsChars: 1500,
  maxPageTextChars: 4000,
  /** Long side of the cropped image, in pixels. */
  imageMaxSide: 800,
  /** Base64 length cap for the image (about 300 KB). */
  maxImageChars: 400_000,
  /** Chunks fetched for a circle question, and how many are kept. */
  matchCount: 10,
  keepCount: 5,
  /** Output cap for describing an image (about 60 words). */
  describeMaxTokens: 150,
  /** Smallest loop accepted, as a fraction of page width and height. */
  minLoopSize: 0.02,
  minLoopPoints: 8,
} as const;

/** Tutor marks up the page (docs/superpowers/specs/2026-12-24-tutor-markup-design.md). */
export const MARKUP = {
  /**
   * TUTOR_MARKUP picks how the tutor marks the page (Spandan, 2026-12-26/27):
   * - "evidence" (default): only underlines of the exact course words that
   *   back up the answer, at most `evidenceMarks`. For students who want the
   *   answer, not animations.
   * - "on": every style, boxes on the page image too (kept for the planned
   *   "Show me" walkthrough).
   * - "off": no marks and no open-page `view`.
   */
  mode: (process.env.TUTOR_MARKUP === "off" ? "off" : process.env.TUTOR_MARKUP === "on" ? "full" : "evidence") as
    | "off"
    | "evidence"
    | "full",
  get enabled(): boolean {
    return this.mode !== "off";
  },
  evidenceMarks: 2,
  /** TUTOR_MARKUP_IMAGES=off stops sending the page image. */
  images: process.env.TUTOR_MARKUP_IMAGES !== "off",
  maxMarks: 3,
  maxPageTextChars: 4000,
  /** Long side of the page image, in pixels. */
  imageMaxSide: 1000,
  /** Base64 length cap for the image (about 300 KB). */
  maxImageChars: 400_000,
  /** A longer ⟦…⟧ span is ordinary text, not a tag. */
  maxTagChars: 200,
} as const;
