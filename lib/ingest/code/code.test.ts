import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { readArchive, zipFiles } from "./archive.ts";
import { detectGrader, parseAutolabYaml } from "./detect.ts";
import { assignmentFolder, codeStem, pairHandout } from "./layout.ts";

/** A minimal ustar archive. */
function tar(files: { path: string; content: string }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const file of files) {
    const header = Buffer.alloc(512);
    header.write(file.path, 0, "utf-8");
    header.write("0000644\0", 100);
    header.write(Buffer.byteLength(file.content).toString(8).padStart(11, "0") + "\0", 124);
    header.write("0", 156);
    header.write("ustar\0", 257);
    blocks.push(header);
    const data = Buffer.alloc(Math.ceil(Buffer.byteLength(file.content) / 512) * 512);
    data.write(file.content);
    blocks.push(data);
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

const read = (files: Record<string, string>) => async (path: string) => files[path] ?? null;
const list = (files: Record<string, string>) => Object.entries(files).map(([path, c]) => ({ path, size: c.length }));

describe("readArchive", () => {
  it("lists zips and strips the shared top folder GitHub adds", async () => {
    const zip = await zipFiles([
      { path: "owner-repo-abc123/README.md", bytes: Buffer.from("# Lab") },
      { path: "owner-repo-abc123/src/main.py", bytes: Buffer.from("print(1)") },
    ]);
    const archive = await readArchive(zip);
    assert.equal(archive?.format, "zip");
    assert.deepEqual(archive?.entries.map((e) => e.path).sort(), ["README.md", "src/main.py"]);
    assert.equal((await archive!.entries.find((e) => e.path === "src/main.py")!.read()).toString(), "print(1)");
  });

  it("lists tar and tar.gz (Autolab exports)", async () => {
    const bytes = tar([
      { path: "malloclab/autograde-Makefile", content: "all:\n\tmake" },
      { path: "malloclab/malloclab.yml", content: "general:\n  name: malloclab\n" },
    ]);
    for (const input of [bytes, gzipSync(bytes)]) {
      const archive = await readArchive(input);
      assert.equal(archive?.format, "tar");
      assert.deepEqual(archive?.entries.map((e) => e.path), ["autograde-Makefile", "malloclab.yml"]);
    }
  });

  it("rejects anything else", async () => {
    assert.equal(await readArchive(Buffer.from("not an archive")), null);
  });
});

describe("detectGrader", () => {
  it("reads an Autolab export's config: problems, points, image, handin", async () => {
    const files = {
      "autograde-Makefile": "all:",
      "autograde.tar": "",
      "malloclab.yml": [
        "general:",
        "  name: malloclab",
        "  display_name: Malloc Lab",
        "  handin_filename: mm.c",
        "  max_submissions: 10",
        "problems:",
        "  - name: Correctness",
        "    max_score: 60",
        "  - name: Performance",
        "    max_score: 40",
        "autograder:",
        "  autograde_timeout: 300",
        "  autograde_image: autograding_image",
      ].join("\n"),
      "malloclab-handout.tar": "",
    };
    const manifest = await detectGrader(list(files), read(files));
    assert.equal(manifest.format, "autolab");
    assert.equal(manifest.points, 100);
    assert.deepEqual(manifest.config.problems, [
      { name: "Correctness", maxScore: 60 },
      { name: "Performance", maxScore: 40 },
    ]);
    assert.equal(manifest.config.handinFile, "mm.c");
    assert.equal(manifest.config.timeoutSeconds, 300);
    assert.equal(manifest.config.maxSubmissions, 10);
    assert.ok(manifest.graderFiles.includes("malloclab.yml"));
  });

  it("recognizes Gradescope and GitHub Classroom graders", async () => {
    const gradescope = { "autograder/run_autograder": "#!/bin/bash", "autograder/setup.sh": "pip install x", "autograder/tests/test_a.py": "" };
    assert.equal((await detectGrader(list(gradescope), read(gradescope))).format, "gradescope");

    const classroom = {
      ".github/classroom/autograding.json": JSON.stringify({ tests: [{ name: "unit", run: "pytest", points: 10 }, { name: "lint", run: "flake8", points: 5 }] }),
      "main.py": "",
    };
    const manifest = await detectGrader(list(classroom), read(classroom));
    assert.equal(manifest.format, "github_classroom");
    assert.equal(manifest.points, 15);
    assert.deepEqual(manifest.config.tests?.map((t) => t.run), ["pytest", "flake8"]);
  });

  it("falls back to a plain test suite, or none", async () => {
    const tests = { "src/model.py": "", "tests/test_model.py": "", Makefile: "test:" };
    const manifest = await detectGrader(list(tests), read(tests));
    assert.equal(manifest.format, "tests");
    assert.deepEqual(manifest.testFiles, ["tests/test_model.py"]);
    assert.deepEqual(manifest.languages, { py: 2 });
    assert.equal((await detectGrader(list({ "app.py": "" }), read({}))).format, "none");
  });

  it("finds course-style test files and tests embedded in starter code", async () => {
    const bundle = {
      "hw6_protein.py": "def dnaToRna(dna):\n    pass\n",
      "hw6_protein_tests.py": "import hw6_protein\ndef testDnaToRna():\n    assert True\n",
      "hw1.py": "def foo(x):\n    return x\n\ndef testFoo():\n    assert foo(1) == 1\n",
      "helpers.py": "def contest_winner():\n    pass\n",
    };
    const manifest = await detectGrader(list(bundle), read(bundle));
    assert.equal(manifest.format, "tests");
    assert.deepEqual([...manifest.testFiles].sort(), ["hw1.py", "hw6_protein_tests.py"]);
    assert.deepEqual([...manifest.graderFiles].sort(), ["hw1.py", "hw6_protein_tests.py"]);
  });

  it("parses quoted and commented YAML values", () => {
    assert.equal(parseAutolabYaml('general:\n  display_name: "Cache Lab" # shown to students\n').displayName, "Cache Lab");
  });
});

describe("assignmentFolder", () => {
  it("groups by top folder, or by the second level inside assignment containers", () => {
    assert.equal(assignmentFolder("hw3/src/main.c"), "hw3");
    assert.equal(assignmentFolder("labs/lab2/starter/app.py"), "labs/lab2");
    assert.equal(assignmentFolder("Assignments/HW1/test.py"), "Assignments/HW1");
    assert.equal(assignmentFolder("main.py"), "");
    assert.equal(assignmentFolder("labs/shared.py"), "labs");
  });
});

describe("pairHandout", () => {
  const files = ["hw1.pdf", "hw1-prog.pdf", "hw10.pdf", "hw6_battleship.pdf", "hw6_general.pdf", "check2-prog.pdf", "check2.pdf", "notes.html"].map((name) => ({ id: name, name }));

  it("pairs a starter file with its programming handout over the written one", () => {
    assert.equal(pairHandout("hw1.py", files)?.name, "hw1-prog.pdf");
    assert.equal(pairHandout("check2.py", files)?.name, "check2-prog.pdf");
  });

  it("pairs a starter archive with the handout of the same name", () => {
    assert.equal(codeStem("hw6_battleship_starter.zip"), "hw6_battleship");
    assert.equal(pairHandout("hw6_battleship_starter.zip", files)?.name, "hw6_battleship.pdf");
  });

  it("never pairs across numbers or with nothing alike", () => {
    assert.equal(pairHandout("hw1.py", files.filter((f) => !f.name.startsWith("hw1"))), null);
    assert.equal(pairHandout("hw3.py", files), null);
    assert.equal(pairHandout("grader.py", files), null);
  });
});

describe("rubric graders", () => {
  const config = (name: string, key: string, total: number) => `name: "${name}"
short_name: "${key}"

checks:
  - id: "submission_format"
    points: 10
    enabled: true
    description: "Valid GitHub commit URL"
  - id: "skipped_check"
    points: 5
    enabled: false
  - id: "data_collection"
    points: 20
    enabled: true

total_points: ${total}
`;
  const files: Record<string, string> = {
    "pyproject.toml": "[tool.poetry]",
    "autograder/__main__.py": "from .main import main",
    "autograder/main.py": "def main(): ...",
    "assignments/i2/config.yaml": config("Individual Assignment 2: Recommendations", "i2", 100),
    "assignments/i2/checks/i2_checks.py": "def check(): ...",
    "assignments/i10/config.yaml": config("Individual Assignment 10", "i10", 30),
    "assignments/i10/checks/c.py": "",
    "tests/test_i2_smoke.py": "def test_smoke(): ...",
    ".git/config": "[core]",
  };

  it("reads one assignment per config, with its enabled checks and points", async () => {
    const manifest = await detectGrader(list(files), read(files));
    assert.equal(manifest.format, "rubric");
    assert.equal(manifest.config.entrypoint, "python -m autograder");
    assert.deepEqual(manifest.config.assignments?.map((a) => a.key), ["i2", "i10"]);
    const i2 = manifest.config.assignments![0]!;
    assert.equal(i2.name, "Individual Assignment 2: Recommendations");
    assert.equal(i2.dir, "assignments/i2");
    assert.equal(i2.totalPoints, 100);
    assert.deepEqual(i2.problems, [
      { name: "submission_format", maxScore: 10 },
      { name: "data_collection", maxScore: 20 },
    ]);
  });

  it("does not treat the grader's own unit tests or .git as the assignment's tests", async () => {
    const manifest = await detectGrader(list(files), read(files));
    assert.deepEqual(manifest.testFiles, []);
    assert.ok(!manifest.graderFiles.some((p) => p.startsWith(".git/") || p.startsWith("tests/")));
  });
});
