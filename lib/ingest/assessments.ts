import type { ContentBlock } from "@/lib/ingest/ai";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { extractPdfLines } from "@/lib/ingest/extract";
import { blocksAsText, extractionContent } from "@/lib/ingest/normalize";
import { referencePagesFor } from "@/lib/ingest/references";
import { extractQuestions } from "@/lib/ingest/questions";
import type { CoursePlan, ImportContext, PlanAssessment, StagedFile } from "@/lib/ingest/types";

// Prepare assessments (AI for written work): extract each quiz's questions
// before anything is published, so the plan already says which quizzes have
// questions. Programming assignments (graders, smoke tests) will slot in here.

const EXTRACTION_CONCURRENCY = 4;

async function questionsFor(
  ctx: ImportContext,
  assessment: PlanAssessment,
  stagedById: Map<string, StagedFile>
): Promise<PlanAssessment["questions"]> {
  const primary = stagedById.get(assessment.file.id);
  const blocks: ContentBlock[] = [];
  if (primary) {
    const primaryBlocks = await extractionContent(ctx, primary.file, primary.resolved);
    if (primaryBlocks.length === 0 && !assessment.listing) {
      console.warn(`assessments: cannot read "${primary.file.name}" (${primary.resolved.kind})`);
      return [];
    }
    if (primaryBlocks.length > 0) blocks.push({ type: "text", text: `--- Source file: "${primary.file.name}" (the problem set) ---` }, ...primaryBlocks);
  } else if (!assessment.listing) {
    return [];
  }

  for (const extra of assessment.extraFiles) {
    const staged = stagedById.get(extra.id);
    const extraBlocks = staged ? await extractionContent(ctx, staged.file, staged.resolved) : [];
    if (extraBlocks.length === 0) continue;
    blocks.push(
      {
        type: "text",
        text: `--- Source file: "${extra.name}" (additional file — may be the answer key / solutions for the problem set above) ---`,
      },
      ...extraBlocks
    );
  }

  // A homework the course page lists as textbook exercises: say exactly which.
  if (assessment.listing) {
    blocks.push({
      type: "text",
      text: `--- The course's homework page assigns "${assessment.title}" as: "${assessment.listing.line}". Its textbook exercises are ${assessment.listing.exercises.join(", ")}${primary ? " (any of those numbers that are in the problem set file above come from that file, not the textbook)" : ""}. Make one question per exercise, in this order, keeping each exercise's lettered parts together. ---`,
    });
  }

  // "Do Exercises 3.4 and 3.7 from the book": the book's own pages for those, never the whole book.
  let usedBook = false;
  if (ctx.references?.length) {
    const texts = await Promise.all(
      [primary, ...assessment.extraFiles.map((f) => stagedById.get(f.id))].map((s) => (s ? readableText(s) : ""))
    );
    if (assessment.listing) texts.push(`Exercises ${assessment.listing.exercises.join(", ")}`);
    const { blocks: pages, labels } = await referencePagesFor(ctx.references, texts.join("\n"));
    if (labels.length > 0) {
      console.log(`assessments: "${assessment.title}" refers to ${labels.join(", ")} - adding those textbook pages`);
      blocks.push(...pages);
      usedBook = true;
    }
  }
  if (blocks.length === 0) return [];

  // Textbook exercises have no answer key here: Opus works them out, flagged for review.
  const writeAnswers = usedBook && assessment.extraFiles.length === 0;
  return extractQuestions(ctx.course, primary?.file.name ?? assessment.title, blocks, { writeAnswers });
}

/** A problem set's plain text, for spotting the textbook exercises it names. */
async function readableText(staged: StagedFile): Promise<string> {
  const { resolved } = staged;
  if (resolved.kind === "document_text") return blocksAsText(resolved.blocks).join("\n");
  if (resolved.kind === "pdf") return (await extractPdfLines(resolved.pdfBase64).catch(() => [])).join("\n");
  if (resolved.kind === "pptx") return resolved.slides.flatMap((s) => s.texts).join("\n");
  return "";
}

/**
 * Fills every quiz's questions. A quiz that yields none becomes an "external"
 * lesson when it is graded homework/assignment work (the file shown as-is),
 * and is dropped otherwise: an empty quiz is a dead end for students.
 */
export async function prepareAssessments(
  ctx: ImportContext,
  plan: CoursePlan,
  stagedById: Map<string, StagedFile>
): Promise<void> {
  // Programming handouts need no questions.
  const all = plan.units.flatMap((unit) => unit.assessments).filter((assessment) => assessment.kind === "quiz");
  await mapWithConcurrencyLimit(all, EXTRACTION_CONCURRENCY, async (assessment) => {
    assessment.questions = await questionsFor(ctx, assessment, stagedById).catch((error) => {
      console.error(
        `assessments: question extraction failed for "${assessment.file.name}":`,
        error instanceof Error ? error.message : error
      );
      return [];
    });
    console.log(`assessments: ${assessment.questions.length} question(s) from "${assessment.file.name}"`);
  });

  for (const unit of plan.units) {
    unit.assessments = unit.assessments.flatMap((assessment) => {
      if (assessment.kind === "programming" || assessment.questions.length > 0) return [assessment];
      if (assessment.category === "assignment" || assessment.category === "homework") {
        return [{ ...assessment, kind: "external" as const }];
      }
      console.warn(`assessments: dropping "${assessment.title}" - no gradable questions could be extracted`);
      return [];
    });
  }
}
