import { GOOGLE_FORM_MIME } from "@/lib/google/drive";
import { structuredCall } from "@/lib/ingest/ai";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { classificationContent } from "@/lib/ingest/normalize";
import { cleanFilenameTitle } from "@/lib/ingest/plan";
import type {
  FileAnalysis,
  FileCategory,
  ImportContext,
  ResolvedFile,
  SourceFile,
  StagedFile,
} from "@/lib/ingest/types";

// Classify (AI): one Claude call per readable file, reading only its opening
// pages, to learn its title, category and topic. Unreadable files, videos and
// Google Slides that fail to export fall back to filename rules.

const ANALYSIS_CONCURRENCY = 4;

const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    category: {
      type: "string",
      enum: ["lecture", "slides", "assignment", "homework", "practice_problems", "reading", "reference", "administrative", "other"],
    },
    topicSummary: { type: "string" },
    isCourseContent: { type: "boolean" },
    notCourseContentReason: { type: "string" },
  },
  required: ["title", "category", "topicSummary", "isCourseContent", "notCourseContentReason"],
  additionalProperties: false,
};

function analysisPrompt(course: ImportContext["course"], sourceDescription: string): string {
  return `This is the beginning of one file from ${sourceDescription} for the course "${course.title}" (${course.department}) - you may only be seeing its opening pages/slides, not the whole thing, but that's enough to identify what it is. Report on what it actually is:

- "title": a short, specific, descriptive title for this as a course lesson or quiz - based on what it actually covers, not the filename.
- "category": categorize what this file actually IS, by reading its real content - not the filename. Pick exactly one: "lecture" (a lecture's own slide deck or narrated content), "slides" (a slide deck that supplements a lecture rather than being the lecture itself), "assignment" (a larger, standalone graded deliverable - a project, essay, lab report, or a multi-topic/multi-week assignment - not a routine problem set tied to one specific lecture), "homework" (a routine graded problem set tied directly to a specific lecture/topic, e.g. a weekly homework or problem set due shortly after that lecture), "practice_problems" (ungraded practice questions/exercises), "reading" (a reading/text document), "reference" (reference material - cheat sheets, primers, background notes), "administrative" (syllabus, schedule, roster, grading policy - not instructional content), or "other" (anything else). When a graded deliverable could plausibly be either, prefer "homework" unless it is clearly a bigger, standalone project-style deliverable - don't force "assignment" just because a file is graded.
- "topicSummary": one concrete sentence naming the specific topic(s) it covers - this gets used afterward to group it with other files on the same topic, so be specific (e.g. "Needleman-Wunsch global alignment and traceback", not "alignment basics").
- "isCourseContent": critically judge whether this is genuine instructional or assessment content for this course - a real lecture, reading, slide deck, quiz, or practice-problem set. Set this to false (and explain why in "notCourseContentReason") for anything that isn't: a garbled or corrupted export that reads as gibberish, a file that's mostly random/placeholder/lorem-ipsum-style data rather than real subject matter, an administrative document unrelated to course material (e.g. a syllabus, a grading rubric, a roster), or anything else you would not want a student to be shown as if it were real lesson content. Default to true when the file is genuinely real content, even if it's rough, incomplete, or oddly formatted - only mark it false when you're confident it isn't real course material at all.
- "notCourseContentReason": a short, concrete reason when "isCourseContent" is false (e.g. "This file is a blank grading rubric template, not lecture or assessment content"). Empty string when "isCourseContent" is true.`;
}

const QUIZ_FILENAME_PATTERN =
  /\b(hw|homework|quiz|exam|pset|assignment|assessment|problem\s*set|questions?|problems?)\b/i;

export function isQuizFilename(name: string): boolean {
  return QUIZ_FILENAME_PATTERN.test(name.toLowerCase());
}

function categoryFromFilename(name: string): FileCategory {
  const lower = name.toLowerCase();
  if (/\b(hw|homework|quiz|exam|problem|pset|assignment|assessment|questions?|problems?)\b/i.test(lower)) {
    if (/\b(practice|problem)\b/i.test(lower)) return "practice_problems";
    if (/\b(assignment|project)\b/i.test(lower)) return "assignment";
    return "homework";
  }
  if (/\b(slide|deck|lecture|lec)\b/i.test(lower)) return "slides";
  if (/\b(reading|paper|article)\b/i.test(lower)) return "reading";
  return "lecture";
}

/** Filename-only metadata: no AI, no file reads. */
export function analysisFromFilename(fileName: string, isCourseContent = true, reason = ""): FileAnalysis {
  return {
    title: cleanFilenameTitle(fileName),
    category: categoryFromFilename(fileName),
    topicSummary: "",
    isCourseContent,
    notCourseContentReason: isCourseContent ? "" : reason,
  };
}

/** A recording can't be read, but metadata filed beside it can. */
function videoMetadataContent(file: SourceFile): { type: "text"; text: string } | null {
  if (!file.metadata) return null;
  return {
    type: "text",
    text: `This file is a lecture recording ("${file.name}"${file.folderPath.length ? `, in folder ${file.folderPath.join(" / ")}` : ""}). The video itself can't be read, so here is the metadata filed beside it by the video team. Treat it as the file's content; its category is "lecture" unless the metadata clearly says otherwise.\n\n${file.metadata}`,
  };
}

/** Filename rules, with a metadata title (when there is one) in place of the cleaned filename. */
function fallbackAnalysis(file: SourceFile, isCourseContent = true, reason = ""): FileAnalysis {
  const analysis = analysisFromFilename(file.name, isCourseContent, reason);
  return file.metadataTitle ? { ...analysis, title: file.metadataTitle, category: "lecture" } : analysis;
}

async function analyzeFile(ctx: ImportContext, file: SourceFile, resolved: ResolvedFile): Promise<FileAnalysis> {
  const content = videoMetadataContent(file) ?? (await classificationContent(ctx, file, resolved).catch(() => null));
  if (content) {
    const analysis = await structuredCall<FileAnalysis>({
      label: "analyze-file",
      content: [content, { type: "text", text: analysisPrompt(ctx.course, ctx.source.description) }],
      schema: ANALYSIS_SCHEMA,
      maxTokens: 2000,
      timeoutMs: 3 * 60 * 1000,
    }).catch(() => null);
    if (analysis) return analysis;
  }

  if (resolved.kind === "unsupported") {
    // A Form or a quiz-named file is still worth keeping; anything else unreadable is dropped.
    const keep = file.mimeType === GOOGLE_FORM_MIME || isQuizFilename(file.name);
    return fallbackAnalysis(file, keep, "Could not read this file type for content analysis.");
  }
  return fallbackAnalysis(file);
}

/**
 * Classifies every file and splits off junk. A quiz-named file the model
 * rejected (often an uploaded .docx Drive can't export) is kept as homework.
 */
export async function classifyFiles(
  ctx: ImportContext,
  files: { file: SourceFile; resolved: ResolvedFile }[],
  options: { skipAi: boolean }
): Promise<{ kept: StagedFile[]; excluded: { file: SourceFile; reason: string }[] }> {
  const staged = await mapWithConcurrencyLimit(files, ANALYSIS_CONCURRENCY, async ({ file, resolved }) => ({
    file,
    resolved,
    analysis: options.skipAi ? fallbackAnalysis(file) : await analyzeFile(ctx, file, resolved),
  }));

  const kept: StagedFile[] = [];
  const excluded: { file: SourceFile; reason: string }[] = [];
  for (const entry of staged) {
    if (entry.analysis.isCourseContent) {
      kept.push(entry);
    } else if (isQuizFilename(entry.file.name)) {
      kept.push({
        ...entry,
        analysis: { ...entry.analysis, isCourseContent: true, notCourseContentReason: "", category: "homework" },
      });
    } else {
      excluded.push({ file: entry.file, reason: entry.analysis.notCourseContentReason || "no reason given" });
    }
  }
  return { kept, excluded };
}
