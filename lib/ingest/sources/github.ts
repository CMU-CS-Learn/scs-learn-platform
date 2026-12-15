import { mapWithConcurrencyLimit } from "@/lib/ingest/concurrency";
import { ARCHIVE_EXTENSIONS, zipFiles } from "@/lib/ingest/code/archive";
import { CODE_FILE, assignmentFolder } from "@/lib/ingest/code/layout";
import { githubApi, githubAuthHeaders, repoApiPath, type RepoMeta } from "@/lib/ingest/sources/github-api";
import { safeFetch } from "@/lib/ingest/sources/http";
import { createLinkCollector } from "@/lib/ingest/sources/links";
import { extractMarkdownLinks } from "@/lib/ingest/text";
import { mimeTypeForPath, parseGithubUrl } from "@/lib/ingest/sources/urls";
import type { CodeBundle, Source, SourceFile } from "@/lib/ingest/types";

// Source adapter for a GitHub repository (or one folder of it). Listing takes
// a few API calls; file bytes come from raw.githubusercontent.com, which isn't
// subject to the API's 60-requests/hour unauthenticated limit. Set
// GITHUB_TOKEN to read private repositories.
//
// Documents (PDF, slides, Word, Markdown, notebooks, HTML) become lessons.
// Code becomes code bundles for the programming-assignment step: one per
// assignment folder (hw3/, labs/lab2/), or the whole repository when its code
// sits at the top. Links in the Markdown files are followed like a website's
// (see links.ts) - a README's lecture videos, a lab handout's starter repo.

const MAX_FILES = Number(process.env.INGEST_MAX_REPO_FILES) > 0 ? Number(process.env.INGEST_MAX_REPO_FILES) : 1000;
const MAX_LINKED_FILES = 300;
/** Markdown files scanned for outside links. READMEs come first. */
const MAX_MARKDOWN_SCANNED = 60;
const MAX_MARKDOWN_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** A folder bundle is fetched file by file; past these it's skipped with a warning. */
const MAX_FOLDER_BUNDLE_FILES = 500;
const MAX_FOLDER_BUNDLE_BYTES = 80 * 1024 * 1024;
const SKIPPED_DIRECTORIES = new Set(["node_modules", "vendor", "dist", "build", "__pycache__", "venv", ".venv", "site-packages", ".git"]);

type TreeEntry = { path: string; type: string; size?: number };

/** Dot-folders and dependency folders hold no course documents. */
function isSkippedForDocuments(path: string): boolean {
  return path.split("/").some((segment) => segment.startsWith(".") || SKIPPED_DIRECTORIES.has(segment));
}

/** Code bundles keep dot-folders (.github/classroom holds graders), not dependencies. */
function isSkippedForCode(path: string): boolean {
  return path.split("/").some((segment) => SKIPPED_DIRECTORIES.has(segment));
}

/** Site tooling in dot-folders (.tools/, .github/workflows) doesn't make the repository an assignment. */
function isDotPath(path: string): boolean {
  return path.split("/").some((segment) => segment.startsWith("."));
}

export async function openGithubSource(repoUrl: string): Promise<Source> {
  const { owner, repo, ref, path: rootPath } = parseGithubUrl(repoUrl);
  const repoPath = repoApiPath(owner, repo);
  const prefix = rootPath ? `${rootPath.replace(/\/+$/, "")}/` : "";
  // Resolved in list(); downloads pin to this commit so one run reads one snapshot.
  let commitSha: string | null = null;
  const linked = createLinkCollector({ maxFiles: MAX_LINKED_FILES });

  const rawUrl = (path: string) =>
    `https://raw.githubusercontent.com/${owner}/${repo}/${commitSha}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const rawFile = async (path: string, maxBytes: number) => {
    try {
      return (await safeFetch(rawUrl(path), { maxBytes, headers: githubAuthHeaders() }))?.body ?? null;
    } catch (error) {
      console.warn(`github: download failed for ${path}:`, error instanceof Error ? error.message : error);
      return null;
    }
  };

  return {
    kind: "github",
    rootRef: `github:${owner}/${repo}:${rootPath}`,
    description: "the GitHub repository",

    async list() {
      const meta = await githubApi<RepoMeta>(repoPath);
      const branch = ref ?? meta.default_branch;
      const commit = await githubApi<{ sha: string }>(`${repoPath}/commits/${encodeURIComponent(branch)}`);
      commitSha = commit.sha;
      const tree = await githubApi<{ tree: TreeEntry[]; truncated: boolean }>(`${repoPath}/git/trees/${commit.sha}?recursive=1`);

      const warnings: string[] = [];
      if (tree.truncated) warnings.push("The repository is very large; GitHub only listed part of it.");
      const blobs = tree.tree.filter((e) => e.type === "blob" && e.path.startsWith(prefix));
      const fileUrl = (path: string) => `https://github.com/${owner}/${repo}/blob/${branch}/${path.split("/").map(encodeURIComponent).join("/")}`;
      const fileId = (path: string) => `github:${owner}/${repo}:${path}`;

      // Documents -> lesson files.
      const files: SourceFile[] = [];
      let skippedLarge = 0;
      for (const entry of blobs) {
        if (isSkippedForDocuments(entry.path)) continue;
        const mimeType = mimeTypeForPath(entry.path);
        if (!mimeType) continue;
        if ((entry.size ?? 0) > MAX_FILE_BYTES) {
          skippedLarge += 1;
          continue;
        }
        const relative = entry.path.slice(prefix.length).split("/");
        const name = relative.pop()!;
        files.push({
          // No commit in the id: a new commit must not make every file look new.
          id: fileId(entry.path),
          name,
          mimeType,
          url: fileUrl(entry.path),
          folderPath: relative,
          dedupeScope: relative.join("/"),
        });
      }
      if (skippedLarge > 0) warnings.push(`Skipped ${skippedLarge} file(s) over 50 MB.`);
      if (files.length > MAX_FILES) {
        warnings.push(`Only the first ${MAX_FILES} of ${files.length} documents were imported. Link a folder of the repository to import the rest, or raise INGEST_MAX_REPO_FILES.`);
        files.length = MAX_FILES;
      }
      const documentsIn = (dir: string) =>
        files.filter((f) => f.id.startsWith(fileId(dir)) && !f.id.slice(fileId(dir).length).includes("/")).map((f) => f.id);

      // Code -> one bundle per assignment folder; archives -> their own bundles.
      const code: CodeBundle[] = [];
      const codeEntries = blobs.filter((e) => !isSkippedForCode(e.path) && !mimeTypeForPath(e.path));
      for (const entry of codeEntries.filter((e) => ARCHIVE_EXTENSIONS.test(e.path))) {
        const name = entry.path.split("/").pop()!;
        const dir = entry.path.replace(/[^/]*$/, "");
        code.push({
          id: fileId(entry.path),
          name,
          url: fileUrl(entry.path),
          kind: "archive",
          writeupFileIds: documentsIn(dir),
          context: `in ${dir || "the repository root"}`,
          download: async () => {
            const bytes = await rawFile(entry.path, MAX_FILE_BYTES);
            return bytes ? { bytes, fileName: name } : null;
          },
        });
      }
      const folders = new Set(
        codeEntries
          .filter((e) => CODE_FILE.test(e.path) && !ARCHIVE_EXTENSIONS.test(e.path) && !isDotPath(e.path.slice(prefix.length)))
          .map((e) => assignmentFolder(e.path.slice(prefix.length)))
      );
      // Code at the top means the repository (or linked folder) is itself one assignment.
      const bundleRoots = folders.has("") ? [""] : [...folders];
      for (const folder of bundleRoots) {
        const dir = `${prefix}${folder ? `${folder}/` : ""}`;
        const inFolder = blobs.filter((e) => e.path.startsWith(dir) && !isSkippedForCode(e.path));
        const bytes = inFolder.reduce((n, e) => n + (e.size ?? 0), 0);
        const label = folder || meta.name;
        if (inFolder.length > MAX_FOLDER_BUNDLE_FILES || bytes > MAX_FOLDER_BUNDLE_BYTES) {
          warnings.push(`Skipped the code in "${label}": over ${MAX_FOLDER_BUNDLE_FILES} files or ${MAX_FOLDER_BUNDLE_BYTES / 1024 / 1024} MB.`);
          continue;
        }
        // Writeups: documents in the folder (README first), or a sibling named after it (labs/lab2.md for labs/lab2/).
        const writeups = files
          .filter((f) => {
            const path = f.id.slice(fileId("").length);
            if (path.startsWith(dir)) return true;
            return Boolean(folder) && path.replace(/\.[^./]+$/, "").toLowerCase() === `${prefix}${folder}`.toLowerCase();
          })
          .sort((a, b) => Number(!/^readme/i.test(a.name)) - Number(!/^readme/i.test(b.name)))
          .map((f) => f.id);
        code.push({
          id: `github-repo:${meta.full_name}${dir ? `:${dir.replace(/\/$/, "")}` : ""}`,
          name: label,
          url: dir ? `${meta.html_url}/tree/${branch}/${dir.replace(/\/$/, "")}` : meta.html_url,
          kind: folder ? "folder" : "repository",
          writeupFileIds: writeups,
          context: folder ? `folder ${folder} of ${meta.full_name}` : meta.full_name,
          repo: { description: meta.description, stars: meta.stargazers_count, sizeKb: meta.size, fork: meta.fork, commitSha: commit.sha },
          download: async () => {
            const fetched = await mapWithConcurrencyLimit(inFolder, 8, async (e) => ({ path: e.path.slice(dir.length), bytes: await rawFile(e.path, MAX_FILE_BYTES) }));
            const ok = fetched.filter((f): f is { path: string; bytes: Buffer } => f.bytes !== null);
            if (ok.length < fetched.length) console.warn(`github: ${fetched.length - ok.length} file(s) of "${label}" couldn't be downloaded`);
            return ok.length > 0 ? { bytes: await zipFiles(ok), fileName: `${label.replace(/\//g, "-")}.zip` } : null;
          },
        });
      }

      // Unit suggestions come from the repository's own top-level folders.
      const groupNames = [...new Set(files.map((f) => f.folderPath[0]).filter((n): n is string => Boolean(n)))];

      // Outside links in the Markdown files, READMEs first.
      const markdown = files
        .filter((f) => f.mimeType === "text/markdown")
        .sort((a, b) => Number(!/^readme/i.test(a.name)) - Number(!/^readme/i.test(b.name)) || a.folderPath.length - b.folderPath.length)
        .slice(0, MAX_MARKDOWN_SCANNED);
      const thisRepo = new RegExp(`^https?://(www\\.)?github\\.com/${owner}/${repo}(\\.git)?(/|$)`, "i");
      await mapWithConcurrencyLimit(markdown, 6, async (file) => {
        const body = await rawFile(file.id.slice(fileId("").length), MAX_MARKDOWN_BYTES);
        if (!body) return;
        for (const link of extractMarkdownLinks(body.toString("utf-8"))) {
          // A link back into this repository is already listed.
          if (thisRepo.test(link.href)) continue;
          linked.add(link, [...file.folderPath, file.name], file.id);
        }
      });
      await linked.finish();
      const linkedFiles = linked.files();
      warnings.push(...linked.warnings());
      if (linkedFiles.length > 0) console.log(`github: ${linkedFiles.length} file(s) linked from Markdown`);
      files.push(...linkedFiles);
      code.push(...linked.code());

      console.log(`github: ${owner}/${repo}@${branch} (${commit.sha.slice(0, 7)}): ${files.length} document(s), ${code.length} code bundle(s)`);
      return { title: rootPath ? `${meta.name}/${rootPath}` : meta.name, summary: meta.description, files, groupNames, warnings, code };
    },

    async fetch(file, format) {
      if (!file.id.startsWith("github:")) return linked.fetch(file, format);
      // Repository files are what they are: only their own bytes, or the same
      // bytes when they already are the requested format.
      const isPdf = file.mimeType === "application/pdf";
      const isOoxml = file.mimeType.startsWith("application/vnd.openxmlformats");
      if (format === "text" || (format === "pdf" && !isPdf) || (format === "ooxml" && !isOoxml)) return null;
      if (!commitSha) throw new Error("github: fetch called before list()");
      return rawFile(file.id.slice(`github:${owner}/${repo}:`.length), MAX_FILE_BYTES);
    },
  };
}
