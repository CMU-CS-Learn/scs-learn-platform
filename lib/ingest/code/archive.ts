import { gunzipSync } from "node:zlib";
import JSZip from "jszip";

// Reads the archives programming material arrives in: GitHub zipballs,
// Gradescope autograder zips, Autolab exports (.tar), and .tar.gz handouts.
// Only listing and reading single entries - nothing is ever extracted to disk
// or executed here.

export type ArchiveEntry = { path: string; size: number; read(): Promise<Buffer> };
export type Archive = { format: "zip" | "tar"; entries: ArchiveEntry[] };

export const ARCHIVE_EXTENSIONS = /\.(zip|tar|tgz|tar\.gz)$/i;

/** Entries an archive tool adds that are never course material. */
function isJunk(path: string): boolean {
  return path.startsWith("__MACOSX/") || /(^|\/)\.DS_Store$/.test(path) || path.endsWith("/");
}

/** Strips one shared top folder (GitHub zipballs wrap everything in "owner-repo-sha/"). */
function stripSharedRoot(entries: ArchiveEntry[]): ArchiveEntry[] {
  const first = entries[0]?.path.split("/")[0];
  if (!first || entries.some((e) => !e.path.startsWith(`${first}/`))) return entries;
  return entries.map((e) => ({ ...e, path: e.path.slice(first.length + 1) })).filter((e) => e.path);
}

function readTar(buffer: Buffer): ArchiveEntry[] {
  const entries: ArchiveEntry[] = [];
  let offset = 0;
  let longName: string | null = null;
  let paxPath: string | null = null;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start: number, length: number) => header.subarray(start, start + length).toString("utf-8").replace(/\0[\s\S]*$/, "");
    const size = parseInt(field(124, 12).trim() || "0", 8) || 0;
    const type = field(156, 1) || "0";
    const prefix = field(345, 155);
    const name = longName ?? paxPath ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100));
    const dataStart = offset + 512;
    const data = buffer.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === "L") {
      longName = data.toString("utf-8").replace(/\0[\s\S]*$/, "");
      continue;
    }
    if (type === "x") {
      paxPath = data.toString("utf-8").match(/\d+ path=([^\n]*)\n/)?.[1] ?? null;
      continue;
    }
    longName = null;
    paxPath = null;
    if (type === "0" || type === "\0" || type === "7") {
      const path = name.replace(/^\.\//, "");
      entries.push({ path, size, read: async () => Buffer.from(data) });
    }
  }
  return entries;
}

/** Lists an archive's files. Null when the bytes aren't a zip or tar(.gz). */
export async function readArchive(bytes: Buffer): Promise<Archive | null> {
  // zip: "PK\x03\x04"
  if (bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const zip = await JSZip.loadAsync(bytes).catch(() => null);
    if (!zip) return null;
    const entries: ArchiveEntry[] = [];
    zip.forEach((path, file) => {
      if (file.dir) return;
      // _data.uncompressedSize is set by JSZip when loading; it isn't in the public types.
      const size = (file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
      entries.push({ path, size, read: () => file.async("nodebuffer") });
    });
    return { format: "zip", entries: stripSharedRoot(entries.filter((e) => !isJunk(e.path))) };
  }
  let tar = bytes;
  // gzip: 1f 8b
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      tar = gunzipSync(bytes, { maxOutputLength: 512 * 1024 * 1024 });
    } catch {
      return null;
    }
  }
  // ustar magic at 257
  if (tar.length < 512 || !tar.subarray(257, 262).toString("latin1").startsWith("ustar")) return null;
  return { format: "tar", entries: stripSharedRoot(readTar(tar).filter((e) => !isJunk(e.path))) };
}

/** Builds a zip from files fetched one by one (a folder of a repository). */
export async function zipFiles(files: { path: string; bytes: Buffer }[]): Promise<Buffer> {
  const zip = new JSZip();
  for (const file of files) zip.file(file.path, file.bytes);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
