import type { ContentBlock } from "@/lib/ingest/ai";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { extractionContent } from "@/lib/ingest/normalize";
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
  if (!primary) return [];

  const primaryBlocks = await extractionContent(ctx, primary.file, primary.resolved);
  if (primaryBlocks.length === 0) {
    console.warn(`assessments: cannot read "${primary.file.name}" (${primary.resolved.kind})`);
    return [];
  }

  const blocks: ContentBlock[] = [
    { type: "text", text: `--- Source file: "${primary.file.name}" (the problem set) ---` },
    ...primaryBlocks,
  ];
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

  return extractQuestions(ctx.course, primary.file.name, blocks);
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
