// How code is laid out in a course repository: which files are code, and
// which folder is one assignment.

/** Folders that hold one subfolder per assignment: assignments/hw1, labs/lab2. */
export const ASSIGNMENT_CONTAINERS =
  /^(assignments?|labs?|homeworks?|hws?|projects?|psets?|problem[-_ ]?sets?|programming|exercises?|recitations?|handouts?|starter[-_ ]?code|code)$/i;
/** Source code, build files and grader entry points - what makes a folder a code bundle. */
export const CODE_FILE =
  /\.(py|c|h|cc|cpp|hpp|java|kt|scala|js|jsx|ts|tsx|go|rs|rb|ml|mli|hs|sml|sig|lisp|scm|rkt|r|jl|m|swift|cs|php|sh|s|asm|sql|v|sv|vhd|lua|pl|ex|exs|erl|clj|dart|zig|c0|cu)$|(^|\/)(Makefile|CMakeLists\.txt|Dockerfile|run_autograder|setup\.sh|autograde-Makefile|requirements\.txt|package\.json|pom\.xml|build\.gradle|Cargo\.toml|go\.mod|dune|dune-project)$/i;

/** The folder a code file's assignment lives in, relative to the import root; "" for the root. */
export function assignmentFolder(relativePath: string): string {
  const segments = relativePath.split("/");
  segments.pop();
  if (segments.length === 0) return "";
  if (ASSIGNMENT_CONTAINERS.test(segments[0]!) && segments.length >= 2) return `${segments[0]}/${segments[1]}`;
  return segments[0]!;
}

