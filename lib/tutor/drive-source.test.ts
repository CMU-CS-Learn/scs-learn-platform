import assert from "node:assert/strict";
import test from "node:test";
import { listRenders, readText, type DriveLike } from "./drive-source.ts";

const FOLDER = "application/vnd.google-apps.folder";
type Node = { id: string; name: string; folder?: boolean; md5?: string; modifiedTime?: string; children?: Node[] };

// An in-memory Drive. pageSize is honoured so paging is exercised; `failOn`
// makes list calls for one folder throw.
function fakeDrive(root: Node, opts: { pageSize?: number; failOn?: string; content?: Record<string, string> } = {}) {
  const byId = new Map<string, Node>();
  const index = (n: Node) => {
    byId.set(n.id, n);
    n.children?.forEach(index);
  };
  index(root);
  const files = {
    async list(params: { q: string; pageToken?: string }) {
      const id = /'([^']+)' in parents/.exec(params.q)![1];
      if (id === opts.failOn) throw Object.assign(new Error("boom"), { code: 503 });
      const foldersOnly = params.q.includes(FOLDER);
      const all = (byId.get(id)?.children ?? []).filter((c) => !foldersOnly || c.folder);
      const size = opts.pageSize ?? 1000;
      const start = Number(params.pageToken ?? 0);
      const page = all.slice(start, start + size);
      return {
        data: {
          nextPageToken: start + size < all.length ? String(start + size) : undefined,
          files: page.map((c) => ({
            id: c.id,
            name: c.name,
            mimeType: c.folder ? FOLDER : "text/plain",
            md5Checksum: c.md5 ?? `md5-${c.id}`,
            modifiedTime: c.modifiedTime ?? "2026-12-01T00:00:00Z",
          })),
        },
      };
    },
    async get(params: { fileId: string }) {
      return { data: opts.content?.[params.fileId] ?? "" };
    },
  };
  return { files } as unknown as DriveLike;
}

let n = 0;
const file = (name: string, extra: Partial<Node> = {}): Node => ({ id: `f${++n}`, name, ...extra });
const folder = (name: string, children: Node[], id?: string): Node => ({ id: id ?? `d${++n}`, name, folder: true, children });

function tree(): Node {
  return folder(
    "Renders",
    [
      file("pipeline_status.csv"),
      folder("Fall 2026", [
        folder("10-423 Generative AI", [
          folder("First cut", [file("F26_10-423_L09.srt")]),
          folder("Final (after QA)", [
            file("F26_10-423_L01.srt"),
            file("F26_10-423_L01.publish.json"),
            file("F26_10-423_L01.final.json"),
            file("F26_10-423_L02.srt"),
            file("notes_L2.srt"),
            file("F26_10-423_L02.mp4"),
            folder("Archive", [file("F26_10-423_L03.srt")]),
            folder("other languages", [file("F26_10-423_L01.es.srt")]),
          ]),
        ]),
        folder("10-301 Intro ML", [folder("Final (after QA)", [file("F26_10-301-601_L02.srt")])]),
        folder("Uncommitted", [folder("Final (after QA)", [file("F26_99-999_L01.srt")])]),
      ]),
    ],
    "root",
  );
}

test("listRenders: finds srt, publish and final in Final (after QA) only", async () => {
  const l = await listRenders(fakeDrive(tree()), "root", { skipFolderNames: ["uncommitted"] });
  assert.equal(l.complete, true);
  assert.deepEqual(
    l.lectures.map((x) => x.lectureKey),
    ["F26_10-301-601_L02", "F26_10-423_L01", "F26_10-423_L02"],
  );
  const l1 = l.lectures.find((x) => x.lectureKey === "F26_10-423_L01")!;
  assert.equal(l1.publish?.name, "F26_10-423_L01.publish.json");
  assert.equal(l1.final?.name, "F26_10-423_L01.final.json");
  assert.equal(l1.courseFolderName, "10-423 Generative AI");
  const l2 = l.lectures.find((x) => x.lectureKey === "F26_10-423_L02")!;
  assert.equal(l2.publish, null);
  assert.equal(l2.final, null);
});

test("listRenders: skips uncommitted course folders", async () => {
  const l = await listRenders(fakeDrive(tree()), "root", { skipFolderNames: ["uncommitted"] });
  assert.ok(!l.lectures.some((x) => x.lectureKey.includes("99-999")));
  const all = await listRenders(fakeDrive(tree()), "root");
  assert.ok(all.lectures.some((x) => x.lectureKey.includes("99-999")));
});

test("listRenders: follows nextPageToken", async () => {
  const l = await listRenders(fakeDrive(tree(), { pageSize: 1 }), "root", { skipFolderNames: ["uncommitted"] });
  assert.equal(l.complete, true);
  assert.equal(l.lectures.length, 3);
});

test("listRenders: cross-listed names parse; odd .srt names are reported", async () => {
  const l = await listRenders(fakeDrive(tree()), "root", { skipFolderNames: ["uncommitted"] });
  assert.equal(l.lectures.find((x) => x.lectureKey === "F26_10-301-601_L02")?.courseNumber, "10-301");
  assert.deepEqual(l.unrecognized, ["10-423 Generative AI/notes_L2.srt"]);
});

test("listRenders: the same lecture in two course folders keeps the newer and reports it", async () => {
  const root = folder(
    "Renders",
    [
      folder("Fall 2026", [
        folder("10-423 A", [folder("Final (after QA)", [file("F26_10-423_L01.srt", { modifiedTime: "2026-12-01T00:00:00Z" })])]),
        folder("10-423 B", [folder("Final (after QA)", [file("F26_10-423_L01.srt", { modifiedTime: "2026-12-05T00:00:00Z" })])]),
      ]),
    ],
    "root",
  );
  const l = await listRenders(fakeDrive(root), "root");
  assert.equal(l.lectures.length, 1);
  assert.equal(l.lectures[0].courseFolderName, "10-423 B");
  assert.deepEqual(l.duplicates, ["F26_10-423_L01"]);
});

test("listRenders: a failing list call gives complete false and keeps the rest", async () => {
  const root = tree();
  const course = root.children![1].children![0]; // 10-423
  const l = await listRenders(fakeDrive(root, { failOn: course.id }), "root", { skipFolderNames: ["uncommitted"] });
  assert.equal(l.complete, false);
  assert.deepEqual(l.lectures.map((x) => x.lectureKey), ["F26_10-301-601_L02"]);
  assert.match(l.errors[0], /10-423 Generative AI.*HTTP 503/);
  const dead = await listRenders(fakeDrive(root, { failOn: "root" }), "root");
  assert.equal(dead.complete, false);
  assert.equal(dead.lectures.length, 0);
});

test("readText returns the file body as text", async () => {
  const drive = fakeDrive(tree(), { content: { x: "1\n00:00:01,000 --> 00:00:02,000\nhi\n" } });
  assert.match(await readText(drive, "x"), /hi/);
});
