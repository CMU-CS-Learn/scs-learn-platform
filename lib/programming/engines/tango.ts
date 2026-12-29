import { readFile } from "node:fs/promises";
import path from "node:path";
import { zipFiles } from "@/lib/ingest/code/archive";
import type { GradableAssignment, GradeResult, GradingEngine } from "@/lib/programming/types";

// A dev engine that grades through a Tango server (Autolab's job runner), so
// imported graders can be tried for real from the app. Each job is what
// Autolab would send: a Makefile, autograde.zip (the stored grader bundle, its
// run spec and a runner from lib/programming/runners) and handin.zip (the
// learner's files). Tango runs it in a Docker container and returns the output.
//
// Settings (.env.local): GRADING_ENGINE=tango, and optionally TANGO_URL
// (default http://localhost:3100), TANGO_KEY (default "test"),
// TANGO_IMAGE_PYTHON (default tango-py), TANGO_IMAGE_RUBRIC (default tango-mlip).
// Rubric graders that call an AI model get ANTHROPIC_API_KEY in a .env inside
// the job package; the package is overwritten once the job is done.

const RUNNERS_DIR = path.join(process.cwd(), "lib", "programming", "runners");
const POLL_MS = 2000;
const OUTPUT_LIMIT = 12000;

const tangoUrl = () => (process.env.TANGO_URL?.trim() || "http://localhost:3100").replace(/\/$/, "");
const tangoKey = () => process.env.TANGO_KEY?.trim() || "test";

type Plan = { image: string; runner: string; python: string; network: boolean; helpers: string[] };

/** How a grader format runs under Tango, or why it can't yet. */
function planFor(assignment: GradableAssignment): Plan {
  const grader = assignment.grader;
  if (!grader) throw new Error("This assignment has no grader stored.");
  const spec = grader.runSpec;
  switch (grader.format) {
    case "rubric":
      return { image: process.env.TANGO_IMAGE_RUBRIC?.trim() || "tango-mlip", runner: "run_rubric.py", python: "/opt/mlip/bin/python", network: true, helpers: [] };
    case "tests":
    case "none":
    case "github_classroom":
      if (spec.commands.length === 0) throw new Error("This assignment has no grading command yet; set one in the grading editor.");
      if (spec.resultFormat !== "test_commands") throw new Error(`The Tango dev engine grades per-test commands; this grader reports "${spec.resultFormat}".`);
      return { image: process.env.TANGO_IMAGE_PYTHON?.trim() || "tango-py", runner: "run_tests.py", python: "python3", network: spec.needsNetwork, helpers: spec.helpers ?? [] };
    default:
      throw new Error(`The Tango dev engine doesn't run "${grader.format}" graders yet.`);
  }
}

async function tango(pathname: string, init?: RequestInit): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${tangoUrl()}/${pathname}`, { ...init, cache: "no-store" });
  } catch {
    throw new Error(`Can't reach Tango at ${tangoUrl()}. Start it in WSL with ~/tango-local/start.sh.`);
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`Tango ${pathname.split("/")[0]} failed (${response.status}): ${text.slice(0, 200)}`);
  return text;
}

const upload = (lab: string, name: string, bytes: Buffer) =>
  tango(`upload/${tangoKey()}/${lab}/`, { method: "POST", headers: { filename: name }, body: new Uint8Array(bytes) });

/** The CSLEARN_RESULT line a runner prints, else Autolab's last {"scores": ...} line. */
function parseFeedback(feedback: string, assignment: GradableAssignment): GradeResult {
  const lines = feedback.split(/\r?\n/);
  const resultLine = lines.find((l) => l.startsWith("CSLEARN_RESULT "));
  const readable = lines.filter((l) => !l.startsWith("CSLEARN_RESULT ") && !/^\{"scores":/.test(l.trim())).join("\n").trim();
  const output = readable.length > OUTPUT_LIMIT ? `...\n${readable.slice(-OUTPUT_LIMIT)}` : readable;
  let tests: GradeResult["tests"] = [];
  let note: string | null = null;
  if (resultLine) {
    const parsed = JSON.parse(resultLine.slice("CSLEARN_RESULT ".length)) as { tests: GradeResult["tests"]; note?: string | null };
    tests = parsed.tests;
    note = parsed.note ?? null;
  } else {
    const scoresLine = [...lines].reverse().find((l) => /^\{"scores":/.test(l.trim()));
    if (!scoresLine) return { score: 0, maxScore: assignment.points, tests: [], output: output || "Tango returned no output.", status: "error" };
    const scores = (JSON.parse(scoresLine) as { scores: Record<string, number> }).scores;
    tests = Object.entries(scores).map(([name, score]) => ({ name, score, maxScore: null }));
  }
  if (tests.length === 0) return { score: 0, maxScore: assignment.points, tests: [], output: note || output || "The grader reported no results.", status: "error" };
  const score = tests.reduce((n, t) => n + t.score, 0);
  const maxScore = tests.every((t) => t.maxScore !== null) ? tests.reduce((n, t) => n + (t.maxScore ?? 0), 0) : assignment.points;
  const timedOut = /timed out|Job timed out/i.test(feedback) && score === 0;
  return { score, maxScore, tests, output, status: timedOut ? "timeout" : "graded" };
}

export const tangoEngine: GradingEngine = {
  async buildImage(assignment) {
    // Tango runs prebuilt images; build them in WSL from ~/tango-local/images.
    return planFor(assignment).image;
  },

  async run({ assignment, image, submissionFiles, limits }): Promise<GradeResult> {
    const plan = planFor(assignment);
    const grader = assignment.grader!;
    const archiveResponse = await fetch(grader.archiveUrl, { cache: "no-store" });
    if (!archiveResponse.ok) throw new Error(`Couldn't download the grader bundle (${archiveResponse.status}).`);
    const archive = Buffer.from(await archiveResponse.arrayBuffer());

    const packageFiles = [
      { path: `grader.${grader.archiveFormat}`, bytes: archive },
      { path: "run_spec.json", bytes: Buffer.from(JSON.stringify(grader.runSpec)) },
      { path: plan.runner, bytes: await readFile(path.join(RUNNERS_DIR, plan.runner)) },
      ...(await Promise.all(plan.helpers.map(async (h) => ({ path: `helpers/${h}`, bytes: await readFile(path.join(RUNNERS_DIR, path.basename(h))) })))),
    ];
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    const carriesKey = grader.format === "rubric" && Boolean(apiKey);
    if (carriesKey) packageFiles.push({ path: ".env", bytes: Buffer.from(`ANTHROPIC_API_KEY=${apiKey}\n`) });

    const makefile = [
      "all:",
      `\t@python3 -c "import zipfile; zipfile.ZipFile('autograde.zip').extractall('.'); zipfile.ZipFile('handin.zip').extractall('handin')"`,
      `\t@${plan.python} ${plan.runner}`,
      "",
    ].join("\n");

    // One lab folder per job, so concurrent submissions can't overwrite each other's handin.
    const job = `cslearn-${assignment.id.slice(0, 8)}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const lab = job;
    const output = `${job}.out`;
    const timeout = Math.max(60, limits.timeoutSeconds);
    await tango(`open/${tangoKey()}/${lab}/`);
    await upload(lab, "Makefile", Buffer.from(makefile));
    await upload(lab, "autograde.zip", await zipFiles(packageFiles));
    await upload(lab, "handin.zip", await zipFiles(submissionFiles));
    try {
      const added = JSON.parse(
        await tango(`addJob/${tangoKey()}/${lab}/`, {
          method: "POST",
          body: JSON.stringify({
            image,
            files: ["Makefile", "autograde.zip", "handin.zip"].map((f) => ({ localFile: f, destFile: f })),
            jobName: job,
            output_file: output,
            timeout,
            disable_network: !plan.network,
          }),
        })
      ) as { statusId: number; statusMsg: unknown };
      if (added.statusId !== 0) throw new Error(`Tango rejected the job: ${JSON.stringify(added.statusMsg).slice(0, 300)}`);

      const deadline = Date.now() + (timeout + 120) * 1000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        const text = await tango(`poll/${tangoKey()}/${lab}/${output}/`);
        let pending = false;
        try {
          pending = (JSON.parse(text) as { statusId?: number }).statusId === -1;
        } catch {
          // Not JSON: the job's output.
        }
        if (!pending) return parseFeedback(text, assignment);
      }
      return { score: 0, maxScore: assignment.points, tests: [], output: `Tango didn't finish within ${timeout + 120}s.`, status: "timeout" };
    } finally {
      // Don't leave the API key in Tango's lab folder.
      if (carriesKey) await upload(lab, "autograde.zip", await zipFiles([{ path: "removed.txt", bytes: Buffer.from("cleared after grading") }])).catch(() => {});
    }
  },
};
