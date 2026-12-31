// Lecture metadata (pure: no I/O, so lecture-metadata.test.ts runs under plain
// node). A recording often sits in its own folder beside a .json file the video
// team wrote (lecture number, title, date, ...). The field names vary from team
// to team, so nothing here depends on a schema: the JSON is flattened into short
// "key: value" lines the model reads, and a title is picked from likely keys.

import type { SourceFile } from "@/lib/ingest/types";

/** Largest metadata file worth reading; anything bigger is data, not metadata. */
export const MAX_METADATA_BYTES = 64 * 1024;
const MAX_LINES = 40;
const MAX_VALUE_CHARS = 300;
const MAX_TEXT_CHARS = 2000;

/** Keys that are noise for placing a lecture (ids, hashes, encoder settings, URLs). */
const NOISE_KEY = /(^|_|\b)(id|uuid|guid|hash|md5|sha\d*|checksum|etag|codec|bitrate|fps|framerate|width|height|resolution|size|bytes|encoder|thumbnail|url|uri|href|path|token|key|secret)s?$/i;
const TITLE_KEYS = ["title", "lecture_title", "lectureTitle", "name", "topic", "subject", "session_title", "sessionTitle"];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function scalarText(value: unknown): string | null {
  if (typeof value === "string") {
    const text = value.replace(/\s+/g, " ").trim();
    if (!text) return null;
    return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text;
  }
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

/** "key: value" lines for every scalar (and list of scalars) up to two levels deep. */
export function metadataLines(json: unknown): string[] {
  const lines: string[] = [];
  const walk = (value: unknown, prefix: string, depth: number) => {
    if (lines.length >= MAX_LINES) return;
    const scalar = scalarText(value);
    if (scalar !== null) {
      if (prefix) lines.push(`${prefix}: ${scalar}`);
      return;
    }
    if (Array.isArray(value)) {
      const items = value.map(scalarText).filter((s): s is string => s !== null);
      if (items.length > 0 && prefix) lines.push(`${prefix}: ${items.slice(0, 20).join(", ")}`);
      else if (depth < 2) value.slice(0, 5).forEach((item) => walk(item, prefix, depth + 1));
      return;
    }
    if (isPlainObject(value) && depth < 2) {
      for (const [key, child] of Object.entries(value)) {
        if (NOISE_KEY.test(key)) continue;
        walk(child, prefix ? `${prefix}.${key}` : key, depth + 1);
      }
    }
  };
  walk(json, "", 0);
  return lines;
}

/** The lecture's title from a likely key, top level first. */
export function metadataTitle(json: unknown): string | null {
  const objects = isPlainObject(json) ? [json, ...Object.values(json).filter(isPlainObject)] : [];
  for (const object of objects) {
    for (const key of TITLE_KEYS) {
      const match = Object.keys(object).find((k) => k.toLowerCase() === key.toLowerCase());
      const text = match ? scalarText(object[match]) : null;
      if (text) return text;
    }
  }
  return null;
}

/** Parses one metadata file; null when it isn't a JSON object or has nothing usable. */
export function readLectureMetadata(text: string): { text: string; title: string | null } | null {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  const lines = metadataLines(json);
  if (lines.length === 0) return null;
  const joined = lines.join("\n");
  return { text: joined.length > MAX_TEXT_CHARS ? `${joined.slice(0, MAX_TEXT_CHARS)}…` : joined, title: metadataTitle(json) };
}

const folderKey = (file: SourceFile) => file.folderPath.join("/");
export const isJsonFile = (file: SourceFile) => /\.json$/i.test(file.name) || file.mimeType === "application/json";
export const isVideoFile = (file: SourceFile) => file.mimeType.startsWith("video/");

/**
 * JSON files that sit in the same folder as at least one recording: those are
 * the lecture metadata files. Other JSON (a dataset, a config) is left alone.
 */
export function metadataFilesBesideVideos(files: SourceFile[]): SourceFile[] {
  const videoFolders = new Set(files.filter(isVideoFile).map(folderKey));
  return files.filter((f) => isJsonFile(f) && videoFolders.has(folderKey(f)));
}

/**
 * The camera view over a screen capture when a lecture has both: the room's
 * audio is recorded with the camera, and screen captures (PnC's screen.mp4)
 * can be silent. The slides are in the lesson anyway.
 */
function recordingScore(name: string): number {
  if (/camera|\bcam\b|speaker|presenter|gallery|webcam|face/i.test(name)) return 2;
  if (/screen|slides?|presentation|content|share/i.test(name)) return 0;
  return 1;
}

/**
 * A lecture folder (recordings beside metadata) is one lecture: same-named
 * files in different lecture folders (every folder's camera.mp4) are not
 * copies of each other, and of several recordings only the best one is a
 * lesson video. Returns the files with lecture folders scoped for
 * duplicate-matching, plus the ids of the recordings left out.
 */
export function organizeLectureFolders(files: SourceFile[]): { files: SourceFile[]; droppedRecordingIds: Set<string> } {
  const lectureFolders = new Set(metadataFilesBesideVideos(files).map(folderKey));
  const dropped = new Set<string>();
  for (const folder of lectureFolders) {
    const videos = files.filter((f) => isVideoFile(f) && folderKey(f) === folder);
    if (videos.length < 2) continue;
    const [, ...rest] = [...videos].sort((a, b) => recordingScore(b.name) - recordingScore(a.name) || a.name.localeCompare(b.name));
    for (const v of rest) dropped.add(v.id);
  }
  return {
    files: files.map((f) => (lectureFolders.has(folderKey(f)) ? { ...f, dedupeScope: `lecture:${folderKey(f)}` } : f)),
    droppedRecordingIds: dropped,
  };
}

/**
 * Copies each folder's metadata onto the recordings in it. Several JSON files
 * in one folder are joined; a metadata file whose name matches a recording's
 * (lecture3.mp4 + lecture3.json) goes only to that recording.
 */
export function attachLectureMetadata(
  files: SourceFile[],
  metadataById: Map<string, { text: string; title: string | null }>
): SourceFile[] {
  const stem = (name: string) => name.replace(/\.[^.]+$/, "").toLowerCase();
  const metaFiles = files.filter((f) => metadataById.has(f.id));
  return files.map((file) => {
    if (!isVideoFile(file)) return file;
    const inFolder = metaFiles.filter((m) => folderKey(m) === folderKey(file));
    const sameName = inFolder.filter((m) => stem(m.name) === stem(file.name));
    const videosInFolder = files.filter((f) => isVideoFile(f) && folderKey(f) === folderKey(file));
    const claimedByOthers = (m: SourceFile) => videosInFolder.some((v) => v.id !== file.id && stem(v.name) === stem(m.name));
    const chosen = sameName.length > 0 ? sameName : inFolder.filter((m) => !claimedByOthers(m));
    const metas = chosen.map((m) => metadataById.get(m.id)!);
    if (metas.length === 0) return file;
    return {
      ...file,
      metadata: metas.map((m) => m.text).join("\n\n"),
      metadataTitle: metas.find((m) => m.title)?.title ?? undefined,
    };
  });
}
