import { structuredCall, type ContentBlock } from "@/lib/ingest/ai";
import type { ExtractedQuestion } from "@/lib/ingest/types";
import { isValidShortAnswer, normalizeShortAnswer } from "@/lib/quiz/grading";
import { parseChoicesJson, asStringChoices } from "@/lib/quiz/parse";
import {
  orderingChoicesFromConfig,
  parseOrderingAnswerKey,
  parseOrderingChoices,
  sanitizeOrder,
  shuffledDisplayOrder,
} from "@/lib/quiz/ordering";
import {
  AUTOGRADABLE_QUESTION_TYPES,
  isAutogradableQuestionType,
  type AutogradableQuestionType,
  type QuestionType,
} from "@/lib/quiz/types";

// Question extraction (AI, validated by code): a problem set plus its answer
// key in, gradable questions out. A question with no answer key anywhere in
// the source is dropped, never invented. Points are rescaled to total 100.

/** Raw shape from the model; choicesJson avoids invalid object schemas in structured output. */
type RawQuestion = {
  position: number;
  promptText: string;
  questionType: QuestionType;
  choicesJson: string;
  answerKey: string;
  points: number;
  needsReview: boolean;
};

const IMPORTABLE_QUESTION_TYPES: QuestionType[] = [...AUTOGRADABLE_QUESTION_TYPES, "free_response"];

const QUESTIONS_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          position: { type: "integer" },
          promptText: { type: "string" },
          questionType: {
            type: "string",
            enum: IMPORTABLE_QUESTION_TYPES,
          },
          choicesJson: { type: "string" },
          answerKey: { type: "string" },
          points: { type: "integer" },
          needsReview: { type: "boolean" },
        },
        required: [
          "position",
          "promptText",
          "questionType",
          "choicesJson",
          "answerKey",
          "points",
          "needsReview",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
};

const STRING_ARRAY_CHOICE_TYPES = new Set<AutogradableQuestionType>([
  "multiple_choice",
  "multiple_select",
  "true_false",
]);

const PLAIN_ANSWER_TYPES = new Set<AutogradableQuestionType>([
  "short_answer",
  "symbolic_expression",
  "equation_input",
]);

function normalizeKey(value: string): string {
  return value.trim().toLowerCase();
}

function isValidJson(value: string): boolean {
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/** Raw LLM points can be non-integer/out-of-range garbage; the actual 100-point total gets enforced afterward by redistributePointsToTotal regardless. */
function sanitizePoints(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return Math.round(raw);
}

function normalizeBuiltQuestion(raw: RawQuestion): ExtractedQuestion | null {
  const { questionType, needsReview, promptText, position } = raw;
  const points = sanitizePoints(raw.points);

  if (questionType === "free_response") {
    const referenceAnswer = (raw.answerKey ?? "").trim();
    if (!referenceAnswer) return null;
    return {
      position,
      promptText,
      questionType,
      choices: null,
      answerKey: referenceAnswer,
      points,
      needsReview,
    };
  }

  if (!isAutogradableQuestionType(questionType)) return null;

  let key = (raw.answerKey ?? "").trim();
  if (!key) return null;

  let choices = parseChoicesJson(raw.choicesJson);
  const stringChoices = asStringChoices(choices);

  if (questionType === "true_false") {
    choices = stringChoices && stringChoices.length >= 2 ? stringChoices : ["True", "False"];
    const tfChoices = asStringChoices(choices)!;
    if (!tfChoices.some((c) => normalizeKey(c) === normalizeKey(key))) {
      const letter = key.toLowerCase();
      if (letter === "t" || letter === "true") key = "True";
      else if (letter === "f" || letter === "false") key = "False";
      else return null;
    }
  }

  if (questionType === "multiple_select") {
    if (!stringChoices || stringChoices.length === 0) return null;
    try {
      const parsed = JSON.parse(key) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        key = JSON.stringify(parsed.map(String));
      } else {
        const parts = key.split(/[,|]/).map((s) => s.trim()).filter(Boolean);
        if (parts.length === 0) return null;
        key = JSON.stringify(parts);
      }
    } catch {
      const parts = key.split(/[,|]/).map((s) => s.trim()).filter(Boolean);
      if (parts.length === 0) return null;
      key = JSON.stringify(parts);
    }
  }

  if (questionType === "multiple_choice") {
    const options =
      stringChoices ??
      (choices && typeof choices === "object" && !Array.isArray(choices)
        ? (choices as { options?: string[] }).options
        : null);
    if (!options || options.length === 0) return null;
    choices = options;
    const letterMatch = key.match(/^[\(\[]?\s*([A-Ea-e])\s*[\)\].:\-\s]*$/);
    if (letterMatch) {
      const idx = letterMatch[1]!.toUpperCase().charCodeAt(0) - 65;
      if (idx >= 0 && idx < options.length) key = options[idx]!;
    }
    if (!options.some((c) => normalizeKey(c) === normalizeKey(key))) {
      return null;
    }
  }

  if (questionType === "ordering") {
    const config = parseOrderingChoices(choices);
    if (!config || config.items.length < 2) return null;
    const correct = parseOrderingAnswerKey(key);
    if (!correct || correct.length < 2) return null;
    const sanitizedCorrect = sanitizeOrder(correct, config.items);
    let displayOrder = sanitizeOrder(config.displayOrder, config.items);
    if (
      displayOrder.length === sanitizedCorrect.length &&
      displayOrder.every((v, i) => v === sanitizedCorrect[i])
    ) {
      displayOrder = shuffledDisplayOrder(config.items, sanitizedCorrect);
    }
    choices = orderingChoicesFromConfig({ items: config.items, displayOrder });
    key = JSON.stringify(sanitizedCorrect);
  }

  if (PLAIN_ANSWER_TYPES.has(questionType)) {
    choices = null;
    const trimmed = normalizeShortAnswer(key);
    if (!isValidShortAnswer(trimmed)) return null;
    key = trimmed;
  }

  // Every remaining type (matching, numeric, cloze, ...) needs a JSON answer key.
  if (!PLAIN_ANSWER_TYPES.has(questionType) && !STRING_ARRAY_CHOICE_TYPES.has(questionType) && !isValidJson(key)) {
    return null;
  }

  return {
    position,
    promptText,
    questionType,
    choices,
    answerKey: key,
    points,
    needsReview,
  };
}

/**
 * The LLM assigns points per question in one pass over the whole file, but
 * some questions can still be dropped afterward (invalid answer key, etc.),
 * and its numbers are never trusted to add up exactly. Rescales whatever
 * survived proportionally to the target total, then fixes the rounding
 * remainder onto the highest-point (hardest) questions first so the total
 * lands exactly on 100 without flattening the difficulty weighting.
 */
export function redistributePointsToTotal<T extends { points: number }>(
  questions: T[],
  total = 100
): T[] {
  if (questions.length === 0) return questions;

  const rawSum = questions.reduce((sum, q) => sum + q.points, 0);
  const scale = rawSum > 0 ? total / rawSum : total / questions.length;

  const scaled = questions.map((q) => ({
    ...q,
    points: rawSum > 0 ? Math.max(1, Math.round(q.points * scale)) : Math.max(1, Math.round(scale)),
  }));

  let drift = total - scaled.reduce((sum, q) => sum + q.points, 0);
  if (drift === 0) return scaled;

  // Order by current points descending (hardest/highest-weighted first) so a
  // remainder or overshoot correction concentrates on those rather than
  // diluting the easiest questions' already-small weight.
  const order = [...scaled.keys()].sort((a, b) => scaled[b]!.points - scaled[a]!.points);
  // Bounded rather than `while (drift !== 0)`: if there are more questions
  // than `total` points, every question can hit the points>0 floor before
  // drift reaches zero, which would otherwise spin forever.
  for (let i = 0; drift !== 0 && i < order.length * Math.abs(drift) + order.length; i += 1) {
    const idx = order[i % order.length]!;
    if (drift > 0) {
      scaled[idx]!.points += 1;
      drift -= 1;
    } else if (scaled[idx]!.points > 0) {
      scaled[idx]!.points -= 1;
      drift += 1;
    }
  }

  return scaled;
}

const IMPORT_PROMPT = `Read the source and extract questions a student can answer interactively — either auto-gradable questions, or open-ended questions that come with a reference answer in the source.

Use any of these questionType values — pick the best fit for each item's format:

Selection & arrangement:
- multiple_choice: one correct option. choicesJson = JSON array of option texts. answerKey = exact correct option text.
- true_false: choicesJson = ["True","False"]. answerKey = "True" or "False".
- multiple_select: choicesJson = all options. answerKey = JSON array string of correct option texts.
- inline_dropdown: promptText MUST include {{b1}}, {{b2}}, etc. matching blank ids. choicesJson = {"blanks":[{"id":"b1","options":["a","b"]}]}. answerKey = JSON object mapping blank id → correct option.
- multi_blank: promptText MUST include {{b1}}, {{b2}}, or ___ for each blank. choicesJson = {"blankIds":["b1","b2"]}. answerKey = JSON object blankId→answer.
- matching: choicesJson = {"left":["L1"],"right":["R1"]}. answerKey = JSON object mapping left → right.
- categorization: choicesJson = {"categories":["Cat A"],"items":["Item 1"]}. answerKey = JSON object mapping item → category.
- ordering: choicesJson = {"items":["Step A","Step B","Step C"],"displayOrder":["Step C","Step A","Step B"]} (displayOrder = shuffled order shown to student). answerKey = JSON array of correct sequence e.g. ["Step A","Step B","Step C"]. Legacy: choicesJson may be a JSON array of items — displayOrder will be auto-shuffled if it matches the answer.
- hottext: choicesJson = {"passage":"...","terms":["word1"]}. answerKey = JSON array of correct highlighted terms.
- choice_grid: choicesJson = {"rows":["R1"],"cols":["C1"],"options":["O1"]}. answerKey = JSON object row→{col:option}.

Text entry:
- short_answer: choicesJson = "null". answerKey = regex pattern (plain text or | alternates, case-insensitive).
- multi_blank: choicesJson = {"blankIds":["b1"]}. answerKey = JSON object blankId→answer (regex per blank).
- cloze: choicesJson = {"segments":[{"type":"text","value":"..."},{"type":"blank","id":"b1"}]}. answerKey = JSON object.
- keyword_scored: choicesJson = "null". answerKey = {"keywords":["term1"],"minKeywords":1} as JSON string.

Numeric:
- numeric_tolerance: choicesJson = "null". answerKey = {"value":3.14,"tolerance":0.01}.
- matrix_whole: choicesJson = {"rows":2,"cols":2}. answerKey = {"matrix":[[1,2],[3,4]]}.
- matrix_per_cell: choicesJson = {"rows":2,"cols":2}. answerKey = {"cells":{"0,0":1}}.
- vector: choicesJson = {"dimensions":3}. answerKey = {"vector":[1,2,3]}.
- integer: choicesJson = "null". answerKey = {"value":42}.
- significant_figures: choicesJson = "null". answerKey = {"value":3.14,"sigFigs":3}.
- number_with_units: choicesJson = "null". answerKey = {"value":9.8,"unit":"m/s^2"}.
- slider: choicesJson = {"min":0,"max":100,"step":1}. answerKey = {"value":50,"tolerance":1}.

Symbolic & math:
- symbolic_expression / equation_input: choicesJson = "null". answerKey = canonical expression string.
- form_constrained_algebra: choicesJson = "null". answerKey = {"pattern":"...","example":"2x^2+1"}.
- antiderivative: choicesJson = "null". answerKey = {"expression":"x^2 + C","allowConstant":true}.
- interval_set_list: choicesJson = "null". answerKey = {"type":"interval","value":"(0,1)"}.

Open-ended (only when a reference answer for that item is available somewhere in the source):
- free_response: for essay, short-answer-explanation, proof, or derivation questions that are NOT auto-gradable. choicesJson = "null". answerKey = a complete, well-written model answer to the question itself.

Rules:
- points: every question in this file is worth some share of the quiz's 100-point total. Assign each question a point value (positive integer) that reflects how difficult it is RELATIVE TO THE OTHERS in this same file - a quick recall/definition question is worth fewer points than a multi-step derivation, proof, or question requiring synthesis of several concepts. Do not just split evenly; a set of otherwise-similar questions with one clear standout in difficulty should have that one weighted noticeably higher. Your point values do not need to sum to exactly 100 - they get rescaled proportionally afterward - but get the RELATIVE weighting right, since that ratio is what survives the rescale.
- choicesJson is ALWAYS a JSON-encoded string: use "null" when there is no config, or a JSON array/object as above.
- answerKey is always a string (JSON-encoded when the type requires structured answers).
- Every question MUST have a usable answerKey. If you cannot determine the answer, OMIT the question.
- The source may span multiple files, each marked with a "--- Source file: ... ---" header — one is the problem set, others may be a separate answer key / solutions document. Match each question to its reference answer by problem number and wording across ALL provided files, not just the file the question text came from, before deciding an answer is unavailable.
- For open-ended questions specifically: only extract them as free_response if a reference answer/solution for that exact item exists somewhere in the provided source(s). Do NOT invent or guess a reference answer that isn't there — if none exists in any provided file, OMIT the question entirely rather than fabricating one.
- The free_response answerKey is shown to the student directly, as "the" answer — it is never TA-facing grading notes. If the source's reference material is written as grading instructions (e.g. "Award full credit if the student mentions X", "Look for Y and Z", a point-by-point rubric) rather than an actual answer, rewrite it into the direct model answer that rubric describes — do not copy rubric/grading language verbatim. If the source already gives a genuine model answer or worked solution, use it near-verbatim instead of rewriting it. Set needsReview = true whenever you had to rewrite rubric-style material into a direct answer, paraphrase, or condense — false when the source's own answer text is usable essentially as-is.
- promptText, and the free_response answerKey: preserve meaningful source formatting as GitHub-flavored Markdown — fence code/pseudocode with triple backticks (add a language hint when known), render tabular data as a Markdown pipe table, keep paragraph breaks and lists. Do not flatten code or a table into a single run-on line of prose.
- needsReview: true when you inferred the answer — false when verbatim from the source.
- position: 1-based order matching the source.

Empty "questions" is correct when no gradable items exist.`;

/**
 * Gradable questions from a quiz/homework file (and any answer-key files in
 * the same content blocks). Empty when nothing gradable was found.
 */
/** Textbook exercises come with no answer key: Opus works the answers out, and every one is flagged for staff review. */
const WRITE_ANSWERS_RULE = `\n\nOVERRIDE for this homework: its questions are textbook exercises and no answer key is provided. Do NOT omit a question for lack of a reference answer. Work out each answer yourself, carefully: use an auto-gradable type when the answer is a number, expression or choice; otherwise use free_response with a complete, correct model answer (for a proof, the proof). Set needsReview = true on every question.`;

export async function extractQuestions(
  course: { title: string; department: string },
  fileName: string,
  contentBlocks: ContentBlock[],
  options: { writeAnswers?: boolean } = {}
): Promise<ExtractedQuestion[]> {
  if (contentBlocks.length === 0) return [];
  const parsed = await structuredCall<{ questions: RawQuestion[] }>({
    label: "quiz-questions",
    maxTokens: 32000,
    timeoutMs: 5 * 60 * 1000,
    schema: QUESTIONS_SCHEMA,
    content: [
      ...contentBlocks,
      {
        type: "text",
        text: `This is a quiz, homework, exam, or practice-problem file ("${fileName}") from the course "${course.title}" (${course.department}).\n\n${IMPORT_PROMPT}${options.writeAnswers ? WRITE_ANSWERS_RULE : ""}`,
      },
    ],
  });

  const built = (parsed.questions ?? [])
    .filter((q) => q.promptText?.trim())
    .sort((a, b) => a.position - b.position)
    .map(normalizeBuiltQuestion)
    .filter((q): q is ExtractedQuestion => q !== null);
  return redistributePointsToTotal(built);
}
