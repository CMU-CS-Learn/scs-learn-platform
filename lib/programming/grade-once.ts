import { courseEngineName, getGradingEngine } from "@/lib/programming/engines";
import { getGradableAssignment } from "@/lib/programming/load";
import type { GradeResult } from "@/lib/programming/types";

export type TestRunResult =
  | { ok: true; engine: string; image: string; result: GradeResult; submitted: { path: string; bytes: number }[] }
  | { ok: false; error: string };

/**
 * Grades one submission through the grading engine and returns the result.
 * Nothing is saved: no submission row, no stored files, no score. Callers
 * check who may grade (instructor test run, or a student on a ready
 * assignment). formData holds the files ("files") or, for link submissions, "link".
 */
export async function gradeOnce(assignmentId: string, formData: FormData): Promise<TestRunResult> {
  try {
    const assignment = await getGradableAssignment(assignmentId);
    if (!assignment) return { ok: false, error: "This lesson has no programming assignment." };

    let submissionFiles: { path: string; bytes: Buffer }[];
    if (assignment.submission.isLinkSubmission) {
      const link = String(formData.get("link") ?? "").trim();
      if (!/^https?:\/\/\S+$/.test(link)) return { ok: false, error: "Enter a link starting with http:// or https://." };
      submissionFiles = [{ path: "submission-link.txt", bytes: Buffer.from(link) }];
    } else {
      const files = formData.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
      if (files.length === 0) return { ok: false, error: "Choose at least one file." };
      const total = files.reduce((n, f) => n + f.size, 0);
      if (total > assignment.submission.maxBytes) return { ok: false, error: "The files are larger than this assignment allows." };
      submissionFiles = await Promise.all(files.map(async (f) => ({ path: f.name, bytes: Buffer.from(await f.arrayBuffer()) })));
    }

    // The course's choice (the Submit tab's switch), else the server default.
    const { name, engine } = getGradingEngine((await courseEngineName(assignment.courseId)) ?? undefined);
    const image = await engine.buildImage(assignment);
    const result = await engine.run({
      assignment,
      image,
      submissionFiles,
      limits: { cpus: 2, memoryMb: 4096, diskMb: 2048, timeoutSeconds: assignment.grader?.runSpec.timeoutSeconds ?? 300 },
    });
    return { ok: true, engine: name, image, result, submitted: submissionFiles.map((f) => ({ path: f.path, bytes: f.bytes.length })) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Grading failed." };
  }
}
