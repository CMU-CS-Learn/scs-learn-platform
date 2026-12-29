import assert from "node:assert/strict";
import { test } from "node:test";
import { missingDataFiles, pythonFunctions, trustedTestCommands } from "./embedded-tests.ts";

// Shaped like 15-110's check2.py: solutions to fill in, then the file's own tests.
const CHECK2 = `
def numSign(x):
    return

def mysteryFunction(a, b, c):
    return

def interactiveProgram():
    return

def testNumSign():
    print("Testing numSign()...", end="")
    assert(numSign(42) == "positive")
    print("... done!")

def testFlowChart():
    assert mysteryFunction(1, 10, 3) == 3

def runInteractiveProgram():
    print("Running interactiveProgram()... check your work!")
    interactiveProgram()

def testAll():
    testNumSign()
    testFlowChart()
    runInteractiveProgram()

testAll()
`;

test("pythonFunctions reads top-level functions, their calls and asserts", () => {
  const fns = pythonFunctions(CHECK2);
  assert.deepEqual(
    fns.map((f) => f.name),
    ["numSign", "mysteryFunction", "interactiveProgram", "testNumSign", "testFlowChart", "runInteractiveProgram", "testAll"]
  );
  const flow = fns.find((f) => f.name === "testFlowChart")!;
  assert.ok(flow.calls.includes("mysteryFunction"));
  assert.equal(flow.asserts, true);
  assert.equal(fns.find((f) => f.name === "runInteractiveProgram")!.asserts, false);
});

test("commands run tests from the instructor's copy, fixing a misnamed test", () => {
  const { commands, setup, notes } = trustedTestCommands("check2.py", CHECK2, [
    { name: "numSign", run: `python -c "import check2; check2.testNumSign()"`, points: 10 },
    { name: "mysteryFunction", run: `timeout 10 python -c "import check2; check2.testMysteryFunction()"`, points: 15 },
  ]);
  assert.deepEqual(commands, [
    { name: "numSign", points: 10, run: "timeout 30 python .cslearn/trusted_test.py check2.py .cslearn/trusted/check2.py testNumSign" },
    { name: "mysteryFunction", points: 15, run: "timeout 30 python .cslearn/trusted_test.py check2.py .cslearn/trusted/check2.py testFlowChart" },
  ]);
  assert.match(setup[0]!, /cp check2\.py \.cslearn\/trusted\/check2\.py/);
  assert.ok(notes.some((n) => n.includes("testFlowChart")));
});

test("a test that only runs input()-reading code is left out", () => {
  const source = CHECK2.replace("def interactiveProgram():\n    return", "def interactiveProgram():\n    name = input()\n    print(name)").replace(
    "def runInteractiveProgram():",
    "def testInteractive():\n    interactiveProgram()\n\ndef runInteractiveProgram():"
  );
  const { commands, notes } = trustedTestCommands("check2.py", source, [{ name: "interactiveProgram", run: "python -c 'import check2; check2.testInteractive()'", points: 15 }]);
  assert.equal(commands.length, 0);
  assert.ok(notes.some((n) => n.includes("graded automatically")));
});

test("a whole-file command becomes testAll; unknown commands are dropped with a note", () => {
  const { commands, notes } = trustedTestCommands("hw/check3.py", CHECK2, [
    { name: "all", run: "python check3.py", points: 40 },
    { name: "bonus", run: "python -c 'import check3; check3.testBonus()'", points: 5 },
  ]);
  assert.equal(commands.length, 1);
  assert.match(commands[0]!.run, / testAll$/);
  assert.match(commands[0]!.run, /trusted_test\.py hw\/check3\.py \.cslearn\/trusted\/hw\/check3\.py/);
  assert.ok(notes.some((n) => n.includes('"bonus"')));
});

test("a testAll command is split into one command per score category", () => {
  const source = CHECK2.replace("def testAll():", "def testFindMultiples():\n    assert findMultiples([1], 1) == [1]\n\ndef testRemoveNonMultiples():\n    removeNonMultiples([1], 1)\n    assert True\n\ndef testAll():");
  const { commands } = trustedTestCommands("check3.py", source, [{ name: "testAll", run: "python check3.py", points: null }], [
    { name: "numSign", maxScore: 10 },
    { name: "findMultiples / removeNonMultiples", maxScore: 20 },
    { name: "drawing", maxScore: 5 },
  ]);
  assert.deepEqual(
    commands.map((c) => [c.name, c.points, c.run.split(" ").pop()]),
    [
      ["numSign", 10, "testNumSign"],
      ["findMultiples / removeNonMultiples", 20, "testFindMultiples,testRemoveNonMultiples"],
    ]
  );
});

test("data files the tests read but the bundle lacks are reported", () => {
  const tests = `def testReadFile():\n    assert readFile("data/test_dna.txt") == "ATG"\n    assert len(readFile("data/human_p53.txt")) == 19\n    t = makeCodonDictionary("data/codon_table.json")\n`;
  assert.deepEqual(
    missingDataFiles([{ path: "hw6_protein_tests.py", text: tests }], ["hw6_protein.py", "hw6_protein_tests.py", "data/test_dna.txt", "data/codon_table.json"]),
    ["data/human_p53.txt"]
  );
});
