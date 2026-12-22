import { readArchive, zipFiles } from "@/lib/ingest/code/archive";
import { safeFetch } from "@/lib/ingest/sources/http";
import type { CodeBundle } from "@/lib/ingest/types";

// GitHub REST calls shared by the repository adapter and by links to other
// repositories (a lab handout's starter-code repo). GITHUB_TOKEN, when set,
// reads private repositories and raises the 60-requests/hour anonymous limit.

/** A repository download, as a zipball. GitHub's own cap on archive size is far above this. */
const MAX_REPO_ZIP_BYTES = 100 * 1024 * 1024;
/** Repositories bigger than this (GitHub's "size", in KB) are skipped as code bundles. */
export const MAX_REPO_SIZE_KB = 150 * 1024;

export function githubAuthHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN?.trim();
  return token ? { authorization: `Bearer ${token}` } : {};
}

/** Null when GitHub answers 404 (or another non-2xx). */
export async function githubApiOrNull<T>(path: string): Promise<T | null> {
  const response = await safeFetch(`https://api.github.com${path}`, {
    maxBytes: 20 * 1024 * 1024,
    headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...githubAuthHeaders() },
  });
  return response ? (JSON.parse(response.body.toString("utf-8")) as T) : null;
}

export async function githubApi<T>(path: string): Promise<T> {
  const result = await githubApiOrNull<T>(path);
  if (!result) {
    throw new Error(
      process.env.GITHUB_TOKEN
        ? "GitHub couldn't find that repository, or the configured GITHUB_TOKEN can't read it."
        : "GitHub couldn't find that repository. If it's private, set GITHUB_TOKEN on the server."
    );
  }
  return result;
}

export type RepoMeta = {
  name: string;
  full_name: string;
  description: string | null;
  default_branch: string;
  stargazers_count: number;
  size: number;
  fork: boolean;
  html_url: string;
};

export function repoApiPath(owner: string, repo: string): string {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

/**
 * The repository at `ref` (a branch or commit) as a zip. Without a token it
 * comes from codeload.github.com, which doesn't count against the API's
 * 60-requests/hour anonymous limit; with one, through the API (private repos).
 */
export async function downloadRepoZip(owner: string, repo: string, ref: string): Promise<Buffer | null> {
  const url = process.env.GITHUB_TOKEN?.trim()
    ? `https://api.github.com${repoApiPath(owner, repo)}/zipball/${encodeURIComponent(ref)}`
    : `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/${encodeURIComponent(ref)}`;
  try {
    const response = await safeFetch(url, {
      maxBytes: MAX_REPO_ZIP_BYTES,
      timeoutMs: 180_000,
      headers: { "x-github-api-version": "2022-11-28", ...githubAuthHeaders() },
    });
    return response?.body ?? null;
  } catch (error) {
    console.warn(`github: couldn't download ${owner}/${repo}@${ref}:`, error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * A whole repository (or one folder of it) as a code bundle. Null when the
 * repository doesn't exist or can't be read - links to placeholders like
 * github.com/YOUR_USERNAME/repo end here.
 */
export async function githubRepoBundle(input: {
  owner: string;
  repo: string;
  ref: string | null;
  path: string;
  writeupFileIds: string[];
  context: string;
}): Promise<CodeBundle | null> {
  // One API call per linked repository: anonymous callers get 60 an hour.
  const meta = await githubApiOrNull<RepoMeta>(repoApiPath(input.owner, input.repo)).catch(() => null);
  if (!meta) return null;
  const ref = input.ref ?? meta.default_branch;
  const path = input.path.replace(/^\/+|\/+$/g, "");
  return {
    id: `github-repo:${meta.full_name}${path ? `:${path}` : ""}`,
    name: path ? `${meta.name}/${path}` : meta.name,
    url: path ? `${meta.html_url}/tree/${ref}/${path}` : meta.html_url,
    kind: "repository",
    writeupFileIds: input.writeupFileIds,
    context: input.context,
    repo: { description: meta.description, stars: meta.stargazers_count, sizeKb: meta.size, fork: meta.fork, commitSha: null },
    async download() {
      const bytes = await downloadRepoZip(input.owner, input.repo, ref);
      if (!bytes) return null;
      if (!path) return { bytes, fileName: `${meta.name}.zip` };
      // A link to one folder: keep only that folder.
      const archive = await readArchive(bytes);
      const inside = (archive?.entries ?? []).filter((e) => e.path.startsWith(`${path}/`));
      if (inside.length === 0) return null;
      const files = await Promise.all(inside.map(async (e) => ({ path: e.path.slice(path.length + 1), bytes: await e.read() })));
      return { bytes: await zipFiles(files), fileName: `${meta.name}-${path.split("/").pop()}.zip` };
    },
  };
}
