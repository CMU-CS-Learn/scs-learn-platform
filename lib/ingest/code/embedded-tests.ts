/**
 * Python files that carry their own tests (15-110 style: the student edits
 * check2.py, whose bottom half is testNumSign(), testAll() ...). Graded as
 * they are, the tests come from the student's own file (so editing them earns
 * points) and importing the file runs testAll(), whose input() calls crash in
 * a container without a terminal. These helpers rewrite the proposed commands
 * to run each test from the instructor's copy against the student's code,
 * via lib/programming/runners/trusted_test.py.
 */

export type PythonFunction = {
  name: string;
  /** Names called in the body, e.g. ["numSign", "print"]. */
  calls: string[];
  /** Whether the body itself calls input(). */
  readsInput: boolean;
  /** Whether the body has an assert. */
  asserts: boolean;
};

export type GradingCommand = { name: string; run: string; points: number | null };

/** Where the platform's helper scripts and the instructor's copies go, relative to workdir. */
export const HELPER_DIR = ".cslearn";
export const TRUSTED_TEST_HELPER = "trusted_test.py";

const CALL = /\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;

/** Top-level functions of a Python file, with what each calls. Indentation-based; good enough for course files. */
export function pythonFunctions(source: string): PythonFunction[] {
  const functions: PythonFunction[] = [];
  let current: { name: string; body: string[] } | null = null;
  const finish = () => {
    if (!current) return;
    const body = current.body.join("\n").replace(/#.*$/gm, "");
    const calls = [...new Set([...body.matchAll(CALL)].map((m) => m[1]!))];
    functions.push({ name: current.name, calls, readsInput: calls.includes("input"), asserts: /\bassert\b/.test(body) });
    current = null;
  };
  for (const line of source.split(/\r?\n/)) {
    const def = line.match(/^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (def) {
      finish();
      current = { name: def[1]!, body: [] };
    } else if (current && (line.trim() === "" || /^\s/.test(line))) {
      current.body.push(line);
    } else {
      finish();
    }
  }
  finish();
  return functions;
}

/** Functions that read input, directly or through other functions in the file. */
function interactiveNames(functions: PythonFunction[]): Set<string> {
  const byName = new Map(functions.map((f) => [f.name, f]));
  const interactive = new Set(functions.filter((f) => f.readsInput).map((f) => f.name));
  for (let changed = true; changed; ) {
    changed = false;
    for (const f of functions) {
      if (!interactive.has(f.name) && f.calls.some((c) => interactive.has(c) && byName.has(c))) {
        interactive.add(f.name);
        changed = true;
      }
    }
  }
  return interactive;
}

/** The tests that check a score category, e.g. "findMultiples / removeNonMultiples" -> testFindMultiples, testRemoveNonMultiples. */
function testsForCategory(name: string, tests: PythonFunction[]): string[] {
  const words = name.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? [];
  const names = words.filter((w) => w.length > 2);
  return tests
    .filter((t) => t.name !== "testAll" && names.some((w) => t.calls.includes(w) || t.name.toLowerCase() === `test${w}`.toLowerCase()))
    .map((t) => t.name);
}

/**
 * Commands that run the file's own tests from the instructor's copy.
 * `file` is the submitted file (relative to workdir), `source` the instructor's version of it.
 * Each proposed command is pointed at a test function that exists: the one its
 * command names, else the test that calls the function the command is named
 * after (an AI proposal may name testMysteryFunction for a test called
 * testFlowChart), else testAll for a command that runs the whole file.
 * A whole-file or testAll command is split into one command per score
 * category that has tests, so each part earns its own points.
 */
export function trustedTestCommands(
  file: string,
  source: string,
  proposed: GradingCommand[],
  categories: { name: string; maxScore: number | null }[] = []
): { commands: GradingCommand[]; setup: string[]; notes: string[] } {
  const functions = pythonFunctions(source);
  const tests = functions.filter((f) => /^test/i.test(f.name));
  const byName = new Map(functions.map((f) => [f.name, f]));
  const interactive = interactiveNames(functions);
  const moduleName = file.replace(/^.*\//, "").replace(/\.py$/, "");
  const notes: string[] = [];
  const commands: GradingCommand[] = [];
  const used = new Set<string>();
  const run = (targets: string[]) => `timeout 30 python ${HELPER_DIR}/${TRUSTED_TEST_HELPER} ${file} ${HELPER_DIR}/trusted/${file} ${targets.join(",")}`;

  for (const command of proposed) {
    const named = [...command.run.matchAll(/\b(test[A-Za-z0-9_]*)\s*\(/gi)].map((m) => m[1]!).find((n) => byName.has(n));
    const runsWholeFile = new RegExp(`python3?\\s+(\\S*/)?${moduleName}\\.py\\b`).test(command.run);
    const target =
      named ??
      tests.find((t) => t.calls.includes(command.name))?.name ??
      tests.find((t) => t.name.toLowerCase() === `test${command.name}`.toLowerCase())?.name ??
      (runsWholeFile && byName.has("testAll") ? "testAll" : undefined);
    if (!target) {
      notes.push(`No test in ${file} matches the grading command "${command.name}", so it was left out.`);
      continue;
    }
    if (target === "testAll") {
      // One pass/fail for everything: split it into the score categories' own tests.
      const split = categories
        .map((c) => ({ c, targets: testsForCategory(c.name, tests).filter((t) => !used.has(t)) }))
        .filter((x) => x.targets.length > 0);
      if (split.length > 0) {
        for (const { c, targets } of split) {
          targets.forEach((t) => used.add(t));
          commands.push({ name: c.name, points: c.maxScore, run: run(targets) });
        }
        continue;
      }
    }
    const test = byName.get(target)!;
    // A test that only runs an interactive function ("check your work!") can't be graded automatically.
    const checks = test.calls.filter((c) => byName.has(c) && !/^test/i.test(c));
    if (target !== "testAll" && checks.length > 0 && checks.every((c) => interactive.has(c)) && !test.asserts) {
      notes.push(`"${command.name}" (${target}) only runs an interactive function, so it can't be graded automatically.`);
      continue;
    }
    if (used.has(target)) continue;
    used.add(target);
    if (target !== named && named === undefined && !runsWholeFile) notes.push(`"${command.name}" now runs ${target}, the test in ${file} that calls ${command.name}.`);
    commands.push({ name: command.name, points: command.points, run: run([target]) });
  }
  return {
    commands,
    // Runs at image build, before the submission is copied over the file.
    setup: [`mkdir -p ${HELPER_DIR}/trusted/$(dirname ${file}) && cp ${file} ${HELPER_DIR}/trusted/${file}`],
    notes,
  };
}

const DATA_PATH = /["']((?:\.\/)?[A-Za-z0-9_][\w\-./]*\.(?:txt|csv|tsv|json|dat|xml|xlsx?))["']/g;

/**
 * Data files the tests read that the bundle doesn't have, e.g. a course that
 * hands out data/human_p53.txt separately from its starter zip. Those tests
 * fail for every learner until an instructor adds the files.
 */
export function missingDataFiles(testSources: { path: string; text: string }[], bundlePaths: string[]): string[] {
  const have = new Set(bundlePaths.map((p) => p.replace(/^\.\//, "")));
  const missing = new Set<string>();
  for (const { path, text } of testSources) {
    const dir = path.includes("/") ? path.replace(/\/[^/]*$/, "/") : "";
    for (const m of text.matchAll(DATA_PATH)) {
      const ref = m[1]!.replace(/^\.\//, "");
      if (!have.has(ref) && !have.has(dir + ref) && ![...have].some((p) => p.endsWith("/" + ref))) missing.add(ref);
    }
  }
  return [...missing].sort();
}
