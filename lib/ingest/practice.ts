import { structuredCall } from "@/lib/ingest/ai";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { teachingText } from "@/lib/ingest/normalize";
import { redistributePointsToTotal } from "@/lib/ingest/questions";
import type {
  CoursePlan,
  GeneratedQuestion,
  ImportContext,
  PlanContentLesson,
  PlanUnit,
  StagedFile,
} from "@/lib/ingest/types";
import {
  UNIT_TEMPLATE,
  acceptGeneratedQuestion,
  pickReviewQuestions,
  type RawGeneratedQuestion,
} from "@/lib/ingest/unit-template";

// Practice (AI, checked by code): fills the template's question slots.
//   - after each content lesson, 2-3 practice questions on what it taught
//   - per unit, a skill check: new questions across the unit's lessons plus
//     review questions reused from earlier units' practice
// Questions are written from the lesson's own text, and each must quote the
// words its answer rests on; a quote that isn't in the text drops the question.
// Lessons with no readable text (a video alone) get none and are flagged.

const CONCURRENCY = 4;
/** Per lesson: plenty for a lecture's slides, bounded for a 300-page reader. */
const MAX_LESSON_CHARS = 60_000;
/** Per lesson inside a skill check, so a big unit stays one affordable call. */
const MAX_CHECK_CHARS_PER_LESSON = 8_000;
const REVIEW_QUESTIONS = 2;

const GENERATED_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          prompt: { type: "string" },
          options: { type: "array", items: { type: "string" } },
          correctOption: { type: "integer" },
          skill: { type: "string" },
          sourceQuote: { type: "string" },
        },
        required: ["prompt", "options", "correctOption", "skill", "sourceQuote"],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
};

const QUESTION_RULES = `Rules for every question:
- Multiple choice: exactly 4 options, one correct. correctOption is the 0-based index of the correct option.
- Test understanding of the material's key ideas: predicting what code does, choosing the right concept, spotting a misconception. Never test trivia (slide numbers, who said what, dates, course logistics, the instructor's examples' exact names).
- Wrong options are plausible: the mistakes a learner who half-understood would make. No "all of the above" or joke options.
- Only ask what the material itself teaches. sourceQuote: copy, word for word, a short passage (one or two sentences, or a line of code) from the material that the correct answer rests on. A question you can't back with a verbatim quote must be left out.
- prompt is GitHub-flavored Markdown: put code in fenced blocks with a language hint. Options are plain text (inline code in backticks is fine).
- Options are short answers with no "because…" reasoning attached: a reason on each option gives the right one away.
- skill: the one listed skill the question checks, copied exactly, or "" if none fits.`;

type LessonText = { lesson: PlanContentLesson; text: string };

async function textOf(ctx: ImportContext, lesson: PlanContentLesson, stagedById: Map<string, StagedFile>): Promise<string> {
  const parts: string[] = [];
  if (lesson.transcriptText) parts.push(`--- What the lecturer says in this clip ---\n${lesson.transcriptText}`);
  for (const file of [...lesson.notesFiles, ...lesson.slideFiles, ...lesson.videoFiles]) {
    const staged = stagedById.get(file.id);
    if (!staged) continue;
    const text = (await teachingText(ctx, staged.file, staged.resolved).catch(() => "")).trim();
    if (text) parts.push(`--- ${file.name} ---\n${text}`);
    if (parts.join("\n\n").length >= MAX_LESSON_CHARS) break;
  }
  return parts.join("\n\n").slice(0, MAX_LESSON_CHARS);
}

function toQuestions(
  raws: RawGeneratedQuestion[],
  sourceText: string,
  skills: string[],
  max: number
): GeneratedQuestion[] {
  const accepted = raws
    .map((raw) => acceptGeneratedQuestion(raw, sourceText, skills))
    .filter((q): q is NonNullable<typeof q> => q !== null)
    .slice(0, max);
  return redistributePointsToTotal(
    accepted.map((q, i) => ({
      position: i + 1,
      promptText: q.prompt,
      questionType: "multiple_choice" as const,
      choices: q.options,
      answerKey: q.answer,
      points: 1,
      // Written by the importer, so a person should look before students do.
      needsReview: true,
      skill: q.skill,
      review: false,
    }))
  );
}

async function practiceFor(
  ctx: ImportContext,
  unit: PlanUnit,
  { lesson, text }: LessonText
): Promise<GeneratedQuestion[]> {
  const skills = lesson.skills?.length ? lesson.skills : (unit.skills ?? []);
  const parsed = await structuredCall<{ questions: RawGeneratedQuestion[] }>({
    label: "practice-questions",
    maxTokens: 4000,
    timeoutMs: 3 * 60 * 1000,
    schema: GENERATED_SCHEMA,
    content: [
      { type: "text", text: `Lesson material for "${lesson.title}":\n\n${text}` },
      {
        type: "text",
        text: `You are writing "check your understanding" practice for one lesson of "${ctx.course.title}" (${ctx.course.department}), unit "${unit.title}". A learner answers these right after studying the lesson above, to check they got its key ideas before moving on. They are ungraded.

${lesson.clip ? `This lesson is a ${Math.round((lesson.clip.endSec - lesson.clip.startSec) / 60)}-minute clip of the lecture "${lesson.clip.lectureTitle}". Its key idea: ${lesson.clip.keyIdea} Ask only about what this clip covers.\n\n` : ""}Write ${lesson.clip ? 2 : 3} questions, covering different key ideas of this lesson rather than several angles on one.

Skills this lesson teaches (JSON): ${JSON.stringify(skills)}

${QUESTION_RULES}`,
      },
    ],
  });
  return toQuestions(parsed.questions ?? [], text, unit.skills ?? [], UNIT_TEMPLATE.practicePerSegment.max);
}

async function skillCheckFor(
  ctx: ImportContext,
  unit: PlanUnit,
  texts: LessonText[],
  review: GeneratedQuestion[]
): Promise<GeneratedQuestion[]> {
  const material = texts
    .map(({ lesson, text }) => `=== Lesson: ${lesson.title} ===\n${text.slice(0, MAX_CHECK_CHARS_PER_LESSON)}`)
    .join("\n\n");
  const wanted = UNIT_TEMPLATE.skillCheck.max - review.length - 1;
  const parsed = await structuredCall<{ questions: RawGeneratedQuestion[] }>({
    label: "skill-check",
    maxTokens: 8000,
    timeoutMs: 4 * 60 * 1000,
    schema: GENERATED_SCHEMA,
    content: [
      { type: "text", text: `Material from every lesson of the unit "${unit.title}":\n\n${material}` },
      {
        type: "text",
        text: `You are writing the end-of-unit skill check for "${unit.title}" in "${ctx.course.title}" (${ctx.course.department}). A learner takes it after all the unit's lessons and before its graded assignment, to show they can use the unit's skills together.

Write ${wanted} questions. Cover every skill below at least once, and prefer questions that combine ideas from more than one lesson. Make them a step harder than per-lesson practice: applying an idea to a new example, not recalling it.

The unit's skills (JSON): ${JSON.stringify(unit.skills ?? [])}

${QUESTION_RULES}`,
      },
    ],
  });
  const fresh = toQuestions(parsed.questions ?? [], material, unit.skills ?? [], wanted);
  const all = [...fresh, ...review.map((q) => ({ ...q, review: true }))];
  return redistributePointsToTotal(all.map((q, i) => ({ ...q, position: i + 1 })));
}

/**
 * Fills each content lesson's practice and each unit's skill check, in place.
 * A failed call leaves that slot empty (the unit check reports it) rather
 * than failing the import.
 */
export async function addPracticeAndSkillChecks(
  ctx: ImportContext,
  plan: CoursePlan,
  stagedById: Map<string, StagedFile>
): Promise<void> {
  const jobs = plan.units.flatMap((unit) => unit.lessons.map((lesson) => ({ unit, lesson })));
  const texts = new Map<PlanContentLesson, string>();

  await mapWithConcurrencyLimit(jobs, CONCURRENCY, async ({ unit, lesson }) => {
    const text = await textOf(ctx, lesson, stagedById);
    texts.set(lesson, text);
    if (!text) {
      console.log(`practice: "${lesson.title}" has no readable text (a video alone?) - no practice yet`);
      return;
    }
    lesson.practice = await practiceFor(ctx, unit, { lesson, text }).catch((error) => {
      console.error(`practice: failed for "${lesson.title}":`, error instanceof Error ? error.message : error);
      return [];
    });
    console.log(`practice: ${lesson.practice.length} question(s) for "${lesson.title}"`);
  });

  // Skill checks after all practice exists, so each can review the units before it.
  const earlierPractice: GeneratedQuestion[][] = [];
  const reviewByUnit = new Map<PlanUnit, GeneratedQuestion[]>();
  for (const unit of plan.units) {
    reviewByUnit.set(unit, pickReviewQuestions(earlierPractice, REVIEW_QUESTIONS));
    earlierPractice.push(unit.lessons.flatMap((lesson) => lesson.practice ?? []));
  }

  await mapWithConcurrencyLimit(plan.units, CONCURRENCY, async (unit) => {
    const withText = unit.lessons.flatMap((lesson) => {
      const text = texts.get(lesson);
      return text ? [{ lesson, text }] : [];
    });
    if (withText.length === 0) return;
    unit.skillCheck = await skillCheckFor(ctx, unit, withText, reviewByUnit.get(unit) ?? []).catch((error) => {
      console.error(`practice: skill check failed for "${unit.title}":`, error instanceof Error ? error.message : error);
      return [];
    });
    console.log(`practice: skill check for "${unit.title}" has ${unit.skillCheck.length} question(s)`);
  });
}
