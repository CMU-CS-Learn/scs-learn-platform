import { createHash } from "node:crypto";
import type { GradableAssignment, GradeResult, GradingEngine } from "@/lib/programming/types";

// A stand-in grading engine for trying the submit -> grade -> result flow
// before a real one (local Docker, Autolab) exists. It runs no code: each
// test's result is derived from a hash of the submission, so the same files
// always get the same made-up score and changing a file changes it.

const FAKE_RUN_MS = 1200;

/** What the grader would score: its categories, else its commands, else one overall test. */
function testsFor(assignment: GradableAssignment): { name: string; maxScore: number | null }[] {
  if (assignment.scoreCategories.length > 0) return assignment.scoreCategories;
  const commands = assignment.grader?.runSpec.commands ?? [];
  if (commands.length > 0) return commands.map((c) => ({ name: c.name, maxScore: c.points }));
  return [{ name: "All tests", maxScore: assignment.points ?? 100 }];
}

export const dummyEngine: GradingEngine = {
  async buildImage(assignment) {
    return `dummy/${assignment.grader?.sha256.slice(0, 12) ?? "no-grader"}`;
  },

  async run({ assignment, image, submissionFiles }): Promise<GradeResult> {
    await new Promise((resolve) => setTimeout(resolve, FAKE_RUN_MS));
    const hash = createHash("sha256");
    for (const file of [...submissionFiles].sort((a, b) => a.path.localeCompare(b.path))) hash.update(file.path).update(file.bytes);
    const seed = hash.digest();

    const tests = testsFor(assignment).map((test, i) => {
      const max = test.maxScore ?? 1;
      // Two in three pass; the rest get nothing or half credit.
      const roll = seed[i % seed.length]!;
      const fraction = roll % 3 !== 0 ? 1 : roll % 2 === 0 ? 0 : 0.5;
      return {
        name: test.name,
        score: Math.round(max * fraction * 100) / 100,
        maxScore: test.maxScore,
        output: fraction === 1 ? "passed" : fraction === 0 ? "failed (dummy result)" : "partially passed (dummy result)",
      };
    });
    const score = tests.reduce((n, t) => n + t.score, 0);
    const maxScore = tests.every((t) => t.maxScore !== null) ? tests.reduce((n, t) => n + (t.maxScore ?? 0), 0) : null;
    const runSpec = assignment.grader?.runSpec;
    return {
      score,
      maxScore,
      tests,
      status: "graded",
      output: [
        `Dummy grading engine: no code was run, and these results are made up.`,
        `Image: ${image}`,
        runSpec ? `A real engine would run: ${runSpec.commands.map((c) => c.run).join(" && ") || "(no grading command set)"}` : "This assignment has no grader stored.",
        `Received ${submissionFiles.length} file(s): ${submissionFiles.map((f) => `${f.path} (${f.bytes.length} B)`).join(", ")}`,
      ].join("\n"),
    };
  },
};
