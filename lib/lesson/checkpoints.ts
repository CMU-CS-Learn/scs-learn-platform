// Video checkpoints: one lecture video that pauses at each segment's end for a
// few ungraded multiple-choice questions. Stored as JSON in the video block's
// body_html (unused for video blocks), so no migration is needed:
//   {"checkpoints":[{"startSec":0,"endSec":187,"title":"...","questions":[...]}]}
// Pure: used by the importer, the course loaders and the player.

export type CheckpointQuestion = {
  prompt: string;
  choices: string[];
  /** Index into choices. */
  answerIndex: number;
};

export type VideoCheckpoint = {
  /** The segment this checkpoint closes: it plays from startSec and pauses at endSec. */
  startSec: number;
  endSec: number;
  title: string;
  questions: CheckpointQuestion[];
};

export function serializeCheckpoints(checkpoints: VideoCheckpoint[]): string {
  return JSON.stringify({ checkpoints });
}

function isQuestion(value: unknown): value is CheckpointQuestion {
  if (!value || typeof value !== "object") return false;
  const q = value as Record<string, unknown>;
  return (
    typeof q.prompt === "string" &&
    Array.isArray(q.choices) &&
    q.choices.length >= 2 &&
    q.choices.every((c) => typeof c === "string") &&
    Number.isInteger(q.answerIndex) &&
    (q.answerIndex as number) >= 0 &&
    (q.answerIndex as number) < q.choices.length
  );
}

/** The checkpoints in a video block's body, or null when it has none (any older video block). */
export function parseCheckpoints(body: string | null | undefined): VideoCheckpoint[] | null {
  if (!body || !body.trimStart().startsWith("{")) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const list = (parsed as { checkpoints?: unknown })?.checkpoints;
  if (!Array.isArray(list)) return null;
  const checkpoints = list
    .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object")
    .filter((c) => typeof c.startSec === "number" && typeof c.endSec === "number" && c.endSec > c.startSec && typeof c.title === "string")
    .map((c) => ({
      startSec: c.startSec as number,
      endSec: c.endSec as number,
      title: c.title as string,
      questions: Array.isArray(c.questions) ? c.questions.filter(isQuestion) : [],
    }))
    .sort((a, b) => a.startSec - b.startSec);
  return checkpoints.length > 0 ? checkpoints : null;
}

/**
 * The checkpoint playback just reached: the first unanswered one whose end
 * lies in (previous, current] - crossed by ordinary playback, not by a seek
 * (a jump of more than `maxStep` seconds).
 */
export function checkpointReached(
  checkpoints: VideoCheckpoint[],
  previousSec: number,
  currentSec: number,
  done: ReadonlySet<number>,
  maxStep = 2
): number | null {
  if (currentSec <= previousSec || currentSec - previousSec > maxStep) return null;
  const index = checkpoints.findIndex((c, i) => !done.has(i) && c.questions.length > 0 && c.endSec > previousSec && c.endSec <= currentSec);
  return index === -1 ? null : index;
}

/** The segment a time falls in (the last one starting at or before it). */
export function segmentAt(checkpoints: VideoCheckpoint[], sec: number): number {
  let index = 0;
  checkpoints.forEach((c, i) => {
    if (c.startSec <= sec) index = i;
  });
  return index;
}

/** Seconds of video between question pauses, and the most questions one pause asks. */
export const CHECKPOINT_SPACING = { everySec: 10 * 60, maxQuestions: 3, minLastSec: 5 * 60 } as const;

/**
 * Fewer, fuller pauses: segments stay as chapters, but questions sit only on
 * the segment that closes each ~10-minute stretch, up to 3 of them taken in
 * turn from the stretch's segments (one from each, then a second...). A short
 * final stretch joins the one before it.
 */
export function spaceCheckpoints(segments: VideoCheckpoint[], spacing = CHECKPOINT_SPACING): VideoCheckpoint[] {
  const groups: number[][] = [];
  let current: number[] = [];
  let length = 0;
  segments.forEach((segment, i) => {
    current.push(i);
    length += segment.endSec - segment.startSec;
    if (length >= spacing.everySec) {
      groups.push(current);
      current = [];
      length = 0;
    }
  });
  if (current.length > 0) {
    const tail = current.reduce((sum, i) => sum + segments[i]!.endSec - segments[i]!.startSec, 0);
    if (tail < spacing.minLastSec && groups.length > 0) groups.at(-1)!.push(...current);
    else groups.push(current);
  }

  const result = segments.map((s) => ({ ...s, questions: [] as CheckpointQuestion[] }));
  for (const group of groups) {
    const picked: CheckpointQuestion[] = [];
    for (let round = 0; picked.length < spacing.maxQuestions; round++) {
      const take = group.map((i) => segments[i]!.questions[round]).filter((q): q is CheckpointQuestion => Boolean(q));
      if (take.length === 0) break;
      picked.push(...take.slice(0, spacing.maxQuestions - picked.length));
    }
    result[group.at(-1)!]!.questions = picked;
  }
  return result;
}
