// Step A1 of the ingestion design: recognize a grader by its files, with no
// AI. Autolab exports carry autograde-Makefile / autograde.tar and a config;
// Gradescope autograders carry run_autograder and setup.sh; GitHub Classroom
// carries .github/classroom/autograding.json; a rubric grader carries one
// assignments/<id>/config.yaml (with its checks and points) per assignment it
// grades. Anything else with a test suite is "tests" - gradable later, but no
// ready-made grader.

import type { GraderFormat } from "../../programming/types.ts";

export type { GraderFormat };

export type GraderManifest = {
  format: GraderFormat;
  /** Files that make up the grader (relative to the bundle). */
  graderFiles: string[];
  testFiles: string[];
  /** What could be read from the grader's config without running anything. */
  config: {
    displayName?: string;
    /** Score categories / problems and their maximum points. */
    problems?: { name: string; maxScore: number | null }[];
    /** Autolab: Docker image the grader runs in. */
    image?: string;
    timeoutSeconds?: number;
    handinFile?: string;
    maxSubmissions?: number;
    /** GitHub Classroom: the tests it runs. */
    tests?: { name: string; run: string; points: number | null }[];
    /** Rubric grader: each assignment it grades, read from assignments/<id>/config.yaml. */
    assignments?: RubricAssignment[];
    /** Rubric grader: the command that runs it, when its package entry point is found. */
    entrypoint?: string;
  };
  /** Sum of the problems' points, when the config states them. */
  points: number | null;
  /** File extension -> count, e.g. { py: 12, c: 3 }. */
  languages: Record<string, number>;
  fileCount: number;
  totalBytes: number;
};

/** One assignment a rubric grader grades. */
export type RubricAssignment = {
  /** Its id in the grader, e.g. "i4" (also the folder name under assignments/). */
  key: string;
  /** e.g. "Individual Assignment 4: Agent Security and Safety". */
  name: string;
  /** The assignment's folder in the bundle, e.g. "assignments/i4". */
  dir: string;
  /** Enabled checks with their points. */
  problems: { name: string; maxScore: number | null }[];
  /** The assignment's total; can exceed the checks' sum when part is graded by hand. */
  totalPoints: number | null;
};

const TEST_FILE =
  /(^|\/)(tests?|spec|__tests__)\/|(^|\/)tests?_[^/]+\.py$|(^|\/)tests?\.py$|_tests?\.(py|go|c|cpp|java)$|\.(test|spec)\.(js|ts|jsx|tsx)$|(^|\/)Test[^/]*\.java$|Tests?\.java$|(^|\/)(pytest\.ini|conftest\.py|tox\.ini)$/;
/**
 * Test code inside an ordinary-looking file: course starters often ship their
 * test functions in the same file students edit (15-110's hw1.py has
 * testFoo() functions next to foo()). Checked only on small source files.
 */
const EMBEDDED_TEST: Record<string, RegExp> = {
  py: /^def test[A-Za-z0-9_]*\s*\(/m,
  java: /@Test\b/,
};
const EMBEDDED_TEST_MAX_BYTES = 512 * 1024;
const EMBEDDED_TEST_MAX_FILES = 200;
/** Source files counted as the bundle's languages. */
const SOURCE_EXTENSIONS = new Set(
  "py c h cc cpp hpp java kt scala js jsx ts tsx go rs rb ml mli hs sml sig lisp scm rkt r jl m swift cs php sh s asm sql v sv vhd lua pl ex exs erl clj dart zig c0 cu ipynb".split(" ")
);

function basename(path: string): string {
  return path.split("/").pop() ?? path;
}

function extension(path: string): string {
  const name = basename(path);
  return name.lastIndexOf(".") > 0 ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
}

function yamlValue(yaml: string, key: string): string | undefined {
  return yaml.match(new RegExp(`^\\s*${key}\\s*:\\s*["']?([^"'\\n#]+?)["']?\\s*(#.*)?$`, "m"))?.[1]?.trim();
}

/** The parts of an Autolab assessment .yml the platform needs; not a general YAML parser. */
export function parseAutolabYaml(yaml: string): GraderManifest["config"] {
  const problems: { name: string; maxScore: number | null }[] = [];
  const section = yaml.match(/^problems\s*:\s*\n([\s\S]*?)(?=^\S|$(?![\s\S]))/m)?.[1] ?? "";
  for (const item of section.split(/^\s*-\s+/m).slice(1)) {
    const name = item.match(/name\s*:\s*["']?([^"'\n]+?)["']?\s*$/m)?.[1];
    const score = item.match(/max_score\s*:\s*([\d.]+)/)?.[1];
    if (name) problems.push({ name, maxScore: score ? Number(score) : null });
  }
  const timeout = yamlValue(yaml, "autograde_timeout");
  const maxSubmissions = yamlValue(yaml, "max_submissions");
  return {
    displayName: yamlValue(yaml, "display_name") ?? yamlValue(yaml, "name"),
    problems: problems.length > 0 ? problems : undefined,
    image: yamlValue(yaml, "autograde_image"),
    timeoutSeconds: timeout ? Number(timeout) : undefined,
    handinFile: yamlValue(yaml, "handin_filename"),
    maxSubmissions: maxSubmissions && Number(maxSubmissions) > 0 ? Number(maxSubmissions) : undefined,
  };
}

/**
 * One assignment config of a rubric grader (name, short_name, checks with id /
 * points / enabled / description, total_points). Not a general YAML parser.
 */
export function parseRubricConfig(yaml: string, dir: string): RubricAssignment | null {
  const key = yamlValue(yaml, "short_name") ?? dir.split("/").pop() ?? "";
  const section = yaml.match(/^checks\s*:\s*\n([\s\S]*?)(?=^\S|$(?![\s\S]))/m)?.[1];
  if (!key || section === undefined) return null;
  const problems: RubricAssignment["problems"] = [];
  for (const item of section.split(/^\s*-\s+/m).slice(1)) {
    const id = item.match(/^\s*id\s*:\s*["']?([^"'\n]+?)["']?\s*$/m)?.[1];
    if (!id || /enabled\s*:\s*false/i.test(item)) continue;
    const points = item.match(/points\s*:\s*([\d.]+)/)?.[1];
    problems.push({ name: id, maxScore: points ? Number(points) : null });
  }
  const total = yamlValue(yaml, "total_points");
  return { key, name: yamlValue(yaml, "name") ?? key, dir, problems, totalPoints: total ? Number(total) : null };
}

/** GitHub Classroom's autograding.json: the tests and their points. */
export function parseClassroomAutograding(json: string): GraderManifest["config"] {
  try {
    const parsed = JSON.parse(json) as { tests?: { name?: string; run?: string; points?: number }[] };
    const tests = (parsed.tests ?? []).map((t) => ({ name: t.name ?? "test", run: t.run ?? "", points: typeof t.points === "number" ? t.points : null }));
    return { tests, problems: tests.map((t) => ({ name: t.name, maxScore: t.points })) };
  } catch {
    return {};
  }
}

/**
 * Which grader (if any) a bundle carries. `read` returns a file's text; it is
 * only called for the few config files whose contents matter.
 */
export async function detectGrader(
  files: { path: string; size: number }[],
  read: (path: string) => Promise<string | null>
): Promise<GraderManifest> {
  const paths = files.map((f) => f.path);
  const languages: Record<string, number> = {};
  for (const path of paths) {
    const name = basename(path);
    const ext = extension(name);
    if (SOURCE_EXTENSIONS.has(ext)) languages[ext] = (languages[ext] ?? 0) + 1;
  }
  const testFiles = paths.filter((p) => TEST_FILE.test(p));
  const candidates = files
    .filter((f) => !testFiles.includes(f.path) && f.size <= EMBEDDED_TEST_MAX_BYTES && !/(^|\/)(\.|__MACOSX\/)/.test(f.path))
    .filter((f) => EMBEDDED_TEST[extension(f.path)])
    .slice(0, EMBEDDED_TEST_MAX_FILES);
  for (const f of candidates) {
    const text = await read(f.path);
    if (text && EMBEDDED_TEST[extension(f.path)]!.test(text)) testFiles.push(f.path);
  }
  const base = {
    testFiles,
    languages,
    fileCount: files.length,
    totalBytes: files.reduce((n, f) => n + f.size, 0),
  };
  const withPoints = (config: GraderManifest["config"]) => {
    const scores = (config.problems ?? []).map((p) => p.maxScore).filter((s): s is number => typeof s === "number");
    return scores.length > 0 ? scores.reduce((a, b) => a + b, 0) : null;
  };

  // Autolab: autograde-Makefile / autograde.tar, plus a .yml (current) or .rb (older) config.
  const autolabFiles = paths.filter((p) => /^autograde(-Makefile|\.tar|\.tar\.gz)$/i.test(basename(p)));
  if (autolabFiles.length > 0) {
    const dir = autolabFiles[0]!.replace(/[^/]*$/, "");
    const configPath =
      paths.find((p) => p.startsWith(dir) && /\.ya?ml$/i.test(p) && !p.slice(dir.length).includes("/")) ??
      paths.find((p) => p.startsWith(dir) && /\.rb$/i.test(p) && !p.slice(dir.length).includes("/"));
    const text = configPath ? await read(configPath) : null;
    const config = text && /\.ya?ml$/i.test(configPath!) ? parseAutolabYaml(text) : {};
    return { ...base, format: "autolab", graderFiles: [...autolabFiles, ...(configPath ? [configPath] : [])], config, points: withPoints(config) };
  }

  // Gradescope: run_autograder (and usually setup.sh) at the autograder's root.
  const runAutograder = paths.find((p) => basename(p) === "run_autograder");
  if (runAutograder) {
    const dir = runAutograder.replace(/[^/]*$/, "");
    const graderFiles = paths.filter((p) => p.startsWith(dir) && ["run_autograder", "setup.sh", "requirements.txt"].includes(basename(p)));
    return { ...base, format: "gradescope", graderFiles, config: {}, points: null };
  }

  // Rubric grader: assignments/<id>/config.yaml beside check code, one per graded assignment.
  const rubricConfigs = paths.filter((p) => /(^|\/)assignments\/[^/]+\/config\.ya?ml$/i.test(p));
  if (rubricConfigs.length > 0 && rubricConfigs.some((c) => paths.some((p) => p.startsWith(c.replace(/config\.ya?ml$/i, "")) && /\.py$|\.ts$|\.js$/.test(p)))) {
    const assignments: RubricAssignment[] = [];
    for (const configPath of rubricConfigs) {
      const text = await read(configPath);
      const parsed = text ? parseRubricConfig(text, configPath.replace(/\/config\.ya?ml$/i, "")) : null;
      if (parsed) assignments.push(parsed);
    }
    if (assignments.length > 0) {
      // A Python package with __main__.py at the top is run as `python -m <package>`.
      const mainModule = paths.find((p) => /^[^/]+\/__main__\.py$/.test(p));
      const entrypoint = mainModule ? `python -m ${mainModule.split("/")[0]}` : undefined;
      const graderFiles = paths.filter((p) => !testFiles.includes(p) && !/(^|\/)\./.test(p));
      return {
        ...base,
        // The grader project's own unit tests don't grade students; they aren't the assignment's tests.
        testFiles: [],
        format: "rubric",
        graderFiles,
        config: { assignments: assignments.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true })), entrypoint },
        points: null,
      };
    }
  }

  const classroom = paths.find((p) => p.endsWith(".github/classroom/autograding.json"));
  if (classroom) {
    const text = await read(classroom);
    const config = text ? parseClassroomAutograding(text) : {};
    return { ...base, format: "github_classroom", graderFiles: [classroom], config, points: withPoints(config) };
  }

  const workflows = paths.filter((p) => /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(p));
  if (testFiles.length > 0) {
    const runners = paths.filter((p) => /(^|\/)(Makefile|pytest\.ini|conftest\.py|package\.json|pom\.xml|build\.gradle|Cargo\.toml|go\.mod)$/.test(p) && p.split("/").length <= 2);
    // With no grader framework, the tests are the grader.
    return { ...base, format: "tests", graderFiles: [...new Set([...runners, ...workflows, ...testFiles])], config: {}, points: null };
  }
  return { ...base, format: "none", graderFiles: [], config: {}, points: null };
}
