import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { attachLectureMetadata, metadataFilesBesideVideos, organizeLectureFolders, readLectureMetadata } from "./lecture-metadata.ts";
import { duplicatesByBasename } from "./plan.ts";
import type { SourceFile } from "./types.ts";

const file = (id: string, name: string, mimeType: string, folder: string[]): SourceFile => ({ id, name, mimeType, url: null, folderPath: folder });

describe("lecture metadata", () => {
  it("flattens any JSON shape into key: value lines and finds a title", () => {
    const meta = readLectureMetadata(
      JSON.stringify({
        lecture_number: 7,
        recordingDate: "2026-02-03",
        session: { title: "Conditional expectation", instructor: "M. Harchol-Balter" },
        tags: ["probability", "expectation"],
        video_id: "abc123",
        thumbnail_url: "https://x/y.jpg",
        encoding: { codec: "h264", bitrate: 5000 },
      })
    );
    assert.ok(meta);
    assert.equal(meta.title, "Conditional expectation");
    assert.match(meta.text, /^lecture_number: 7$/m);
    assert.match(meta.text, /^recordingDate: 2026-02-03$/m);
    assert.match(meta.text, /^session\.title: Conditional expectation$/m);
    assert.match(meta.text, /^tags: probability, expectation$/m);
    assert.doesNotMatch(meta.text, /abc123|thumbnail|codec|bitrate/);
  });

  it("rejects non-JSON and empty objects", () => {
    assert.equal(readLectureMetadata("not json"), null);
    assert.equal(readLectureMetadata("{}"), null);
  });

  it("attaches a folder's JSON to its recording and leaves other JSON alone", () => {
    const files = [
      file("v1", "recording.mp4", "video/mp4", ["Lectures", "Lecture 01"]),
      file("m1", "metadata.json", "application/json", ["Lectures", "Lecture 01"]),
      file("v2", "lec2.mp4", "video/mp4", ["Lectures", "Lecture 02"]),
      file("v3", "lec2-extra.mp4", "video/mp4", ["Lectures", "Lecture 02"]),
      file("m2", "lec2.json", "application/json", ["Lectures", "Lecture 02"]),
      file("d1", "data.json", "application/json", ["Homework"]),
    ];
    assert.deepEqual(metadataFilesBesideVideos(files).map((f) => f.id), ["m1", "m2"]);
    const out = attachLectureMetadata(
      files,
      new Map([
        ["m1", { text: "lecture: 1", title: "Intro" }],
        ["m2", { text: "lecture: 2", title: null }],
      ])
    );
    const byId = new Map(out.map((f) => [f.id, f]));
    assert.equal(byId.get("v1")?.metadata, "lecture: 1");
    assert.equal(byId.get("v1")?.metadataTitle, "Intro");
    assert.equal(byId.get("v2")?.metadata, "lecture: 2");
    assert.equal(byId.get("v3")?.metadata, undefined, "lec2.json belongs to lec2.mp4 only");
    assert.equal(byId.get("d1")?.metadata, undefined);
  });

  it("treats every lecture folder as its own lecture and keeps the camera recording (it has the audio)", () => {
    const files = ["01", "02", "03"].flatMap((n) => [
      file(`cam${n}`, "camera.mp4", "video/mp4", [n]),
      file(`scr${n}`, "screen.mp4", "video/mp4", [n]),
      file(`meta${n}`, "metadata.json", "application/json", [n]),
      file(`ch${n}`, "chapters.json", "application/json", [n]),
    ]);
    const { files: scoped, droppedRecordingIds } = organizeLectureFolders(files);
    assert.deepEqual([...droppedRecordingIds].sort(), ["scr01", "scr02", "scr03"]);
    const kept = scoped.filter((f) => !droppedRecordingIds.has(f.id) && f.mimeType.startsWith("video/"));
    assert.deepEqual(duplicatesByBasename(kept), [], "camera.mp4 in three folders is three lectures, not one");
  });
});
