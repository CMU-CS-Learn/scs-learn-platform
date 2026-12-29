// How code is laid out in a course repository: which files are code, and
// which folder is one assignment.

/** Folders that hold one subfolder per assignment: assignments/hw1, labs/lab2. */
export const ASSIGNMENT_CONTAINERS =
  /^(assignments?|labs?|homeworks?|hws?|projects?|psets?|problem[-_ ]?sets?|programming|exercises?|recitations?|handouts?|starter[-_ ]?code|code)$/i;
/** Source code, build files and grader entry points - what makes a folder a code bundle. */
export const CODE_FILE =
  /\.(py|c|h|cc|cpp|hpp|java|kt|scala|js|jsx|ts|tsx|go|rs|rb|ml|mli|hs|sml|sig|lisp|scm|rkt|r|jl|m|swift|cs|php|sh|s|asm|sql|v|sv|vhd|lua|pl|ex|exs|erl|clj|dart|zig|c0|cu)$|(^|\/)(Makefile|CMakeLists\.txt|Dockerfile|run_autograder|setup\.sh|autograde-Makefile|requirements\.txt|pyproject\.toml|package\.json|pom\.xml|build\.gradle|Cargo\.toml|go\.mod|dune|dune-project)$/i;

/** The folder a code file's assignment lives in, relative to the import root; "" for the root. */
export function assignmentFolder(relativePath: string): string {
  const segments = relativePath.split("/");
  segments.pop();
  if (segments.length === 0) return "";
  if (ASSIGNMENT_CONTAINERS.test(segments[0]!) && segments.length >= 2) return `${segments[0]}/${segments[1]}`;
  return segments[0]!;
}


const HANDOUT_FILE = /\.(pdf|md|markdown|html?|docx?|ipynb|txt)$/i;
const STARTER_SUFFIX = /[-_ .]*(starter[-_ ]?(code|files)?|handout|skeleton|template|code|files)$/i;
const PROGRAMMING_SUFFIX = /^[-_ .]*(prog|programming|code|coding)$/i;

/** "hw6_battleship_starter.zip" -> "hw6_battleship"; "hw1.py" -> "hw1". */
export function codeStem(fileName: string): string {
  return fileName.toLowerCase().replace(/\.(tar\.gz|tgz|[a-z0-9]+)$/i, "").replace(STARTER_SUFFIX, "").trim();
}

/**
 * The handout a code file or archive goes with, by name: "hw1.py" pairs with
 * "hw1-prog.pdf" (the programming handout) over "hw1.pdf" (the written one);
 * "hw6_battleship_starter.zip" pairs with "hw6_battleship.pdf". Null when no
 * file name shares the stem.
 */
export function pairHandout<F extends { id: string; name: string }>(codeFileName: string, files: F[]): F | null {
  const stem = codeStem(codeFileName);
  if (!stem) return null;
  let best: { file: F; score: number } | null = null;
  for (const file of files) {
    if (!HANDOUT_FILE.test(file.name)) continue;
    const other = file.name.toLowerCase().replace(/\.[a-z0-9]+$/i, "");
    if (!other.startsWith(stem)) continue;
    const rest = other.slice(stem.length);
    const score = PROGRAMMING_SUFFIX.test(rest) ? 3 : rest === "" ? 2 : /^[-_ .]/.test(rest) ? 1 : 0;
    if (score > 0 && (!best || score > best.score || (score === best.score && file.name.length < best.file.name.length))) best = { file, score };
  }
  return best?.file ?? null;
}
