import { isIP } from "node:net";

// Pure URL helpers shared by the source adapters. No runtime imports beyond
// node built-ins, so urls.test.ts runs under plain node.

export type SourceKind = "drive" | "github" | "web";

export const MAX_SOURCE_LINKS = 5;

/** The links to import from: trimmed, blanks and repeats dropped, 1 to MAX_SOURCE_LINKS. */
export function normalizeSourceLinks(links: readonly string[]): string[] {
  const clean = [...new Set(links.map((l) => l.trim()).filter(Boolean))];
  if (clean.length === 0) throw new Error("Paste a link: a Google Drive folder, a GitHub repository, or a course website.");
  if (clean.length > MAX_SOURCE_LINKS) throw new Error(`Import from at most ${MAX_SOURCE_LINKS} links at once.`);
  return clean;
}

/** Which adapter handles a pasted link. A bare id is taken as a Drive folder id. */
export function detectSourceKind(input: string): SourceKind {
  const trimmed = input.trim();
  if (/^[a-zA-Z0-9_-]+$/.test(trimmed)) return "drive";
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Paste a full link: a Google Drive folder, a GitHub repository, or a course website.");
  }
  const host = url.hostname.toLowerCase();
  if (host === "drive.google.com") return "drive";
  if (host === "github.com" || host === "www.github.com") return "github";
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only http(s) links can be imported.");
  return "web";
}

export type GithubRef = { owner: string; repo: string; ref: string | null; path: string };

/** github.com/owner/repo[/tree/<ref>/<path>]. A ref containing "/" is not supported. */
export function parseGithubUrl(input: string): GithubRef {
  const url = new URL(input.trim());
  const [owner, rawRepo, kind, ref, ...rest] = url.pathname.split("/").filter(Boolean);
  const repo = rawRepo?.replace(/\.git$/, "");
  if (!owner || !repo) throw new Error("That doesn't look like a GitHub repository link (github.com/owner/repo).");
  if (kind && kind !== "tree" && kind !== "blob") {
    throw new Error("Link to the repository or one of its folders (github.com/owner/repo/tree/branch/folder).");
  }
  return {
    owner,
    repo,
    ref: kind && ref ? decodeURIComponent(ref) : null,
    path: rest.map(decodeURIComponent).join("/"),
  };
}

const EXTENSION_MIME_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  rst: "text/plain",
  html: "text/html",
  htm: "text/html",
  ipynb: "application/x-ipynb+json",
};

/** The mime type for a file the pipeline can read, by extension; null for anything else. */
export function mimeTypeForPath(path: string): string | null {
  const extension = path.match(/\.([a-zA-Z0-9]+)$/)?.[1]?.toLowerCase();
  return extension ? (EXTENSION_MIME_TYPES[extension] ?? null) : null;
}

/** The last path segment, decoded: "lec03.pdf". */
export function fileNameFromUrl(url: URL): string {
  const last = url.pathname.split("/").filter(Boolean).pop() ?? url.hostname;
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/**
 * A github.com/<owner>/<repo>/blob/<ref>/<path> file page: where its raw bytes
 * are, and the id a GitHub import gives the same file.
 */
export function githubBlobRef(url: URL): { sourceRef: string; rawUrl: string; path: string } | null {
  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null;
  const [owner, repo, kind, ref, ...rest] = url.pathname.split("/").filter(Boolean);
  if (!owner || !repo || (kind !== "blob" && kind !== "raw") || !ref || rest.length === 0) return null;
  const path = rest.map(decodeURIComponent).join("/");
  return {
    sourceRef: `github:${owner}/${repo}:${path}`,
    rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${rest.join("/")}`,
    path,
  };
}

const GOOGLE_SLIDES_MIME = "application/vnd.google-apps.presentation";
const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";

/**
 * The Drive file id behind a Google Docs/Slides or Drive file link, and its
 * native type when the link tells (a docs.google.com link does; a
 * drive.google.com/file link needs a metadata lookup).
 */
export function googleFileRef(url: URL): { fileId: string; nativeMime: string | null } | null {
  if (url.hostname === "docs.google.com") {
    const match = url.pathname.match(/^\/(presentation|document)\/d\/([a-zA-Z0-9_-]+)/);
    if (match) return { fileId: match[2]!, nativeMime: match[1] === "presentation" ? GOOGLE_SLIDES_MIME : GOOGLE_DOC_MIME };
    return null;
  }
  if (url.hostname === "drive.google.com") {
    const id = url.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/)?.[1] ?? (url.pathname === "/open" ? url.searchParams.get("id") : null);
    if (id) return { fileId: id, nativeMime: null };
  }
  return null;
}

/** The folder id of a drive.google.com folder link. */
export function driveFolderIdFromUrl(url: URL): string | null {
  if (url.hostname !== "drive.google.com") return null;
  return url.pathname.match(/\/folders\/([a-zA-Z0-9_-]+)/)?.[1] ?? null;
}

function ipv4Parts(ip: string): number[] | null {
  const parts = ip.split(".").map(Number);
  return parts.length === 4 && parts.every((p) => Number.isInteger(p) && p >= 0 && p <= 255) ? parts : null;
}

/**
 * True for addresses a server must never fetch on a user's behalf: loopback,
 * private networks, link-local (cloud metadata lives at 169.254.169.254),
 * carrier-grade NAT, multicast and unspecified.
 */
export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const [a, b] = ipv4Parts(ip)!;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b! >= 64 && b! <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 168) ||
      a! >= 224
    );
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
    if (mapped) return isPrivateAddress(mapped);
    return (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe8") ||
      lower.startsWith("fe9") ||
      lower.startsWith("fea") ||
      lower.startsWith("feb") ||
      lower.startsWith("ff")
    );
  }
  return true; // not an IP at all: refuse rather than guess
}
