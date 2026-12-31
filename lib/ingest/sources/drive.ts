import { ARCHIVE_EXTENSIONS, zipFiles } from "@/lib/ingest/code/archive";
import { CODE_FILE, assignmentFolder } from "@/lib/ingest/code/layout";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import type { drive_v3 } from "googleapis";
import {
  driveErrorMessage,
  driveRequestOptions,
  fetchDriveFileAs,
  getDriveClient,
  parseDriveFolderUrl,
  resourceKeyHeaderFor,
} from "@/lib/google/drive";
import { MAX_METADATA_BYTES, attachLectureMetadata, metadataFilesBesideVideos, organizeLectureFolders, readLectureMetadata } from "@/lib/ingest/lecture-metadata";
import type { CodeBundle, Source, SourceFile } from "@/lib/ingest/types";

const ARCHIVE_MIME_TYPES = new Set(["application/zip", "application/x-zip-compressed", "application/x-tar", "application/gzip", "application/x-gzip", "application/x-compressed-tar"]);

// Source adapter for a Google Drive folder: walks the tree and returns every
// file as a SourceFile. Folder names survive only as each file's folderPath.

const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
/** A code folder past this many files is skipped with a warning (it's probably a whole dataset). */
const MAX_FOLDER_BUNDLE_FILES = 500;

/**
 * Folders never worth reading: git internals and installed dependencies (a
 * grader repo copied into Drive brings its .git along). Same list as GitHub's.
 */
const SKIPPED_FOLDERS = new Set(["node_modules", "vendor", "dist", "build", "__pycache__", "venv", ".venv", "site-packages", ".git"]);
const isSkippedFolder = (name: string) => SKIPPED_FOLDERS.has(name);
/** Dot-folders (.github/...) can hold graders but never course documents. */
const inDotFolder = (file: SourceFile) => [...file.folderPath, file.name].some((segment) => segment.startsWith("."));
/**
 * Files that mark a folder as staff-only grader code: a Gradescope autograder
 * or a rubric grader's per-assignment config. (Not Autolab: an assessment
 * folder often keeps the student handout beside autograde-Makefile.)
 */
const GRADER_MARKER = /(^|\/)run_autograder$|(^|\/)assignments\/[^/]+\/config\.ya?ml$/i;
/** Notes for coding agents and tooling, not course documents. */
const TOOLING_DOC = /^(claude|agents|contributing|changelog|license|code_of_conduct|security)(\.md)?$/i;

/** Files that read as course content; everything else in a code folder is only code. */
function isLessonDocument(file: SourceFile): boolean {
  if (file.mimeType.startsWith("application/vnd.google-apps.") || file.mimeType.startsWith("video/")) return true;
  return /\.(pdf|docx?|pptx?|md|markdown|ipynb|html?)$/i.test(file.name);
}

const relativePath = (file: SourceFile) => [...file.folderPath, file.name].join("/");
const MAX_DEPTH = 6;

export type DriveFolderGroup = { folderId: string; folderName: string; files: SourceFile[] };

export type DriveFolderTree = {
  /** One group per top-level subfolder, or a single group of loose files. */
  groups: DriveFolderGroup[];
  /** True when the root had no subfolders. */
  isFlat: boolean;
};

async function listChildren(
  drive: drive_v3.Drive,
  folderId: string,
  resourceKeyHeader: string | undefined
): Promise<SourceFile[]> {
  const entries: SourceFile[] = [];
  let pageToken: string | undefined;

  do {
    const { data } = await drive.files.list(
      {
        q: `'${folderId}' in parents and trashed = false`,
        fields: "nextPageToken, files(id, name, mimeType, webViewLink)",
        orderBy: "name_natural",
        pageSize: 200,
        pageToken,
        spaces: "drive",
        // Without these, a folder in a Shared Drive comes back empty, no error.
        supportsAllDrives: true,
        includeItemsFromAllDrives: true,
      },
      driveRequestOptions(resourceKeyHeader)
    );
    for (const file of data.files ?? []) {
      if (!file.id || !file.name || !file.mimeType) continue;
      entries.push({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        url: file.webViewLink ?? null,
        folderPath: [],
      });
    }
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);

  return entries;
}

/** Every file under a folder at any depth (capped at MAX_DEPTH), each with its folder path. */
async function listFilesRecursive(
  drive: drive_v3.Drive,
  folderId: string,
  resourceKeyHeader: string | undefined,
  folderPath: string[],
  depth = 1
): Promise<SourceFile[]> {
  const children = await listChildren(drive, folderId, resourceKeyHeader);
  const files = children.filter((c) => c.mimeType !== FOLDER_MIME_TYPE).map((f) => ({ ...f, folderPath }));
  if (depth >= MAX_DEPTH) return files;

  const nested = await Promise.all(
    children
      .filter((c) => c.mimeType === FOLDER_MIME_TYPE && !isSkippedFolder(c.name))
      .map((folder) =>
        listFilesRecursive(drive, folder.id, resourceKeyHeader, [...folderPath, folder.name], depth + 1)
      )
  );
  return [...files, ...nested.flat()];
}

/**
 * The folder's files grouped by top-level subfolder. Used by the import
 * dialog's preview (file count, subfolder names) and by listDriveFiles.
 */
export async function readDriveFolder(
  drive: drive_v3.Drive,
  rootFolderId: string,
  resourceKeyHeader: string | undefined
): Promise<DriveFolderTree> {
  const rootChildren = await listChildren(drive, rootFolderId, resourceKeyHeader);
  const subfolders = rootChildren.filter((c) => c.mimeType === FOLDER_MIME_TYPE && !isSkippedFolder(c.name));

  if (subfolders.length === 0) {
    const looseFiles = rootChildren.filter((c) => c.mimeType !== FOLDER_MIME_TYPE);
    if (looseFiles.length === 0) return { groups: [], isFlat: true };
    const { data: rootFolder } = await drive.files.get(
      { fileId: rootFolderId, fields: "name", supportsAllDrives: true },
      driveRequestOptions(resourceKeyHeader)
    );
    return {
      groups: [{ folderId: rootFolderId, folderName: rootFolder.name ?? "Imported unit", files: looseFiles }],
      isFlat: true,
    };
  }

  const groups: DriveFolderGroup[] = [];
  // Files beside the subfolders (a handout next to its code folder) belong to no subfolder.
  const looseFiles = rootChildren.filter((c) => c.mimeType !== FOLDER_MIME_TYPE);
  if (looseFiles.length > 0) groups.push({ folderId: rootFolderId, folderName: "", files: looseFiles });
  for (const folder of subfolders) {
    const files = await listFilesRecursive(drive, folder.id, resourceKeyHeader, []);
    groups.push({ folderId: folder.id, folderName: folder.name, files });
  }
  console.log(
    `readDriveFolder: ${rootFolderId} has ${groups.reduce((n, g) => n + g.files.length, 0)} file(s) in ${subfolders.length} subfolder(s)`
  );
  return { groups, isFlat: false };
}

/**
 * Folder layout is not a contract: every file in one flat list, with its
 * top-level folder name prepended to folderPath as a hint.
 */
export function flattenDriveFolder(tree: DriveFolderTree): SourceFile[] {
  return tree.groups.flatMap((group) =>
    group.files.map((file) => ({
      ...file,
      folderPath: tree.isFlat || !group.folderName ? file.folderPath : [group.folderName, ...file.folderPath],
    }))
  );
}

/** A Drive folder link (or bare folder id) as a Source. */
export async function openDriveSource(folderUrl: string): Promise<Source> {
  const folder = parseDriveFolderUrl(folderUrl);
  const resourceKeyHeader = resourceKeyHeaderFor(folder);
  const drive = await getDriveClient();

  return {
    kind: "drive",
    rootRef: folder.folderId,
    description: "the Drive folder",
    drive,
    async list() {
      const [tree, root] = await Promise.all([
        readDriveFolder(drive, folder.folderId, resourceKeyHeader),
        drive.files.get({ fileId: folder.folderId, fields: "name", supportsAllDrives: true }, driveRequestOptions(resourceKeyHeader)),
      ]).catch((error) => {
        throw new Error(driveErrorMessage(error));
      });
      // Archives (an Autolab export, a Gradescope autograder zip) are programming material, not lessons.
      const all = flattenDriveFolder(tree);
      const isArchive = (f: SourceFile) => ARCHIVE_MIME_TYPES.has(f.mimeType) || ARCHIVE_EXTENSIONS.test(f.name);
      const nonArchives = all.filter((f) => !isArchive(f));
      const warnings: string[] = [];

      // Loose code (autograding/hw1/grader.py, labs/lab2/main.c): one bundle per
      // assignment folder, the same layout rules as a GitHub repository. Code
      // at the top means the whole shared folder is one assignment.
      const codeFolders = new Set(nonArchives.filter((f) => CODE_FILE.test(relativePath(f))).map((f) => assignmentFolder(relativePath(f))));
      const bundleRoots = codeFolders.has("") ? [""] : [...codeFolders];
      const inCodeFolder = (f: SourceFile, dir: string) => !dir || relativePath(f).startsWith(`${dir}/`);
      const topOfCodeFolder = (f: SourceFile, dir: string) => relativePath(f).slice(dir ? dir.length + 1 : 0).split("/").length === 1;
      const isDocument = (f: SourceFile) => isLessonDocument(f) && !inDotFolder(f) && !TOOLING_DOC.test(f.name);
      // A grader is staff-only: none of its documents (even a top-level README) are lessons.
      const isGraderFolder = (dir: string) =>
        nonArchives.some((f) => inCodeFolder(f, dir) && GRADER_MARKER.test(relativePath(f).slice(dir ? dir.length + 1 : 0)));
      const folderBundles: CodeBundle[] = [];
      for (const dir of bundleRoots) {
        const inFolder = nonArchives.filter((f) => inCodeFolder(f, dir));
        const label = dir || root.data.name?.trim() || "code";
        if (inFolder.length > MAX_FOLDER_BUNDLE_FILES) {
          warnings.push(`Skipped the code in "${label}": over ${MAX_FOLDER_BUNDLE_FILES} files.`);
          continue;
        }
        const writeups = nonArchives
          .filter((f) => !isGraderFolder(dir) && isDocument(f) && ((inCodeFolder(f, dir) && topOfCodeFolder(f, dir)) || (Boolean(dir) && relativePath(f).replace(/\.[^./]+$/, "").toLowerCase() === dir.toLowerCase())))
          .sort((a, b) => Number(!/^readme/i.test(a.name)) - Number(!/^readme/i.test(b.name)))
          .map((f) => f.id);
        // Google Docs/Slides have no original bytes; they're writeups, not code.
        const downloadable = inFolder.filter((f) => !f.mimeType.startsWith("application/vnd.google-apps."));
        folderBundles.push({
          id: `drive-folder:${folder.folderId}${dir ? `/${dir}` : ""}`,
          name: label,
          url: `https://drive.google.com/drive/folders/${folder.folderId}`,
          kind: "folder",
          writeupFileIds: writeups,
          context: dir ? `folder ${dir} of the shared Drive folder` : "the shared Drive folder",
          async download() {
            const fetched = await mapWithConcurrencyLimit(downloadable, 6, async (f) => ({
              path: dir ? relativePath(f).slice(dir.length + 1) : relativePath(f),
              bytes: await fetchDriveFileAs(drive, f, "original", resourceKeyHeader).catch(() => null),
            }));
            const ok = fetched.filter((f): f is { path: string; bytes: Buffer } => f.bytes !== null);
            if (ok.length < fetched.length) console.warn(`drive: ${fetched.length - ok.length} file(s) of "${label}" couldn't be downloaded`);
            return ok.length > 0 ? { bytes: await zipFiles(ok), fileName: `${label.replace(/\//g, "-")}.zip` } : null;
          },
        });
      }
      // Code files aren't lessons. Documents at the top of a code folder still are
      // (a handout next to its starter code); ones deeper inside it (src/README.md,
      // a grader's rubric template), in dot-folders or written for tooling are part
      // of the code.
      const files = nonArchives.filter((f) => {
        if (inDotFolder(f) || TOOLING_DOC.test(f.name)) return false;
        const codeDir = bundleRoots.find((dir) => inCodeFolder(f, dir));
        if (codeDir === undefined) return true;
        return isDocument(f) && topOfCodeFolder(f, codeDir) && !isGraderFolder(codeDir);
      });

      const code: CodeBundle[] = all.filter(isArchive).map((archive) => ({
        id: archive.id,
        name: archive.name,
        url: archive.url ?? `https://drive.google.com/file/d/${archive.id}/view`,
        kind: "archive" as const,
        // Its writeup, if any, is usually beside it.
        writeupFileIds: files.filter((f) => f.folderPath.join("/") === archive.folderPath.join("/")).map((f) => f.id),
        context: archive.folderPath.length > 0 ? `in folder ${archive.folderPath.join(" / ")}` : "in the shared folder",
        async download() {
          const bytes = await fetchDriveFileAs(drive, archive, "original", resourceKeyHeader).catch(() => null);
          return bytes ? { bytes, fileName: archive.name } : null;
        },
      }));
      // A recording in its own folder beside a .json (the video team's lecture
      // metadata): the metadata rides on the recording and the .json isn't a lesson.
      const metadataFiles = metadataFilesBesideVideos(files);
      const metadataById = new Map<string, { text: string; title: string | null }>();
      await mapWithConcurrencyLimit(metadataFiles, 6, async (f) => {
        const bytes = await fetchDriveFileAs(drive, f, "original", resourceKeyHeader).catch(() => null);
        const meta = bytes && bytes.length <= MAX_METADATA_BYTES ? readLectureMetadata(bytes.toString("utf-8")) : null;
        if (meta) metadataById.set(f.id, meta);
      });
      if (metadataFiles.length > 0) {
        console.log(`drive: read lecture metadata from ${metadataById.size} of ${metadataFiles.length} .json file(s) beside recordings`);
      }
      // Every lecture folder repeats the same names (camera.mp4, screen.mp4, metadata.json):
      // scope duplicate-matching to the folder and keep one recording per lecture.
      const lectures = organizeLectureFolders(files);
      if (lectures.droppedRecordingIds.size > 0) {
        console.log(`drive: kept one recording per lecture folder, left out ${lectures.droppedRecordingIds.size} other view(s) (e.g. a silent screen capture)`);
      }
      const metadataIds = new Set(metadataFiles.map((f) => f.id));
      const lessonFiles = attachLectureMetadata(lectures.files, metadataById).filter(
        (f) => !metadataIds.has(f.id) && !lectures.droppedRecordingIds.has(f.id)
      );

      return {
        title: root.data.name?.trim() ?? "",
        summary: null,
        files: lessonFiles,
        code: [...code, ...folderBundles],
        groupNames: tree.isFlat
          ? []
          : tree.groups.filter((g) => g.files.length > 0).map((g) => g.folderName.trim()).filter(Boolean),
        warnings,
      };
    },
    fetch: (file, format) => fetchDriveFileAs(drive, file, format, resourceKeyHeader),
  };
}
