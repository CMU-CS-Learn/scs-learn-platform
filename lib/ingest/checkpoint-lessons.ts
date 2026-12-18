// Clips -> video checkpoints. The clipping step makes one lesson per clip,
// each followed by practice; students found that too choppy. Publishing folds
// each run of a lecture's clips back into one lesson: the lecture video, which
// pauses at every clip's end for that clip's practice questions (ungraded).
// Pure.

import { spaceCheckpoints, type CheckpointQuestion, type VideoCheckpoint } from "../lesson/checkpoints.ts";
import { clipUrl } from "./transcripts.ts";
import type { GeneratedQuestion, PlanContentLesson, PlanUnit } from "./types.ts";

const videoKey = (lesson: PlanContentLesson) =>
  `${lesson.externalVideo?.url.match(/[?&]v=([\w-]+)/)?.[1] ?? lesson.externalVideo?.url ?? ""}|${lesson.clip?.lectureTitle ?? ""}`;

/** "...| Lecture 3: Function Calls (12:39–20:44)" -> "...| Lecture 3: Function Calls". */
const withoutClipTimes = (title: string) => title.replace(/\s*\(\d+:\d{2}(?::\d{2})?–\d+:\d{2}(?::\d{2})?\)$/, "");

/** The watch URL without the clip's start/end. */
function watchUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete("start");
    parsed.searchParams.delete("end");
    return parsed.toString();
  } catch {
    return url;
  }
}

function toCheckpointQuestions(practice: GeneratedQuestion[] | undefined): CheckpointQuestion[] {
  return (practice ?? []).flatMap((q) => {
    const choices = Array.isArray(q.choices) ? q.choices.filter((c): c is string => typeof c === "string") : [];
    const answerIndex = q.answerKey === null ? -1 : choices.indexOf(q.answerKey);
    return answerIndex >= 0 ? [{ prompt: q.promptText, choices, answerIndex }] : [];
  });
}

/** Folds each run of one lecture's clips, in every unit, into a single checkpointed lesson. */
export function mergeClipsIntoCheckpoints(units: PlanUnit[]): void {
  type Run = { unit: PlanUnit; clips: PlanContentLesson[] };
  const runs: Run[] = [];
  for (const unit of units) {
    let current: Run | null = null;
    for (const lesson of unit.lessons) {
      if (!lesson.clip || !lesson.externalVideo) {
        current = null;
        continue;
      }
      if (current && videoKey(current.clips[0]!) === videoKey(lesson)) current.clips.push(lesson);
      else runs.push((current = { unit, clips: [lesson] }));
    }
  }

  const runsPerLecture = new Map<string, number>();
  for (const run of runs) runsPerLecture.set(videoKey(run.clips[0]!), (runsPerLecture.get(videoKey(run.clips[0]!)) ?? 0) + 1);
  const seen = new Map<string, number>();

  const merged = new Map<PlanContentLesson, PlanContentLesson | null>();
  for (const { clips } of runs) {
    const first = clips[0]!;
    const last = clips.at(-1)!;
    const key = videoKey(first);
    const total = runsPerLecture.get(key)!;
    const part = (seen.get(key) ?? 0) + 1;
    seen.set(key, part);
    const lectureTitle = first.clip!.lectureTitle;
    const lesson: PlanContentLesson = {
      title: total > 1 ? `${lectureTitle} (part ${part} of ${total})` : lectureTitle,
      order: first.order,
      videoFiles: [],
      slideFiles: clips.flatMap((c) => c.slideFiles),
      notesFiles: clips.flatMap((c) => c.notesFiles),
      externalVideo: {
        url: clipUrl(watchUrl(first.externalVideo!.url), first.clip!.startSec, last.clip!.endSec),
        title: withoutClipTimes(first.externalVideo!.title),
      },
      skills: [...new Set(clips.flatMap((c) => c.skills ?? []))],
      checkpoints: spaceCheckpoints(
        clips.map((c): VideoCheckpoint => ({
          startSec: c.clip!.startSec,
          endSec: c.clip!.endSec,
          title: c.title,
          questions: toCheckpointQuestions(c.practice),
        }))
      ),
    };
    merged.set(first, lesson);
    for (const clip of clips.slice(1)) merged.set(clip, null);
  }

  for (const unit of units) {
    unit.lessons = unit.lessons.flatMap((lesson) => {
      if (!merged.has(lesson)) return [lesson];
      const replacement = merged.get(lesson);
      return replacement ? [replacement] : [];
    });
  }
}
