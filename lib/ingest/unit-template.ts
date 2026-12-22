import { cleanSkills, matchSkills } from "./plan.ts";
import type { PlanAssessment, PlanUnit } from "@/lib/ingest/types";

// The learner-first unit template every import aims for:
//
//   Overview      title naming a skill, why it matters, 2-5 skills
//   Teach         3-8 content lessons ("segments"), each followed by practice
//   Skill check   5-10 questions across the unit (+ review of earlier units)
//   Apply         0-2 capstones: the course's own quiz / lab / programming work
//
// Structure asks the model for this shape and this file checks it, so a TA
// sees exactly which units miss it. A unit of graded work with nothing that
// teaches it is flagged, not merged away: usually its lectures simply weren't
// imported yet, and folding it into a neighbour hides that.
// Pure (no AI, no I/O) so unit-template.test.ts runs under plain node.

export const UNIT_TEMPLATE = {
  skills: { min: 2, max: 5 },
  segments: { min: 3, max: 8 },
  practicePerSegment: { min: 1, max: 4 },
  skillCheck: { min: 5, max: 10 },
  maxCapstones: 2,
} as const;

export type UnitRule =
  | "teaches_before_tests"
  | "segment_practice"
  | "skills"
  | "closes_loop"
  | "segment_count"
  | "capstone_count"
  | "skill_title"
  | "skill_check_review"
  | "clip_timing";

export type UnitFlag = {
  rule: UnitRule;
  /** hard: the unit breaks the template; soft: worth a TA's judgement. */
  severity: "hard" | "soft";
  message: string;
};

/** Titles that name a slot in the calendar rather than what the learner can do. */
const CALENDAR_TITLE = /^(unit|week|lecture|lec|module|part|chapter|section|topic|day|class|session)\s*[#.:-]?\s*\d+\s*$/i;

export function titleNamesSkill(title: string): boolean {
  return !CALENDAR_TITLE.test(title.trim());
}

/** Every template rule the unit misses. `index` is its 0-based place in the course. */
export function checkUnit(unit: PlanUnit, index: number): UnitFlag[] {
  const flags: UnitFlag[] = [];
  const hard = (rule: UnitRule, message: string) => flags.push({ rule, severity: "hard", message });
  const soft = (rule: UnitRule, message: string) => flags.push({ rule, severity: "soft", message });
  const { skills: S, segments: G, skillCheck: C } = UNIT_TEMPLATE;

  const lessons = unit.lessons;
  const skillCheck = unit.skillCheck ?? [];
  const skills = unit.skills ?? [];

  if (lessons.length === 0 && (unit.assessments.length > 0 || skillCheck.length > 0)) {
    hard("teaches_before_tests", "Graded work with no lesson that teaches it.");
  }

  const noPractice = lessons.filter((lesson) => (lesson.practice ?? []).length === 0);
  if (noPractice.length > 0) {
    hard(
      "segment_practice",
      `${noPractice.length} of ${lessons.length} lesson(s) have no practice questions: ${noPractice.map((l) => `"${l.title}"`).join(", ")}.`
    );
  }

  if (skills.length < S.min || skills.length > S.max) {
    hard("skills", `Has ${skills.length} skill(s); a unit needs ${S.min}-${S.max}.`);
  } else {
    const taught = new Set(lessons.flatMap((lesson) => lesson.skills ?? []));
    const untaught = skills.filter((skill) => !taught.has(skill));
    if (untaught.length > 0) hard("skills", `No lesson teaches: ${untaught.map((s) => `"${s}"`).join(", ")}.`);
  }

  if (lessons.length > 0 && skillCheck.length === 0 && unit.assessments.length === 0) {
    hard("closes_loop", "Ends without a skill check or any graded work.");
  } else if (skillCheck.length > 0 && (skillCheck.length < C.min || skillCheck.length > C.max)) {
    soft("closes_loop", `Skill check has ${skillCheck.length} question(s); aim for ${C.min}-${C.max}.`);
  }

  if (lessons.length > 0 && (lessons.length < G.min || lessons.length > G.max)) {
    soft(
      "segment_count",
      lessons.length < G.min
        ? `Only ${lessons.length} lesson(s); consider merging with a neighbouring unit (aim for ${G.min}-${G.max}).`
        : `${lessons.length} lessons; consider splitting at a skill boundary (aim for ${G.min}-${G.max}).`
    );
  }

  const capstones = unit.assessments.length;
  if (capstones > UNIT_TEMPLATE.maxCapstones) {
    soft("capstone_count", `${capstones} graded items; a unit with this many is often several units.`);
  }

  if (!titleNamesSkill(unit.title)) soft("skill_title", `"${unit.title}" names a slot in the calendar, not a skill.`);

  const firstCut = [...new Set(lessons.filter((l) => l.clip?.firstCut).map((l) => l.clip!.lectureTitle))];
  if (firstCut.length > 0) {
    soft("clip_timing", `Clips of ${firstCut.map((t) => `"${t}"`).join(", ")} were cut from a first-cut transcript; check their start and end against the video.`);
  }

  if (index > 0 && skillCheck.length > 0 && !skillCheck.some((q) => q.review)) {
    soft("skill_check_review", "Skill check doesn't review anything from earlier units.");
  }

  return flags;
}

// ------------------------------------------------- generated question checks

/** What the practice / skill-check model returns per question. */
export type RawGeneratedQuestion = {
  prompt: string;
  options: string[];
  correctOption: number;
  skill: string;
  /** Verbatim words from the source that the answer rests on. */
  sourceQuote: string;
};

const comparable = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

/**
 * A generated multiple-choice question, or null when it isn't usable: too few
 * or repeated options, no valid answer, or a sourceQuote that isn't actually
 * in the source (the question was invented rather than drawn from the material).
 */
export function acceptGeneratedQuestion(
  raw: RawGeneratedQuestion,
  sourceText: string,
  unitSkills: string[]
): { prompt: string; options: string[]; answer: string; skill: string | null } | null {
  const prompt = raw.prompt?.trim();
  const options = (raw.options ?? []).map((o) => o.trim()).filter(Boolean);
  if (!prompt || options.length < 3 || options.length > 5) return null;
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return null;
  const answer = options[raw.correctOption];
  if (answer === undefined) return null;

  const quote = comparable(raw.sourceQuote ?? "");
  if (quote.length < 12 || !comparable(sourceText).includes(quote)) return null;

  const skill = unitSkills.find((s) => s.toLowerCase() === raw.skill?.trim().toLowerCase()) ?? null;
  return { prompt, options, answer, skill };
}

/**
 * Review items for a skill check: questions already used as practice in the
 * earlier units, newest unit first, one per skill. Reused rather than
 * generated, so they are exactly as checked as the originals.
 */
export function pickReviewQuestions<Q extends { skill: string | null }>(earlierUnitsPractice: Q[][], count: number): Q[] {
  const picked: Q[] = [];
  const skills = new Set<string | null>();
  for (const unitPractice of [...earlierUnitsPractice].reverse()) {
    for (const question of unitPractice) {
      if (picked.length >= count) return picked;
      if (skills.has(question.skill)) continue;
      skills.add(question.skill);
      picked.push(question);
    }
  }
  return picked;
}

/** One line per flagged unit, hard rules first, for logs and the import summary. */
export function describeFlags(units: { title: string; flags: UnitFlag[] }[]): string[] {
  return units
    .filter((unit) => unit.flags.length > 0)
    .map((unit) => {
      const ordered = [...unit.flags].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "hard" ? -1 : 1));
      return `${unit.title}: ${ordered.map((f) => `${f.severity === "hard" ? "[must fix] " : ""}${f.message}`).join(" ")}`;
    });
}

// ------------------------------------------------------------ unit splitting

/** What the split-unit model returns: ids are "l<index>" lessons and "a<index>" assessments of the unit given. */
export type SplitAnswer = {
  units: { title: string; summary: string; skills: string[]; lessons: { lessonId: string; skills: string[] }[]; assessmentIds: string[] }[];
};

/** The model's split -> units, keeping every lesson and assessment exactly once and in order. */
export function unitsFromSplit(
  unit: PlanUnit,
  answer: SplitAnswer,
  /** Lesson indexes a unit may start at (each lecture's first clip); a start elsewhere moves back to the nearest one. */
  allowedStarts?: ReadonlySet<number>
): PlanUnit[] {
  const lessonIndex = (id: string) => (/^l\d+$/.test(id) ? Number(id.slice(1)) : -1);
  const proposed = (answer.units ?? []).filter((u) => u.lessons.length > 0);
  if (proposed.length === 0) return [unit];

  // Each proposed unit starts at its first lesson; everything up to the next start belongs to it.
  const starts = proposed
    .map((u) => ({ u, start: Math.min(...u.lessons.map((l) => lessonIndex(l.lessonId)).filter((i) => i >= 0)) }))
    .filter((p) => Number.isFinite(p.start))
    .sort((a, b) => a.start - b.start);
  if (starts.length === 0) return [unit];
  starts[0]!.start = 0;
  if (allowedStarts) {
    for (const s of starts) while (s.start > 0 && !allowedStarts.has(s.start)) s.start--;
    // Two units snapped to the same start: the later one's lessons now belong to the earlier.
    for (let k = starts.length - 1; k > 0; k--) {
      if (starts[k]!.start > starts[k - 1]!.start) continue;
      const [gone] = starts.splice(k, 1);
      const kept = starts[k - 1]!;
      kept.u = { ...kept.u, assessmentIds: [...kept.u.assessmentIds, ...gone!.u.assessmentIds] };
    }
  }

  const claimedSkills = new Map<number, string[]>();
  for (const u of proposed) for (const l of u.lessons) claimedSkills.set(lessonIndex(l.lessonId), l.skills);

  const units: PlanUnit[] = starts.map(({ u, start }, k) => {
    const end = starts[k + 1]?.start ?? unit.lessons.length;
    const skills = cleanSkills(u.skills).slice(0, UNIT_TEMPLATE.skills.max);
    const lessons = unit.lessons.slice(start, end).map((lesson, j) => ({
      ...lesson,
      skills: matchSkills(claimedSkills.get(start + j) ?? [], skills),
    }));
    return { title: u.title.trim() || unit.title, summary: u.summary.trim() || undefined, skills, lessons, assessments: [] };
  });

  const placed = new Set<number>();
  starts.forEach(({ u }, k) => {
    for (const id of u.assessmentIds) {
      const i = /^a\d+$/.test(id) ? Number(id.slice(1)) : -1;
      const assessment: PlanAssessment | undefined = unit.assessments[i];
      if (!assessment || placed.has(i)) continue;
      placed.add(i);
      units[k]!.assessments.push(assessment);
    }
  });
  unit.assessments.forEach((assessment, i) => {
    if (!placed.has(i)) units.at(-1)!.assessments.push(assessment);
  });
  return units.filter((u) => u.lessons.length > 0);
}
