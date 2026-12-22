import { structuredCall } from "@/lib/ingest/ai";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { openSources } from "@/lib/ingest/sources";
import {
  CLIP_SECONDS,
  chunkTranscript,
  cleanClips,
  clipUrl,
  formatTime,
  isFirstCut,
  splitLongClips,
  type Clip,
  parseSubtitles,
  transcriptEnd,
  transcriptFilesForCourse,
  transcriptText,
  type Cue,
} from "@/lib/ingest/transcripts";
import type { CoursePlan, ImportContext, PlanContentLesson, PlanUnit } from "@/lib/ingest/types";
import { UNIT_TEMPLATE, unitsFromSplit, type SplitAnswer } from "@/lib/ingest/unit-template";

// Segments (AI, checked by code): segments, not lectures, are the building
// blocks of a unit. With lecture transcripts:
//  1. each transcript is matched to its lecture video (by content: recording
//     numbers and YouTube numbers often differ),
//  2. each lecture is cut at its topic changes into 3-15 minute clips, each
//     its own lesson playing only that part of the video,
//  3. units that are now too big are split at skill boundaries.

const CONCURRENCY = 4;
/** Minutes of lecture video a unit should hold at most: about two lectures. */
const MAX_UNIT_VIDEO_MINUTES = 100;

type Transcript = { fileName: string; cues: Cue[]; firstCut: boolean };

async function loadTranscripts(link: string, courseCode: string): Promise<{ transcripts: Transcript[]; warnings: string[] }> {
  const source = await openSources([link]);
  const listing = await source.list();
  const files = transcriptFilesForCourse(listing.files, courseCode);
  const transcripts: Transcript[] = [];
  await mapWithConcurrencyLimit(files, CONCURRENCY, async (file) => {
    const bytes = await source.fetch(file, "original");
    const cues = bytes ? parseSubtitles(bytes.toString("utf8")) : [];
    if (cues.length > 0) transcripts.push({ fileName: file.name, cues, firstCut: isFirstCut(file.name) });
  });
  transcripts.sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }));
  const warnings = files.length === 0 ? ["No .srt or .vtt files were found at the transcripts link."] : [];
  return { transcripts, warnings };
}

// ------------------------------------------------------------------ matching

const MATCH_SCHEMA = {
  type: "object",
  properties: {
    matches: {
      type: "array",
      items: {
        type: "object",
        properties: { videoId: { type: "string" }, transcriptId: { type: "string" } },
        required: ["videoId", "transcriptId"],
        additionalProperties: false,
      },
    },
  },
  required: ["matches"],
  additionalProperties: false,
};

const opening = (cues: Cue[], words = 160) => cues.map((c) => c.text).join(" ").split(/\s+/).slice(0, words).join(" ");

/** Pairs each lecture video with its transcript; one to one. */
async function matchTranscripts(
  ctx: ImportContext,
  lessons: PlanContentLesson[],
  transcripts: Transcript[]
): Promise<Map<PlanContentLesson, Transcript>> {
  const parsed = await structuredCall<{ matches: { videoId: string; transcriptId: string }[] }>({
    label: "match-transcripts",
    maxTokens: 4000,
    timeoutMs: 2 * 60 * 1000,
    schema: MATCH_SCHEMA,
    content: `Match lecture videos of "${ctx.course.title}" to their transcripts. The recording number in a transcript's file name often differs from the lecture number in the video title (an unrecorded first lecture shifts every number by one, for example), so match by what the lecture is about: compare each video's title to how each transcript opens. Leave out any video or transcript with no clear partner; never pair one with two.

Videos (JSON):
${JSON.stringify(lessons.map((l, i) => ({ videoId: `v${i}`, title: l.externalVideo?.title ?? l.title })), null, 2)}

Transcripts (JSON):
${JSON.stringify(transcripts.map((t, i) => ({ transcriptId: `t${i}`, fileName: t.fileName, minutes: Math.round(transcriptEnd(t.cues) / 60), opening: opening(t.cues) })), null, 2)}`,
  });

  const result = new Map<PlanContentLesson, Transcript>();
  const usedTranscripts = new Set<number>();
  for (const { videoId, transcriptId } of parsed.matches ?? []) {
    const lesson = lessons[Number(videoId.slice(1))];
    const t = Number(transcriptId.slice(1));
    const transcript = transcripts[t];
    if (!lesson || !transcript || result.has(lesson) || usedTranscripts.has(t)) continue;
    usedTranscripts.add(t);
    result.set(lesson, transcript);
  }
  return result;
}

// ------------------------------------------------------------------ clipping

const CLIPS_SCHEMA = {
  type: "object",
  properties: {
    segments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          startSeconds: { type: "integer" },
          title: { type: "string" },
          keyIdea: { type: "string" },
          isLogistics: { type: "boolean" },
        },
        required: ["startSeconds", "title", "keyIdea", "isLogistics"],
        additionalProperties: false,
      },
    },
  },
  required: ["segments"],
  additionalProperties: false,
};

type ProposedSegment = { startSeconds: number; title: string; keyIdea: string; isLogistics: boolean };

/** A clip this much longer than the template's maximum means the lecture wasn't really cut. */
const tooLong = (clips: { startSec: number; endSec: number }[]) => clips.some((c) => c.endSec - c.startSec > CLIP_SECONDS.max * 1.5);

/** One lecture -> its clips, as lessons that each play part of the video. */
async function clipLecture(ctx: ImportContext, unit: PlanUnit, lesson: PlanContentLesson): Promise<PlanContentLesson[]> {
  const { cues, firstCut } = lesson.transcript!;
  const chunks = chunkTranscript(cues);
  const end = transcriptEnd(cues);
  const expected = Math.max(2, Math.round(end / 60 / 6));
  const clean = (proposed: ProposedSegment[]) =>
    cleanClips(proposed.map((s) => ({ ...s, startSec: s.startSeconds })), chunks, end);

  const tryPropose = (previousCount: number | null) =>
    proposeSegments(ctx, unit, lesson, chunks, end, expected, previousCount)
      .then(clean)
      .catch((error: unknown) => {
        console.warn(`transcripts: clipping "${lesson.title}" failed:`, error instanceof Error ? error.message : error);
        return [] as Clip[];
      });

  let clips = await tryPropose(null);
  // The model now and then returns one segment for the whole lecture (or declines); one retry with that feedback usually fixes it.
  if (clips.length === 0 || tooLong(clips)) {
    console.warn(`transcripts: "${lesson.title}" came back as ${clips.length} clip(s) - asking again`);
    const retry = await tryPropose(clips.length);
    if (retry.length > clips.length) clips = retry;
  }
  // Last resort, no AI: even ~10-minute parts, so no lecture stays one long video.
  if (clips.length === 0) clips = [{ title: lesson.title, keyIdea: `The lecture "${lesson.title}".`, startSec: chunks[0]?.startSec ?? 0, endSec: end }];
  if (tooLong(clips)) {
    console.warn(`transcripts: "${lesson.title}" still has an uncut stretch - splitting it evenly`);
    clips = splitLongClips(clips, chunks);
  }

  const watchUrl = lesson.externalVideo!.url;
  return clips.map((clip, i) => ({
    title: clip.title,
    order: lesson.order + i / 100,
    videoFiles: [],
    slideFiles: i === 0 ? lesson.slideFiles : [],
    notesFiles: i === 0 ? lesson.notesFiles : [],
    externalVideo: {
      url: clipUrl(watchUrl, clip.startSec, clip.endSec),
      title: `${lesson.externalVideo!.title} (${formatTime(clip.startSec)}–${formatTime(clip.endSec)})`,
    },
    skills: [],
    clip: { startSec: clip.startSec, endSec: clip.endSec, keyIdea: clip.keyIdea, lectureTitle: lesson.title, firstCut },
    transcriptText: transcriptText(cues, clip.startSec, clip.endSec),
  }));
}

async function proposeSegments(
  ctx: ImportContext,
  unit: PlanUnit,
  lesson: PlanContentLesson,
  chunks: ReturnType<typeof chunkTranscript>,
  end: number,
  expected: number,
  previousCount: number | null
): Promise<ProposedSegment[]> {
  const parsed = await structuredCall<{ segments: ProposedSegment[] }>({
    label: "clip-lecture",
    maxTokens: 6000,
    timeoutMs: 3 * 60 * 1000,
    schema: CLIPS_SCHEMA,
    content: [
      {
        type: "text",
        text: `Transcript of the lecture "${lesson.title}" (${formatTime(end)} long), one line per ~45 seconds, each starting with [seconds from the start]:\n\n${chunks.map((c) => `[${Math.round(c.startSec)}] ${c.text}`).join("\n")}`,
      },
      {
        type: "text",
        text: `This lecture is from "${ctx.course.title}" (${ctx.course.department}), unit "${unit.title}". Students will watch it as a series of short clips, answering a few practice questions after each, instead of one long video.

Cut it into segments at the points where the topic changes. Each segment teaches one idea a learner could be quizzed on, and runs about ${CLIP_SECONDS.min / 60}-${CLIP_SECONDS.max / 60} minutes: split a long stretch on one topic at its natural sub-topics, and keep a short aside with the topic around it. A lecture this long usually has about ${expected} segments; never return a single segment for the whole lecture.${previousCount !== null ? `\n\nAn earlier attempt returned only ${previousCount} segment(s), leaving a stretch far longer than ${CLIP_SECONDS.max} minutes. Find the topic changes inside it.` : ""}

For each segment:
- startSeconds: copy the number in brackets from the line where the segment begins. The first segment usually starts at the first line.
- title: a short learner-facing title in sentence case naming the idea ("Return values vs. side effects"), not "Part 2".
- keyIdea: one or two sentences stating what a learner should take away.
- isLogistics: true only for stretches with no course content at all (announcements, deadlines, waiting for the room to settle, mic trouble). Those are skipped. A worked example or in-class exercise is content, not logistics.

List segments in order. Every line belongs to the segment that starts at or before it.`,
      },
    ],
  });

  return parsed.segments ?? [];
}

// ------------------------------------------------------------- unit splitting

const SPLIT_SCHEMA = {
  type: "object",
  properties: {
    units: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          summary: { type: "string" },
          skills: { type: "array", items: { type: "string" } },
          lessons: {
            type: "array",
            items: {
              type: "object",
              properties: { lessonId: { type: "string" }, skills: { type: "array", items: { type: "string" } } },
              required: ["lessonId", "skills"],
              additionalProperties: false,
            },
          },
          assessmentIds: { type: "array", items: { type: "string" } },
        },
        required: ["title", "summary", "skills", "lessons", "assessmentIds"],
        additionalProperties: false,
      },
    },
  },
  required: ["units"],
  additionalProperties: false,
};

const minutesOf = (lesson: PlanContentLesson) => (lesson.clip ? (lesson.clip.endSec - lesson.clip.startSec) / 60 : 0);

/**
 * Re-plans a unit made of clips: its overview and skills from what the clips
 * actually teach, and, when it holds too much, several units that split it
 * at skill boundaries. Lesson order never changes; each split is a run of
 * consecutive lessons.
 */
async function replanUnit(ctx: ImportContext, unit: PlanUnit, unitIndex: number): Promise<PlanUnit[]> {
  const videoMinutes = unit.lessons.reduce((sum, l) => sum + minutesOf(l), 0);
  // A lecture plays as one video with checkpoints, so a unit may only start where a lecture does.
  const lectureStarts = new Set(
    unit.lessons.flatMap((l, i) => (i === 0 || !l.clip || l.clip.lectureTitle !== unit.lessons[i - 1]!.clip?.lectureTitle ? [i] : []))
  );
  const lectureCount = new Set(unit.lessons.map((l) => l.clip?.lectureTitle ?? l.title)).size;
  const mayResize = videoMinutes > MAX_UNIT_VIDEO_MINUTES && lectureCount > 1;
  const parsed = await structuredCall<SplitAnswer>({
    label: "split-unit",
    maxTokens: 8000,
    timeoutMs: 3 * 60 * 1000,
    schema: SPLIT_SCHEMA,
    content: `You are planning unit ${unitIndex + 1}, "${unit.title}", of "${ctx.course.title}" (${ctx.course.department}). Each lecture has been cut into segments (the lessons below); a student watches a lecture as one video that pauses after each segment for practice questions. The unit holds ${lectureCount} lecture(s) and ${Math.round(videoMinutes)} minutes of video.

${
      mayResize
        ? `A good unit holds about two lectures (at most about ${MAX_UNIT_VIDEO_MINUTES} minutes of video) that teach ${UNIT_TEMPLATE.skills.min}-${UNIT_TEMPLATE.skills.max} related skills, then tests them. This unit holds more, so split it into consecutive units of one to three whole lectures each, where the skills change. Never split a lecture: every unit must start at the first segment of a lecture (where fromLecture changes).`
        : `Return it as ONE unit containing every lesson: it is the right size. Write its title, summary and skills from what the segments teach.`
    }

Rules:
- Keep the lessons in exactly the order given. Each unit is a run of consecutive lessons; every lessonId appears in exactly one unit.
- Each unit: a short title (about six words at most) in sentence case naming what the learner can do after it (never "Part 2" or a week number), a one- or two-sentence summary, and ${UNIT_TEMPLATE.skills.min}-${UNIT_TEMPLATE.skills.max} skills as short "you'll be able to…" statements starting with a verb.
- For each lesson, list the unit skills it teaches, copied exactly.
- Put each graded item (assessmentIds) in the earliest unit after which a learner has been taught everything it needs. Every assessmentId appears in exactly one unit.
- Prefer fewer, well-sized units over many small ones.

Lessons, in order (JSON):
${JSON.stringify(unit.lessons.map((l, i) => ({ lessonId: `l${i}`, title: l.title, fromLecture: l.clip?.lectureTitle ?? null, minutes: Math.round(minutesOf(l)) || null, keyIdea: l.clip?.keyIdea ?? null })), null, 2)}

Graded items (JSON):
${JSON.stringify(unit.assessments.map((a, i) => ({ assessmentId: `a${i}`, title: a.title, covers: a.topicSummary })), null, 2)}`,
  });

  const parts = unitsFromSplit(unit, parsed, lectureStarts);
  // Under the size limit the unit stays whole whatever the answer; only its title, summary and skills change.
  return mayResize ? parts : unitsFromSplit(unit, { units: parsed.units?.length ? [mergeAnswer(parsed)] : [] });
}

/** Every proposed unit's lessons and graded items as one, keeping the first unit's title and summary. */
function mergeAnswer(answer: SplitAnswer): SplitAnswer["units"][number] {
  const [first, ...rest] = answer.units;
  return {
    ...first!,
    skills: [...new Set([first!, ...rest].flatMap((u) => u.skills))],
    lessons: [first!, ...rest].flatMap((u) => u.lessons),
    assessmentIds: [first!, ...rest].flatMap((u) => u.assessmentIds),
  };
}

// ------------------------------------------------------------------ the step

/**
 * Matches transcripts to the plan's YouTube lectures, cuts each lecture into
 * clips, and re-plans the units holding them. Returns warnings for the
 * instructor. Lectures with no transcript stay whole.
 */
export async function clipLecturesWithTranscripts(
  ctx: ImportContext,
  plan: CoursePlan,
  transcriptsLink: string,
  courseCode: string
): Promise<string[]> {
  const { transcripts, warnings } = await loadTranscripts(transcriptsLink, courseCode);
  if (transcripts.length === 0) return warnings;

  const videoLessons = plan.units.flatMap((u) => u.lessons).filter((l) => l.externalVideo && /youtu/.test(l.externalVideo.url));
  if (videoLessons.length === 0) return [...warnings, "Transcripts were given, but no lecture videos were imported to match them to (add the YouTube playlist)."];

  const matched = await matchTranscripts(ctx, videoLessons, transcripts);
  for (const [lesson, t] of matched) {
    lesson.transcript = t;
    console.log(`transcripts: "${t.fileName}" -> "${lesson.externalVideo?.title}"`);
  }
  const usedNames = new Set([...matched.values()].map((t) => t.fileName));
  const unusedTranscripts = transcripts.filter((t) => !usedNames.has(t.fileName)).map((t) => t.fileName);
  const unmatchedVideos = videoLessons.filter((l) => !matched.has(l)).map((l) => l.title);
  if (unusedTranscripts.length) warnings.push(`No video found for ${unusedTranscripts.length} transcript(s): ${unusedTranscripts.join(", ")}.`);
  if (unmatchedVideos.length) warnings.push(`No transcript for ${unmatchedVideos.length} lecture(s), kept as whole videos: ${unmatchedVideos.join(", ")}.`);
  const firstCuts = [...matched.entries()].filter(([, t]) => t.firstCut).map(([l]) => l.title);
  if (firstCuts.length) warnings.push(`Clip times for ${firstCuts.join(", ")} come from first-cut transcripts; check them against the uploaded video.`);

  // Cut each matched lecture; a failure keeps the lecture whole.
  const jobs = plan.units.flatMap((unit) => unit.lessons.filter((l) => l.transcript).map((lesson) => ({ unit, lesson })));
  const clipsByLesson = new Map<PlanContentLesson, PlanContentLesson[]>();
  await mapWithConcurrencyLimit(jobs, CONCURRENCY, async ({ unit, lesson }) => {
    try {
      const clips = await clipLecture(ctx, unit, lesson);
      if (clips.length > 0) clipsByLesson.set(lesson, clips);
      console.log(`transcripts: "${lesson.title}" -> ${clips.length} clip(s)`);
    } catch (error) {
      console.error(`transcripts: clipping "${lesson.title}" failed, keeping it whole:`, error instanceof Error ? error.message : error);
    }
  });
  for (const unit of plan.units) {
    unit.lessons = unit.lessons.flatMap((lesson) => clipsByLesson.get(lesson) ?? [lesson]);
    unit.lessons.forEach((lesson, i) => (lesson.order = i + 1));
  }

  // Re-plan every unit that now holds clips (and split the big ones).
  const replanned = await mapWithConcurrencyLimit(plan.units.map((unit, i) => ({ unit, i })), CONCURRENCY, async ({ unit, i }) => {
    if (!unit.lessons.some((l) => l.clip)) return [unit];
    try {
      const parts = await replanUnit(ctx, unit, i);
      if (parts.length > 1) console.log(`transcripts: split "${unit.title}" into ${parts.map((p) => `"${p.title}"`).join(", ")}`);
      return parts;
    } catch (error) {
      console.error(`transcripts: re-planning "${unit.title}" failed, keeping it as is:`, error instanceof Error ? error.message : error);
      return [unit];
    }
  });
  plan.units = replanned.flat();
  return warnings;
}

