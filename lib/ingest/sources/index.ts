import { openDriveSource } from "@/lib/ingest/sources/drive";
import { openGithubSource } from "@/lib/ingest/sources/github";
import { detectSourceKind, normalizeSourceLinks } from "@/lib/ingest/sources/urls";
import { openWebSource } from "@/lib/ingest/sources/web";
import type { CodeBundle, Source, SourceFile, SourceListing } from "@/lib/ingest/types";

/**
 * One Source over every link the instructor gave: Google Drive folders,
 * GitHub repositories, course websites, in any mix. To add a kind of source
 * (Canvas, Box, ...), write an adapter implementing Source and route to it
 * in openOne.
 */
export async function openSources(links: readonly string[]): Promise<Source> {
  return combineSources(await Promise.all(normalizeSourceLinks(links).map(openOne)));
}

async function openOne(link: string): Promise<Source> {
  switch (detectSourceKind(link)) {
    case "drive":
      return openDriveSource(link);
    case "github":
      return openGithubSource(link);
    case "web":
      return openWebSource(link);
  }
}

/**
 * Several sources as one. A file reachable from more than one (a repository
 * file the course site links to, a Google Doc both linked from the site and
 * in the Drive folder) has the same id in each and is imported once, from
 * the first link that has it. One source passes through unchanged apart from
 * its listing's parts.
 */
function combineSources(sources: Source[]): Source {
  const only = sources.length === 1 ? sources[0]! : null;
  const owner = new Map<string, Source>();
  return {
    kind: only ? only.kind : "mixed",
    rootRef: sources.map((s) => s.rootRef).join(" + "),
    description: only ? only.description : `the course's materials (${sources.map((s) => s.description).join(", ")})`,
    drive: sources.find((s) => s.drive)?.drive,
    async list(): Promise<SourceListing> {
      const listings = await Promise.all(sources.map((s) => s.list()));
      // Code linked from several places (the site and the repo both link a lab's starter repo) is one bundle.
      // A link into a repository that is itself being imported adds nothing: its own listing already found its code.
      const importedRepos = sources
        .filter((s) => s.kind === "github")
        .map((s) => s.rootRef.match(/^github:([^/]+\/[^:]+):/)?.[1]?.toLowerCase())
        .filter((r): r is string => Boolean(r));
      const ownBundleIds = new Set(listings.filter((_, i) => sources[i]!.kind === "github").flatMap((l) => l.code.map((b) => b.id)));
      const redundant = (bundle: CodeBundle) => {
        const repo = bundle.id.match(/^github-repo:([^:]+)/)?.[1]?.toLowerCase();
        return Boolean(repo && importedRepos.includes(repo) && !ownBundleIds.has(bundle.id));
      };
      const code = new Map<string, CodeBundle>();
      for (const bundle of listings.flatMap((l) => l.code).filter((b) => !redundant(b))) {
        const existing = code.get(bundle.id);
        if (existing) code.set(bundle.id, { ...existing, writeupFileIds: [...new Set([...existing.writeupFileIds, ...bundle.writeupFileIds])] });
        else code.set(bundle.id, bundle);
      }
      const files: SourceFile[] = [];
      const parts = listings.map((listing, i) => {
        const source = sources[i]!;
        let fileCount = 0;
        for (const file of listing.files) {
          if (owner.has(file.id)) continue;
          owner.set(file.id, source);
          files.push(file);
          fileCount++;
        }
        return { kind: source.kind as Exclude<Source["kind"], "mixed">, title: listing.title, fileCount };
      });
      return {
        title: listings.map((l) => l.title).join(" + "),
        summary: listings.map((l) => l.summary).filter(Boolean).join(" ") || null,
        files,
        groupNames: [...new Set(listings.flatMap((l) => l.groupNames))],
        warnings: listings.flatMap((l) => l.warnings.map((w) => (only ? w : `${l.title}: ${w}`))),
        code: [...code.values()],
        parts,
      };
    },
    fetch(file, format) {
      const source = owner.get(file.id);
      return source ? source.fetch(file, format) : Promise.resolve(null);
    },
  };
}
