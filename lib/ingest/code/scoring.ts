/**
 * What an assignment is out of, counting only what can be graded
 * automatically. Course staff aren't always there to grade written answers,
 * office hours or "check your work" parts, so points for those would be a
 * permanent loss for learners: they're left out, and listed for review.
 */

export type ScoreCategory = { name: string; maxScore: number | null };
type Command = { name: string; points: number | null };

export function autogradedScoring(input: {
  resultFormat: string;
  commands: Command[];
  categories: ScoreCategory[];
  points: number | null;
}): { categories: ScoreCategory[]; points: number | null; removed: ScoreCategory[]; note: string | null } {
  const { resultFormat, commands, categories, points } = input;
  const unchanged = { categories, points, removed: [], note: null };
  // Only per-test commands with points say exactly what's graded; other formats score themselves.
  if (resultFormat !== "test_commands" || commands.length === 0 || commands.some((c) => typeof c.points !== "number")) return unchanged;

  const key = (name: string) => name.toLowerCase().replace(/^test/, "").replace(/[^a-z0-9]/g, "");
  const graded = new Set(commands.map((c) => key(c.name)));
  // A category is graded when a command carries its name, or names the function it's about.
  const isGraded = (c: ScoreCategory) =>
    graded.has(key(c.name)) || (c.name.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).some((w) => w.length > 2 && graded.has(key(w)));
  const removed = categories.filter((c) => !isGraded(c));
  const total = commands.reduce((n, c) => n + (c.points ?? 0), 0);
  const nextCategories = commands.map((c) => ({ name: c.name, maxScore: c.points }));
  const lost = removed.reduce((n, c) => n + (c.maxScore ?? 0), 0);
  const note =
    removed.length > 0
      ? `Out of ${total} points: only autograded parts count. Left out because nothing grades them automatically: ${removed
          .map((c) => `"${c.name}"${c.maxScore != null ? ` (${c.maxScore})` : ""}`)
          .join(", ")}${lost ? `, ${lost} points in all` : ""}.`
      : points !== null && points !== total
        ? `Out of ${total} points, the total of its autograded tests (the course lists ${points}).`
        : null;
  return { categories: nextCategories, points: total, removed, note };
}
