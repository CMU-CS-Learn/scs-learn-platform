import { structuredCall } from "@/lib/ingest/ai";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import {
  groupingFromOutlineAnswers,
  planFromClassification,
  type Classification,
  type FileForModel,
  type Grouping,
  type LessonPlan,
  type Unclassified,
  type UnitLessons,
} from "@/lib/ingest/plan";
import { UNIT_TEMPLATE } from "@/lib/ingest/unit-template";
import {
  isGradedCategory,
  type CoursePlan,
  type ImportContext,
  type Source,
  type StagedFile,
} from "@/lib/ingest/types";

// Structure (AI, checked by code): files -> units -> lessons.
//  1. Manager call: every file's title/category/summary in, units as file-id
//     lists out. With an instructor outline, the call only sorts files into
//     the instructor's units instead.
//  2. Worker calls, one per unit in parallel: the unit's lessons.
//  3. Code enforces what prompts only ask for: known ids, one home per file,
//     duplicates linked rather than repeated, review units last.

const UNIT_WORKER_CONCURRENCY = 4;

const UNCLASSIFIED_SCHEMA = {
  type: "array",
  items: {
    type: "object",
    properties: { driveFileId: { type: "string" }, name: { type: "string" }, reason: { type: "string" } },
    required: ["driveFileId", "name", "reason"],
    additionalProperties: false,
  },
};

const GROUPING_SCHEMA = {
  type: "object",
  properties: {
    units: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          order: { type: "integer" },
          fileIds: { type: "array", items: { type: "string" } },
        },
        required: ["title", "order", "fileIds"],
        additionalProperties: false,
      },
    },
    unclassified: UNCLASSIFIED_SCHEMA,
  },
  required: ["units", "unclassified"],
  additionalProperties: false,
};

const SCAFFOLD_SCHEMA = {
  type: "object",
  properties: {
    assignments: {
      type: "array",
      items: {
        type: "object",
        properties: { driveFileId: { type: "string" }, unitNumber: { type: "integer" } },
        required: ["driveFileId", "unitNumber"],
        additionalProperties: false,
      },
    },
    unclassified: UNCLASSIFIED_SCHEMA,
  },
  required: ["assignments", "unclassified"],
  additionalProperties: false,
};

const UNIT_LESSONS_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    skills: { type: "array", items: { type: "string" } },
    lessons: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          order: { type: "integer" },
          type: { type: "string", enum: ["lesson", "quiz"] },
          videoFileIds: { type: "array", items: { type: "string" } },
          contentFileIds: { type: "array", items: { type: "string" } },
          fileTabFileIds: { type: "array", items: { type: "string" } },
          quizFileIds: { type: "array", items: { type: "string" } },
          skills: { type: "array", items: { type: "string" } },
        },
        required: ["title", "order", "type", "videoFileIds", "contentFileIds", "fileTabFileIds", "quizFileIds", "skills"],
        additionalProperties: false,
      },
    },
    unclassified: UNCLASSIFIED_SCHEMA,
    duplicates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          driveFileId: { type: "string" },
          duplicateOfDriveFileId: { type: "string" },
          reason: { type: "string" },
        },
        required: ["driveFileId", "duplicateOfDriveFileId", "reason"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "skills", "lessons", "unclassified", "duplicates"],
  additionalProperties: false,
};

function filesForModel(staged: StagedFile[]): FileForModel[] {
  return staged.map(({ file, analysis }) => ({
    driveFileId: file.id,
    fileName: file.name,
    mimeType: file.mimeType,
    folderPathHint: file.folderPath.join("/") || null,
    title: analysis.title,
    category: analysis.category,
    type: isGradedCategory(analysis.category) ? "quiz" : "lesson",
    topicSummary: analysis.topicSummary || null,
    ...(file.metadata ? { lectureMetadata: file.metadata } : {}),
  }));
}

const METADATA_NOTE = `\n\nSome lecture recordings carry "lectureMetadata": fields the video team recorded with that recording (often a lecture number, title and recording date). It is a strong signal: use it to decide which unit a recording belongs to, and use its lecture numbers and dates to order recordings and units in course order.`;

/** How the prompts name the files, and any source-specific reading of folderPathHint. */
function sourceWording(source: Source): { files: string; hintNote: string } {
  switch (source.kind) {
    case "drive":
      return { files: "Google Drive files", hintNote: "" };
    case "github":
      return { files: "files from a GitHub repository", hintNote: "" };
    case "mixed":
    case "web":
      return {
        files: source.kind === "web" ? "files and pages from a course website" : "course files from several places (a Drive folder, a GitHub repository and/or a course website)",
        hintNote: `\n\n${source.kind === "web" ? "These files come from a course website, so" : "For files found on a course website,"} "folderPathHint" is the page each file was linked from followed by the text around the link - often its row in the course schedule (e.g. "Schedule/Lecture 5 | Dynamic programming | slides"). Unlike a folder name, a schedule row is a strong signal: use it to decide both which unit a file belongs to and where that unit falls in the course order.`,
      };
  }
}

// ------------------------------------------------------------------ manager

/** Manager pass: decides units and their order from every file's metadata. */
async function groupIntoUnits(
  course: ImportContext["course"],
  wording: ReturnType<typeof sourceWording>,
  files: FileForModel[]
): Promise<Grouping> {
  const parsed = await structuredCall<Grouping>({
    label: "organize-units",
    maxTokens: 16000,
    timeoutMs: 5 * 60 * 1000,
    schema: GROUPING_SCHEMA,
    content: `You are grouping a flat list of ${wording.files} into course units for "${course.title}" (${course.department}). Folder layout is NOT authoritative — instructors dump materials in arbitrary folders. Use each file's content-derived title, category, and topicSummary to decide grouping. "folderPathHint" is only a weak cohesion signal when topics are otherwise ambiguous.

Build **units** — coherent topics for the semester (typically ~8–20, not one unit per file). Cross-folder files on the same topic belong in the same unit. Do not decide lesson-level structure within a unit yet — just which files belong together.

Every unit follows one learner-first template: it teaches ${UNIT_TEMPLATE.skills.min}-${UNIT_TEMPLATE.skills.max} related skills through about ${UNIT_TEMPLATE.segments.min}-${UNIT_TEMPLATE.segments.max} teaching items (lectures, notes, readings, guided labs), then tests them with at most ${UNIT_TEMPLATE.maxCapstones} graded items (homework, quiz, lab, programming assignment). So:
- Never make a unit out of graded work alone (a lone lab, homework set or exam). Put graded work in the unit whose teaching material covers the skills it needs.
- A step-by-step tutorial lab counts as teaching material; an independent assignment counts as graded work.
- A unit with far more skills or teaching items than the template is probably two units; a unit with a single short lecture probably belongs with its neighbour.
- Title each unit by what a learner can do or understand after it ("Writing your own functions", "Streaming data with Kafka"), never by its slot in the calendar ("Week 4", "Lecture 5").
- Course logistics (syllabus, office hours, grading policy, due-date calendars) are not unit content: put them in unclassified.

Rules:
- Every driveFileId you place must appear in the input list. Never invent IDs.
- Each file ID appears in exactly one unit's fileIds (or in "unclassified").
- Unclassified: administrative junk, unrelated files, or anything that shouldn't become student-facing content — with a short reason. Do NOT leave practice-problem or homework files unclassified merely because they're assessments — group them into the unit their topic belongs to.
- Unit titles should be specific and descriptive (not "Unit 1" unless that is genuinely all that is known).
- Ordering is a hard constraint, not a rough guess: assign "order" 1-based strictly by pedagogical prerequisite sequence - a unit must never precede another unit whose content it actually depends on. Use every file's topicSummary to work out which topics are foundational (assumed as background elsewhere) and which build on top of another topic - order foundational topics first. If unit A's files build on, extend, or apply a concept that unit B's files introduce from scratch, unit B must be ordered before unit A, even if unit A's files otherwise look earlier alphabetically, chronologically, or by folder. Do not fall back to input-list order or folder order except as a last resort when two topics are genuinely independent - in that case list order is fine as a tiebreaker.
- Recitations, discussion sections, reviews, and other companion content explicitly numbered against a lecture/week (fileName or title containing e.g. "Recitation 4", "Week 3", "Lecture 12") reinforce that same numbered week's material - they belong in the SAME unit as the lecture content they accompany. Treat that embedded number as a strong signal of where the file actually falls in the course timeline, and do not let prerequisite-style reasoning from topicSummary alone scatter it into a much later or earlier unit - a recitation merely touching on, applying, or reviewing a concept is not grounds to relocate it away from its numbered week. Only override the numbering when the file's actual content contradicts it outright (e.g. mislabeled, or a template reused verbatim from a different week). When several files carry explicit sequence numbers, preserve their relative numeric order unless there is unambiguous evidence the numbering itself is wrong.
- A cumulative/final course review, final-exam review, or end-of-semester wrap-up unit (one that revisits material across the whole course rather than introducing or applying one specific topic) is a special case: it does NOT get ordered by which topic it happens to touch on first, or by prerequisite reasoning at all. It belongs LAST, after every other unit, because pedagogically a course-wide review always comes at the end regardless of which topics it reviews. Give it the single highest "order" value of all units.
- Two units covering the same or substantially overlapping topic is always a mistake, never a valid outcome - merge them into ONE unit instead. This is the single most common way this task goes wrong: a lecture's files and a separately-titled recitation/practice-problem/extra-materials file on that exact same topic getting split into two similarly-titled units (e.g. "Evolutionary Trees..." and, separately, "Evolutionary Trees... (Continued)" or any other near-duplicate title) instead of one. Before assigning a file to a new unit, check whether an existing unit already covers that same topic and put it there instead of creating a near-duplicate.
- Before finalizing, re-check your own proposed unit list for exactly these failure modes: (1) any two units whose titles or file topics substantially overlap - merge them; (2) any unit ordered after another that is actually a prerequisite it depends on - fix the ordering; (3) any numbered recitation/lecture/week file detached from its own numbered week's unit - move it back; (4) any cumulative/final review unit that doesn't have the highest order of all units - fix it. Fix every instance you find before returning your answer.${wording.hintNote}

Files (JSON):
${JSON.stringify(files, null, 2)}`,
  });
  return { units: parsed.units ?? [], unclassified: parsed.unclassified ?? [] };
}

/**
 * Manager pass for an instructor outline: the model only says which of the
 * instructor's units each file belongs to, by number, so it can't rename or
 * invent units.
 */
async function sortIntoOutline(
  course: ImportContext["course"],
  wording: ReturnType<typeof sourceWording>,
  unitTitles: string[],
  files: FileForModel[]
): Promise<Grouping> {
  const numberedUnits = unitTitles.map((title, i) => ({ unitNumber: i + 1, title }));
  const parsed = await structuredCall<{
    assignments?: { driveFileId: string; unitNumber: number }[];
    unclassified?: Unclassified[];
  }>({
    label: "organize-scaffold-units",
    maxTokens: 16000,
    timeoutMs: 5 * 60 * 1000,
    schema: SCAFFOLD_SCHEMA,
    content: `You are sorting a flat list of ${wording.files} into the units of "${course.title}" (${course.department}). The instructor has already decided the units and their order. Do NOT invent, rename, merge, split, or reorder units. Your only job is to say which of the instructor's units each file belongs to.

Use each file's content-derived title, category, and topicSummary to decide. "folderPathHint" is only a weak signal; folder names that match a unit title are a moderate signal.

Rules:
- Reference a unit ONLY by its unitNumber from the list below.
- Every driveFileId you use must appear in the input list. Never invent IDs.
- Each file appears at most once: either in "assignments" or in "unclassified".
- Homework, quizzes, practice problems, and recitations go in the unit whose topic they cover. Do not leave them unclassified for being assessments.
- Recitations or reviews numbered against a lecture/week go with that week's unit.
- A cumulative/final review goes in the last unit unless the instructor named a review unit.
- Unclassified: administrative junk, unrelated files, or anything that fits none of the instructor's units, with a short reason. Prefer the closest unit over unclassified when a file is genuine course content.

Instructor's units (JSON):
${JSON.stringify(numberedUnits, null, 2)}${wording.hintNote}

Files (JSON):
${JSON.stringify(files, null, 2)}`,
  });
  return groupingFromOutlineAnswers(unitTitles, files, parsed.assignments ?? [], parsed.unclassified ?? []);
}

// ------------------------------------------------------------------ workers

/** Worker pass: the lessons inside one already-decided unit. */
async function buildUnitLessons(
  course: ImportContext["course"],
  unitTitle: string,
  files: FileForModel[]
): Promise<UnitLessons> {
  const parsed = await structuredCall<UnitLessons>({
    label: "organize-unit-lessons",
    maxTokens: 16000,
    timeoutMs: 3 * 60 * 1000,
    schema: UNIT_LESSONS_SCHEMA,
    content: `You are building lesson-level structure for one unit, "${unitTitle}", of "${course.title}" (${course.department}). These files were already grouped into this unit; your job is only to decide the lessons within it.

First, the unit's overview:
- summary: one or two plain sentences telling a learner what this unit is for and why it matters. No course logistics.
- skills: ${UNIT_TEMPLATE.skills.min}-${UNIT_TEMPLATE.skills.max} short "you'll be able to…" statements of what a learner can do after this unit, drawn from what the files actually teach (e.g. "Return a value from a function instead of printing it"). Each starts with a verb. No more than ${UNIT_TEMPLATE.skills.max}.

Then build:
1. **Content lessons** (type "lesson") — one lesson per teaching topic inside this unit. Bundle related materials into ONE lesson:
   - videoFileIds: lecture recordings / docs whose purpose is a video link (Lesson Content tab).
   - contentFileIds: notes, readings, handouts, transcripts to show as lesson content (HTML notes under Lesson Content).
   - fileTabFileIds: slide decks, lecture PDFs, supplemental files for the Lesson Files tab.
   Prefer one rich lesson over many tiny single-file lessons when materials cover the same topic.
2. **Quiz lessons** (type "quiz") — homework, exams, practice problem sets. Put assessment files in quizFileIds. Prefer a PDF (or other fully readable format) as the first quizFileId when the same set exists in multiple formats; list other formats of that same set under "duplicates" pointing at that survivor. If a separate file is the answer key / solutions / rubric for that same problem set (e.g. "HW3_solutions.pdf" alongside "HW3.pdf"), put it in quizFileIds too, AFTER the problem file — it is a different document, not a format duplicate, so it does NOT go in "duplicates". Leave video/content/fileTab arrays empty for quizzes. Leave quizFileIds empty for content lessons.

Rules:
- skills on each content lesson: the unit skills (copied exactly from your skills list) that lesson teaches. Every unit skill should be taught by at least one content lesson. Quiz lessons: empty skills.
- Every driveFileId you place must appear in the input list. Never invent IDs.
- Each file ID appears in at most one lesson role array (or in duplicates / unclassified).
- Duplicates: same lecture/assignment saved as both .pptx and .pdf (etc.) — keep ONE survivor in a lesson array; put the rest in "duplicates" with duplicateOfDriveFileId pointing at the survivor. Prefer PDF when choosing among equivalent formats. A solutions/answer-key file is never a duplicate of its problem file — group it in quizFileIds instead (see above).
- Unclassified: administrative junk, unrelated files, or anything that shouldn't become student-facing lesson content — with a short reason. Do NOT leave practice-problem or homework files unclassified when they clearly belong with a quiz lesson — put them in quizFileIds (or duplicates of that quiz).
- Lesson titles should be specific and descriptive (not "Lesson 1" unless that is genuinely all that is known).
- Assign "order" 1-based by pedagogical sequence within this unit only, using each file's topicSummary; fall back to input-list order only when two lessons are genuinely independent.
- Recitations, discussion sections, and reviews numbered against a specific lecture/week stay ordered immediately alongside that lecture's lesson.

Files (JSON):
${JSON.stringify(files, null, 2)}`,
  });
  return {
    summary: parsed.summary ?? "",
    skills: parsed.skills ?? [],
    lessons: parsed.lessons ?? [],
    unclassified: parsed.unclassified ?? [],
    duplicates: parsed.duplicates ?? [],
  };
}

async function classifyWithAi(
  ctx: ImportContext,
  staged: StagedFile[],
  outline: string[]
): Promise<Classification> {
  const course = ctx.course;
  const files = filesForModel(staged);
  const baseWording = sourceWording(ctx.source);
  const wording = files.some((f) => f.lectureMetadata) ? { ...baseWording, hintNote: baseWording.hintNote + METADATA_NOTE } : baseWording;
  const fileById = new Map(files.map((f) => [f.driveFileId, f]));

  const grouping =
    outline.length > 0
      ? await sortIntoOutline(ctx.course, wording, outline, files)
      : await groupIntoUnits(ctx.course, wording, files);

  // The prompt asks for one unit per file; enforce it, or one file becomes
  // near-duplicate lessons in two units.
  const claimed = new Set<string>();
  for (const unit of grouping.units) {
    unit.fileIds = unit.fileIds.filter((id) => {
      if (!fileById.has(id) || claimed.has(id)) return false;
      claimed.add(id);
      return true;
    });
  }

  const results = await mapWithConcurrencyLimit(grouping.units, UNIT_WORKER_CONCURRENCY, async (unit) => {
    const unitFiles = unit.fileIds.map((id) => fileById.get(id)!);
    if (unitFiles.length === 0) return { unit, plan: { lessons: [], unclassified: [], duplicates: [] } };
    try {
      return { unit, plan: await buildUnitLessons(course, unit.title, unitFiles) };
    } catch (error) {
      // One failed unit (a refusal, a transient error) must not sink the
      // others: its files go to unclassified and the import continues.
      const message = error instanceof Error ? error.message : String(error);
      console.error(`structure: unit "${unit.title}" failed, its ${unitFiles.length} file(s) are unclassified:`, message);
      const plan: UnitLessons = {
        lessons: [],
        unclassified: unitFiles.map((f) => ({
          driveFileId: f.driveFileId,
          name: f.fileName,
          reason: `Unit-level classification failed: ${message}`,
        })),
        duplicates: [],
      };
      return { unit, plan };
    }
  });

  return {
    units: results.map(({ unit, plan }) => ({
      title: unit.title,
      order: unit.order,
      lessons: plan.lessons,
      summary: plan.summary,
      skills: plan.skills,
    })),
    unclassified: [...grouping.unclassified, ...results.flatMap((r) => r.plan.unclassified)],
    duplicates: results.flatMap((r) => r.plan.duplicates),
  };
}

// ------------------------------------------------------------- no-AI paths

function oneLessonPerFile(staged: StagedFile[]): LessonPlan[] {
  // Everything is a content lesson: a quiz would need AI question extraction.
  return staged.map(({ file, analysis }, i) => ({
    title: analysis.title,
    order: i + 1,
    type: "lesson",
    videoFileIds: [],
    contentFileIds: [],
    fileTabFileIds: [file.id],
    quizFileIds: [],
  }));
}

/**
 * DRIVE_IMPORT_SKIP_AI: one unit of one-file lessons, or with an outline, each
 * file in the unit whose title matches one of its folder names (else the first).
 */
function classifyWithoutAi(staged: StagedFile[], outline: string[]): Classification {
  if (outline.length === 0) {
    return { units: [{ title: "Course Materials", order: 1, lessons: oneLessonPerFile(staged) }], unclassified: [], duplicates: [] };
  }
  const keys = outline.map((t) => t.trim().toLowerCase());
  const filesByUnit = outline.map(() => [] as StagedFile[]);
  for (const entry of staged) {
    const folders = entry.file.folderPath.map((p) => p.trim().toLowerCase());
    const match = keys.findIndex((k) => folders.includes(k));
    filesByUnit[match >= 0 ? match : 0]!.push(entry);
  }
  return {
    units: outline.map((title, i) => ({ title, order: i + 1, lessons: oneLessonPerFile(filesByUnit[i]!) })),
    unclassified: [],
    duplicates: [],
  };
}

/** Structure step: staged files (+ optional instructor outline) -> CoursePlan. */
export async function buildCoursePlan(
  ctx: ImportContext,
  staged: StagedFile[],
  options: { outline: string[]; skipAi: boolean }
): Promise<CoursePlan> {
  const { outline } = options;
  if (staged.length === 0) return planFromClassification({ units: [], unclassified: [], duplicates: [] }, [], outline);

  const classification = options.skipAi
    ? classifyWithoutAi(staged, outline)
    : await classifyWithAi(ctx, staged, outline);
  return planFromClassification(classification, staged, outline);
}
