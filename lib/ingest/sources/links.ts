import type { drive_v3 } from "googleapis";
import {
  DOCX_MIME,
  GOOGLE_DOC_MIME,
  GOOGLE_SLIDES_MIME,
  PPTX_MIME,
  fetchDriveFileAs,
  getDriveClient,
} from "@/lib/google/drive";
import { extractYoutubeVideoId, youtubeWatchUrl } from "@/lib/google/youtube";
import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { openDriveSource } from "@/lib/ingest/sources/drive";
import { ARCHIVE_EXTENSIONS, zipFiles } from "@/lib/ingest/code/archive";
import { CODE_FILE, pairHandout } from "@/lib/ingest/code/layout";
import { githubRepoBundle, MAX_REPO_SIZE_KB } from "@/lib/ingest/sources/github-api";
import { safeFetch } from "@/lib/ingest/sources/http";
import { driveFolderIdFromUrl, fileNameFromUrl, githubBlobRef, googleFileRef, mimeTypeForPath } from "@/lib/ingest/sources/urls";
import type { CodeBundle, FetchFormat, Source, SourceFile } from "@/lib/ingest/types";

// What to do with a link found in course material (a website page, a repo's
// README): YouTube videos, Google Docs/Slides, Drive files and whole Drive
// folders, documents hosted anywhere, and code - other GitHub repositories
// (a lab's starter repo) and archives (an autograder zip) - for the
// programming-assignment step. Shared by the web and GitHub adapters, which
// only decide where links come from.
//
// Google files are read through the Drive API first - with the instructor's
// connected account, the service account, or the API key - so a privately
// shared deck still imports; the public export URL is the fallback.

const MAX_DRIVE_FOLDERS = 5;
/** Repositories linked from course material that are looked up. */
const MAX_LINKED_REPOS = 40;
/** More stars than this and it's a library the handout mentions, not the lab's starter code. */
const LIBRARY_STARS = 1000;
/** github.com/<first segment> pages that are never repositories. */
const GITHUB_NON_REPO = new Set(["orgs", "settings", "features", "topics", "marketplace", "sponsors", "apps", "login", "about", "pricing", "collections", "explore"]);
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export type FoundLink = { href: string; text: string; context: string };

type Fetcher = (format: FetchFormat) => Promise<Buffer | null>;

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Directory part of a URL, for duplicate scoping: lec3.pdf next to lec3.pptx. */
export function urlDirectory(url: URL): string {
  return `${url.origin}${url.pathname.replace(/[^/]*$/, "")}`;
}

async function download(href: string): Promise<Buffer | null> {
  try {
    return (await safeFetch(href, { maxBytes: MAX_FILE_BYTES, timeoutMs: 120_000 }))?.body ?? null;
  } catch (error) {
    console.warn(`links: download failed for ${href}:`, error instanceof Error ? error.message : error);
    return null;
  }
}

/** Public export URLs for a native Google file, used when the Drive API can't read it. */
function anonymousGoogleExport(fileId: string, mimeType: string, format: FetchFormat): string | null {
  if (mimeType === GOOGLE_SLIDES_MIME) {
    if (format === "pdf") return `https://docs.google.com/presentation/d/${fileId}/export/pdf`;
    if (format === "ooxml") return `https://docs.google.com/presentation/d/${fileId}/export/pptx`;
  }
  if (mimeType === GOOGLE_DOC_MIME) {
    if (format === "pdf") return `https://docs.google.com/document/d/${fileId}/export?format=pdf`;
    if (format === "ooxml") return `https://docs.google.com/document/d/${fileId}/export?format=docx`;
    if (format === "text") return `https://docs.google.com/document/d/${fileId}/export?format=txt`;
  }
  return null;
}

/** A plain document at a URL: its own bytes, which are also its PDF/OOXML form when it is one. */
function documentFetcher(mimeType: string, href: string): Fetcher {
  const isPdf = mimeType === "application/pdf";
  const isOoxml = mimeType === PPTX_MIME || mimeType === DOCX_MIME;
  return (format) =>
    format === "text" || (format === "pdf" && !isPdf) || (format === "ooxml" && !isOoxml) ? Promise.resolve(null) : download(href);
}

export type LinkCollector = ReturnType<typeof createLinkCollector>;

/**
 * Collects files from links. add() classifies a link right away (or queues it
 * when it needs Drive API calls); finish() resolves the queued ones. fetch()
 * serves every file this collector created.
 */
/** Server pages that CODE_FILE would mistake for code (.php, .js-built routes are pages, not starter files). */
const PAGE_LIKE = /\.(php|aspx?|jsp)$/i;

export function createLinkCollector(options: { maxFiles: number }) {
  const files = new Map<string, SourceFile>();
  const fetchers = new Map<string, Fetcher>();
  const pendingDriveFiles = new Map<string, { link: FoundLink; hint: string[] }>();
  const pendingDriveFolders = new Map<string, { href: string; hint: string[] }>();
  const pendingRepos = new Map<string, { owner: string; repo: string; ref: string | null; path: string; from: Set<string>; context: string }>();
  const code = new Map<string, CodeBundle>();
  const warnings: string[] = [];
  let capHit = false;
  let driveClient: Promise<drive_v3.Drive | null> | null = null;

  const drive = () =>
    (driveClient ??= getDriveClient().catch((error) => {
      console.warn("links: no Drive client, using public export links only:", error instanceof Error ? error.message : error);
      return null;
    }));

  function addFile(file: SourceFile, fetcher: Fetcher): void {
    if (files.has(file.id)) return;
    if (files.size >= options.maxFiles) {
      capHit = true;
      return;
    }
    files.set(file.id, file);
    fetchers.set(file.id, fetcher);
  }

  function googleFetcher(fileId: string, mimeType: string): Fetcher {
    return async (format) => {
      const client = await drive();
      const viaApi = client ? await fetchDriveFileAs(client, { id: fileId, mimeType }, format) : null;
      if (viaApi) return viaApi;
      const exportUrl = mimeType.startsWith("application/vnd.google-apps.")
        ? anonymousGoogleExport(fileId, mimeType, format)
        : format === "original" || (format === "pdf" && mimeType === "application/pdf") ||
            (format === "ooxml" && (mimeType === PPTX_MIME || mimeType === DOCX_MIME))
          ? `https://drive.google.com/uc?export=download&id=${fileId}`
          : null;
      return exportUrl ? download(exportUrl) : null;
    };
  }

  /**
   * "file" when the link became (or will become) a file, "page" when it's an
   * ordinary web page the caller may crawl, "ignored" otherwise.
   */
  /** Adds a code bundle, or merges where else it was linked from. */
  function addCode(bundle: CodeBundle): void {
    const existing = code.get(bundle.id);
    if (existing) existing.writeupFileIds = [...new Set([...existing.writeupFileIds, ...bundle.writeupFileIds])];
    else code.set(bundle.id, bundle);
  }

  /** `from`: the id of the file the link was found in - a handout, for a starter-code link. */
  function add(link: FoundLink, hint: string[], from?: string): "file" | "page" | "ignored" {
    let url: URL;
    try {
      url = new URL(link.href);
    } catch {
      return "ignored";
    }
    const context = shorten(link.context || link.text, 160);
    const folderPath = [...hint, context].filter(Boolean);

    const isYoutubeHost = /(^|\.)youtube\.com$|(^|\.)youtu\.be$|(^|\.)youtube-nocookie\.com$/.test(url.hostname);
    const videoId = isYoutubeHost ? extractYoutubeVideoId(url.href) : null;
    if (videoId) {
      const id = `youtube:${videoId}`;
      addFile(
        { id, name: shorten(link.context || link.text || "Lecture video", 120), mimeType: "video/youtube", url: youtubeWatchUrl(videoId), folderPath, dedupeScope: id },
        async () => null
      );
      return "file";
    }
    if (isYoutubeHost) return "ignored"; // channel or playlist pages: use the playlist field instead

    const folderId = driveFolderIdFromUrl(url);
    if (folderId) {
      if (pendingDriveFolders.size < MAX_DRIVE_FOLDERS) pendingDriveFolders.set(folderId, { href: url.href, hint: folderPath });
      else warnings.push(`Skipped Drive folder ${url.href}: at most ${MAX_DRIVE_FOLDERS} linked folders are imported per run.`);
      return "file";
    }

    const google = googleFileRef(url);
    if (google?.nativeMime) {
      addFile(
        // The Drive id as-is, so a Drive import of the same file is recognized.
        { id: google.fileId, name: shorten(link.text || "Google document", 100), mimeType: google.nativeMime, url: url.href, folderPath, dedupeScope: google.fileId },
        googleFetcher(google.fileId, google.nativeMime)
      );
      return "file";
    }
    if (google) {
      pendingDriveFiles.set(google.fileId, { link, hint: folderPath });
      return "file";
    }
    if (url.hostname.endsWith("google.com")) return "ignored"; // Sheets, Forms, Sites: not readable as course files

    // An archive anywhere (an autograder zip, an Autolab export): programming material.
    const blob = githubBlobRef(url);
    const archivePath = blob?.path ?? url.pathname;
    if (ARCHIVE_EXTENSIONS.test(archivePath)) {
      const href = blob?.rawUrl ?? url.href;
      const fileName = archivePath.split("/").pop()!;
      addCode({
        id: blob?.sourceRef ?? `web:${url.href}`,
        name: fileName,
        url: url.href,
        kind: "archive",
        writeupFileIds: from ? [from] : [],
        context: shorten(link.context || link.text, 160),
        async download() {
          const bytes = await download(href);
          return bytes ? { bytes, fileName } : null;
        },
      });
      return "file";
    }

    // A file page on github.com is HTML around the file; fetch the raw file instead.
    if (blob) {
      const blobMime = mimeTypeForPath(blob.path);
      if (!blobMime) return "ignored"; // code: left for the programming-assignment step
      addFile(
        {
          id: blob.sourceRef,
          name: blob.path.split("/").pop()!,
          mimeType: blobMime,
          url: url.href,
          folderPath,
          dedupeScope: blob.sourceRef.replace(/[^/:]*$/, ""),
        },
        documentFetcher(blobMime, blob.rawUrl)
      );
      return "file";
    }
    if (url.hostname === "github.com" || url.hostname === "www.github.com") {
      // A repository, or a folder of one: possibly an assignment's starter code or grader.
      const [owner, rawRepo, kind, ref, ...rest] = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      const repo = rawRepo?.replace(/\.git$/, "");
      if (!owner || !repo || GITHUB_NON_REPO.has(owner.toLowerCase()) || (kind && kind !== "tree")) return "ignored";
      if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return "ignored"; // placeholders like <your-username>
      const path = kind === "tree" ? rest.join("/") : "";
      const key = `${owner}/${repo}:${path}`.toLowerCase();
      const pending = pendingRepos.get(key);
      if (pending) {
        if (from) pending.from.add(from);
      } else if (pendingRepos.size < MAX_LINKED_REPOS) {
        pendingRepos.set(key, { owner, repo, ref: kind === "tree" ? (ref ?? null) : null, path, from: new Set(from ? [from] : []), context: shorten(link.context || link.text, 160) });
      }
      return "file";
    }

    // A single starter file linked from a page (hw1.py beside hw1-prog.pdf): a one-file code bundle.
    const codeFileName = url.pathname.split("/").pop() ?? "";
    if (CODE_FILE.test(codeFileName) && !PAGE_LIKE.test(codeFileName)) {
      addCode({
        id: `web:${url.href}`,
        name: codeFileName,
        url: url.href,
        kind: "file",
        writeupFileIds: from ? [from] : [],
        context: shorten(link.context || link.text, 160),
        async download() {
          const bytes = await download(url.href);
          return bytes ? { bytes: await zipFiles([{ path: codeFileName, bytes }]), fileName: `${codeFileName}.zip` } : null;
        },
      });
      return "file";
    }

    const mimeType = mimeTypeForPath(url.pathname);
    if (mimeType && mimeType !== "text/html") {
      addFile(
        { id: `web:${url.href}`, name: fileNameFromUrl(url), mimeType, url: url.href, folderPath, dedupeScope: urlDirectory(url) },
        documentFetcher(mimeType, url.href)
      );
      return "file";
    }
    return "page";
  }

  /** Resolves queued Drive files (their type and name) and expands Drive folders. */
  async function finish(): Promise<void> {
    if (pendingDriveFiles.size > 0) {
      const client = await drive();
      let unreadable = 0;
      await mapWithConcurrencyLimit([...pendingDriveFiles], 4, async ([fileId, { link, hint }]) => {
        const meta = client
          ? await client.files
              .get({ fileId, fields: "name, mimeType", supportsAllDrives: true })
              .then((r) => r.data)
              .catch(() => null)
          : null;
        if (!meta?.mimeType) {
          unreadable += 1;
          return;
        }
        const url = `https://drive.google.com/file/d/${fileId}/view`;
        if (meta.mimeType.startsWith("video/")) {
          addFile({ id: fileId, name: meta.name ?? link.text, mimeType: meta.mimeType, url, folderPath: hint, dedupeScope: fileId }, async () => null);
        } else {
          addFile(
            { id: fileId, name: meta.name ?? link.text, mimeType: meta.mimeType, url, folderPath: hint, dedupeScope: fileId },
            googleFetcher(fileId, meta.mimeType)
          );
        }
      });
      if (unreadable > 0) {
        warnings.push(
          `${unreadable} linked Google Drive file(s) couldn't be read. Share them as "Anyone with the link", or connect a Google account that can see them, then import again.`
        );
      }
    }

    for (const [folderId, { href, hint }] of pendingDriveFolders) {
      let folder: Source;
      let listed: SourceFile[];
      let folderListing: Awaited<ReturnType<Source["list"]>>;
      try {
        folder = await openDriveSource(href);
        folderListing = await folder.list();
        listed = folderListing.files;
      } catch (error) {
        warnings.push(`Couldn't read the linked Drive folder ${href}: ${error instanceof Error ? error.message : error}`);
        continue;
      }
      for (const bundle of folderListing.code) addCode({ ...bundle, context: [...hint, bundle.context].join(" / ") });
      for (const file of listed) {
        addFile(
          { ...file, folderPath: [...hint, ...file.folderPath], dedupeScope: `drive-folder:${folderId}` },
          (format) => folder.fetch(file, format)
        );
      }
    }

    // Linked repositories: looked up now so placeholders and big libraries drop out early.
    let libraries = 0;
    const tooBig: string[] = [];
    const unreadable: string[] = [];
    await mapWithConcurrencyLimit([...pendingRepos.values()], 4, async (pending) => {
      const bundle = await githubRepoBundle({
        owner: pending.owner,
        repo: pending.repo,
        ref: pending.ref,
        path: pending.path,
        writeupFileIds: [...pending.from],
        context: pending.context,
      }).catch(() => null);
      if (!bundle?.repo) {
        unreadable.push(`${pending.owner}/${pending.repo}`);
        return;
      }
      if (bundle.repo.stars > LIBRARY_STARS) libraries += 1;
      else if (bundle.repo.sizeKb > MAX_REPO_SIZE_KB) tooBig.push(`${pending.owner}/${pending.repo} (${Math.round(bundle.repo.sizeKb / 1024)} MB)`);
      else addCode(bundle);
    });
    if (libraries > 0) console.log(`links: ${libraries} linked repositor(ies) skipped as well-known libraries (over ${LIBRARY_STARS} stars)`);
    const names = (list: string[]) => list.slice(0, 6).join(", ") + (list.length > 6 ? `, and ${list.length - 6} more` : "");
    if (unreadable.length > 0) {
      warnings.push(
        process.env.GITHUB_TOKEN
          ? `Couldn't read ${unreadable.length} linked GitHub repositor${unreadable.length === 1 ? "y" : "ies"} (deleted, private, or a placeholder link): ${names(unreadable)}.`
          : `Couldn't look up ${unreadable.length} linked GitHub repositor${unreadable.length === 1 ? "y" : "ies"} (deleted, private, or GitHub's limit of 60 anonymous requests an hour - set GITHUB_TOKEN): ${names(unreadable)}.`
      );
    }
    if (tooBig.length > 0) {
      warnings.push(`Skipped ${tooBig.length} linked GitHub repositor${tooBig.length === 1 ? "y" : "ies"} too large to store as assignment code (over ${MAX_REPO_SIZE_KB / 1024} MB): ${names(tooBig)}.`);
    }

    if (capHit) warnings.push(`Only the first ${options.maxFiles} linked files were imported.`);
  }

  return {
    add,
    finish,
    /** Adds a file the caller found itself (a crawled page), with its own fetcher. */
    addFile,
    files: () => [...files.values()],
    // A bundle's writeup is the handout named like it (hw1.py -> hw1-prog.pdf), ahead of the page that linked it.
    code: () =>
      [...code.values()].map((bundle) => {
        const handout = pairHandout(bundle.name, [...files.values()]);
        if (handout) bundle.writeupFileIds = [handout.id, ...bundle.writeupFileIds.filter((id) => id !== handout.id)];
        return bundle;
      }),
    warnings: () => warnings,
    fetch: (file: SourceFile, format: FetchFormat) => fetchers.get(file.id)?.(format) ?? Promise.resolve(null),
  };
}
