// Reads the pipeline's Drive "Renders" folder for the tutor sync, read-only:
//   Renders/<term>/<course folder>/Final (after QA)/<KEY>.srt (+ .publish.json, .final.json)
// Only files directly inside "Final (after QA)" are read, so Archive/,
// "other languages/", "First cut" and the like never are.
//
// Any failed request marks the listing incomplete, which stops the planner
// from counting anything as missing. Error notes never contain IDs.
//
// Alias-free on purpose: the sync CLI imports this file directly.

import { google, type drive_v3 } from "googleapis";
import type { DriveFile, FoundLecture, Listing } from "./sync-plan.ts";
import { parseLectureFilename, pickCanonicalFiles, type CandidateFile } from "./transcripts.ts";

export type DriveLike = Pick<drive_v3.Drive, "files">;

const FOLDER = "application/vnd.google-apps.folder";
const FINAL_FOLDER = "Final (after QA)";
const SHARED = { supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: "allDrives" } as const;

export function createServiceAccountDrive(keyJson: string): drive_v3.Drive {
  const auth = new google.auth.GoogleAuth({
    credentials: JSON.parse(keyJson),
    scopes: ["https://www.googleapis.com/auth/drive.readonly"],
  });
  return google.drive({ version: "v3", auth });
}

type Item = { id: string; name: string; mimeType: string; md5: string | null; modifiedTime: string };

async function children(drive: DriveLike, folderId: string, foldersOnly: boolean): Promise<Item[]> {
  const q =
    `'${folderId.replace(/'/g, "")}' in parents and trashed = false` + (foldersOnly ? ` and mimeType = '${FOLDER}'` : "");
  const out: Item[] = [];
  let pageToken: string | undefined;
  do {
    const res = await drive.files.list({
      ...SHARED,
      q,
      pageSize: 1000,
      pageToken,
      fields: "nextPageToken, files(id,name,mimeType,md5Checksum,modifiedTime)",
    });
    for (const f of res.data.files ?? []) {
      if (!f.id || !f.name) throw new Error("Drive returned a file without an id or name");
      out.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType ?? "",
        md5: f.md5Checksum ?? null,
        modifiedTime: f.modifiedTime ?? "",
      });
    }
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

function describe(err: unknown): string {
  const e = err as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  const status = e?.response?.status ?? e?.status ?? e?.code;
  return status ? `HTTP ${String(status)}` : err instanceof Error ? err.name : "unknown error";
}

const toDriveFile = (f: Item): DriveFile => ({ id: f.id, name: f.name, md5: f.md5, modifiedTime: f.modifiedTime });

/** Lectures in one Final folder: canonical .srt per lecture plus its sidecars. */
export function lecturesInFinalFolder(
  files: Item[],
  courseFolderName: string,
): { lectures: FoundLecture[]; unrecognized: string[] } {
  const byName = new Map(files.filter((f) => f.mimeType !== FOLDER).map((f) => [f.name, f]));
  const unrecognized: string[] = [];
  const candidates: (CandidateFile & { item: Item })[] = [];
  for (const f of byName.values()) {
    if (!f.name.toLowerCase().endsWith(".srt")) continue;
    const parsed = parseLectureFilename(f.name);
    if (!parsed) {
      unrecognized.push(`${courseFolderName}/${f.name}`);
      continue;
    }
    candidates.push({
      ...parsed,
      path: `${FINAL_FOLDER}/${f.name}`,
      mtimeMs: Date.parse(f.modifiedTime) || 0,
      item: f,
    });
  }
  const lectures = pickCanonicalFiles(candidates).map((c) => {
    const { item } = c as CandidateFile & { item: Item };
    const file = {
      lectureKey: c.lectureKey,
      courseCode: c.courseCode,
      term: c.term,
      courseNumber: c.courseNumber,
      lectureNumber: c.lectureNumber,
      version: c.version,
    };
    const base = item.name.replace(/\.srt$/i, "");
    const sidecar = (ext: string) => byName.get(`${base}${ext}`) ?? byName.get(`${file.lectureKey}${ext}`) ?? null;
    const publish = sidecar(".publish.json");
    const final = sidecar(".final.json");
    return {
      ...file,
      courseFolderName,
      srt: toDriveFile(item),
      publish: publish ? toDriveFile(publish) : null,
      final: final ? toDriveFile(final) : null,
    };
  });
  return { lectures, unrecognized };
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  });
  await Promise.all(workers);
}

export async function listRenders(
  drive: DriveLike,
  rendersId: string,
  opts: { skipFolderNames?: readonly string[]; concurrency?: number } = {},
): Promise<Listing> {
  const skip = new Set((opts.skipFolderNames ?? []).map((n) => n.trim().toLowerCase()));
  const keep = (f: Item) => f.mimeType === FOLDER && !skip.has(f.name.trim().toLowerCase());
  const listing: Listing = { lectures: [], unrecognized: [], duplicates: [], complete: true, errors: [] };
  const fail = (where: string, err: unknown) => {
    listing.complete = false;
    listing.errors.push(`${where}: ${describe(err)}`);
  };

  let terms: Item[];
  try {
    terms = (await children(drive, rendersId, true)).filter(keep);
  } catch (err) {
    fail("Renders folder", err);
    return listing;
  }

  const courses: { term: Item; course: Item }[] = [];
  await pool(terms, opts.concurrency ?? 6, async (term) => {
    try {
      for (const course of (await children(drive, term.id, true)).filter(keep)) courses.push({ term, course });
    } catch (err) {
      fail(`term folder "${term.name}"`, err);
    }
  });

  const found: FoundLecture[] = [];
  await pool(courses, opts.concurrency ?? 6, async ({ term, course }) => {
    const where = `"${term.name}/${course.name}"`;
    try {
      const final = (await children(drive, course.id, true)).find((f) => f.name.trim() === FINAL_FOLDER);
      if (!final) return; // no finished lectures yet
      const { lectures, unrecognized } = lecturesInFinalFolder(await children(drive, final.id, false), course.name);
      found.push(...lectures);
      listing.unrecognized.push(...unrecognized);
    } catch (err) {
      fail(where, err);
    }
  });

  // The same lecture in two course folders: keep the newer transcript.
  const best = new Map<string, FoundLecture>();
  const dup = new Set<string>();
  for (const l of found) {
    const cur = best.get(l.lectureKey);
    if (cur) dup.add(l.lectureKey);
    if (!cur || Date.parse(l.srt.modifiedTime) > Date.parse(cur.srt.modifiedTime)) best.set(l.lectureKey, l);
  }
  listing.lectures = [...best.values()].sort((a, b) => a.lectureKey.localeCompare(b.lectureKey));
  listing.duplicates = [...dup].sort();
  listing.unrecognized.sort();
  return listing;
}

export async function readText(drive: DriveLike, fileId: string): Promise<string> {
  const res = await drive.files.get({ fileId, alt: "media", supportsAllDrives: true }, { responseType: "text" });
  const data = res.data as unknown;
  if (typeof data === "string") return data;
  if (data && typeof data === "object") return JSON.stringify(data);
  return String(data ?? "");
}
