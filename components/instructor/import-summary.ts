import type { ImportResult } from "@/lib/ingest/run";

/** Lines for the import-complete message about programming assignments; "" when there were none. */
export function programmingSummary(programming: ImportResult["programming"]): string {
  if (!programming) return "";
  const parts: string[] = [];
  if (programming.stored > 0) {
    parts.push(
      `Stored ${programming.stored} programming assignment${programming.stored === 1 ? "" : "s"} (starter code, grader files and grading setup) privately for autograding. Students don't see these yet.`
    );
  }
  const attached = programming.attachedToExisting ?? 0;
  if (attached > 0) {
    parts.push(`Added ${attached} grader or starter bundle${attached === 1 ? "" : "s"} to assignments the course already had (matched by handout or name - check the Grading tab).`);
  }
  if (programming.notAssignments > 0) {
    parts.push(`${programming.notAssignments} linked code repositor${programming.notAssignments === 1 ? "y was" : "ies were"} libraries or tools, not assignments, and were skipped.`);
  }
  if (programming.warnings.length > 0) parts.push(...programming.warnings);
  return parts.length > 0 ? `\n\n${parts.join("\n")}` : "";
}

/** Units that miss the learner-first unit template, for the import summary. */
export function unitCheckSummary(lines: string[]): string {
  if (lines.length === 0) return "";
  const shown = lines.slice(0, 6).map((line) => `- ${line}`).join("\n");
  const more = lines.length > 6 ? `\n- …and ${lines.length - 6} more (see the server log)` : "";
  return `\n\n${lines.length} unit${lines.length === 1 ? "" : "s"} need${lines.length === 1 ? "s" : ""} a TA's look:\n${shown}${more}`;
}
