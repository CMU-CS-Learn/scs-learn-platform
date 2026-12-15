"use client";

import type { ClipboardEvent } from "react";
import { FolderOpen, GitBranch, Globe, Plus, X } from "lucide-react";

/** Matches MAX_SOURCE_LINKS in lib/ingest/sources/urls.ts. */
const MAX_LINKS = 5;

type LinkKind = "drive" | "github" | "web";

/** Same routing as detectSourceKind on the server, for labeling rows as they're typed. */
function linkKind(link: string): LinkKind | null {
  const trimmed = link.trim();
  if (!trimmed) return null;
  if (/^[a-zA-Z0-9_-]+$/.test(trimmed)) return "drive";
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    if (host === "drive.google.com") return "drive";
    if (host === "github.com" || host === "www.github.com") return "github";
    return "web";
  } catch {
    return null;
  }
}

const KIND_LABEL: Record<LinkKind, { label: string; Icon: typeof Globe }> = {
  drive: { label: "Drive", Icon: FolderOpen },
  github: { label: "GitHub", Icon: GitBranch },
  web: { label: "Website", Icon: Globe },
};

/** True when any row is a Drive link, or nothing is entered yet - when Drive sharing tips apply. */
export function mayBeDriveImport(links: string[]): boolean {
  const kinds = links.map(linkKind).filter(Boolean);
  return kinds.length === 0 || kinds.includes("drive");
}

/** Where the course's materials live: one link per row, any mix of Drive, GitHub and websites. */
export default function SourceLinksField({
  links,
  onChange,
  disabled,
  autoFocus,
}: {
  links: string[];
  onChange: (links: string[]) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const setLink = (index: number, value: string) => onChange(links.map((l, i) => (i === index ? value : l)));

  // Pasting several links at once (one per line, or comma-separated) fills one row each.
  const onPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text").split(/[\s,;]+/).filter(Boolean);
    if (pasted.length < 2) return;
    event.preventDefault();
    const next = [...links.slice(0, index), ...pasted, ...links.slice(index + 1)].filter(
      (l, i, all) => l.trim() || all.length === 1
    );
    onChange(next.slice(0, MAX_LINKS));
  };

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-bold text-gray-600">Where the materials live</span>
      {links.map((link, index) => {
        const kind = linkKind(link);
        const badge = kind ? KIND_LABEL[kind] : null;
        return (
          <div key={index} className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                autoFocus={autoFocus && index === 0}
                type="text"
                aria-label={`Source link ${index + 1}`}
                value={link}
                onChange={(e) => setLink(index, e.target.value)}
                onPaste={(e) => onPaste(index, e)}
                placeholder={index === 0 ? "Drive folder, GitHub repository, or course website link" : "Another link"}
                disabled={disabled}
                className="w-full text-sm border border-gray-200 rounded px-3 py-2 pr-24 outline-none focus:border-iron-gray disabled:opacity-60"
              />
              {badge && (
                <span className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-[11px] font-bold text-gray-500 bg-gray-100 rounded px-1.5 py-0.5 pointer-events-none">
                  <badge.Icon size={12} />
                  {badge.label}
                </span>
              )}
            </div>
            {links.length > 1 && (
              <button
                type="button"
                onClick={() => onChange(links.filter((_, i) => i !== index))}
                disabled={disabled}
                aria-label={`Remove link ${index + 1}`}
                className="text-gray-400 hover:text-black p-1 disabled:opacity-40"
              >
                <X size={16} />
              </button>
            )}
          </div>
        );
      })}
      {links.length < MAX_LINKS && (
        <button
          type="button"
          onClick={() => onChange([...links, ""])}
          disabled={disabled}
          className="self-start inline-flex items-center gap-1 text-xs font-bold text-gray-600 hover:text-black disabled:opacity-40"
        >
          <Plus size={14} />
          Add another source
        </button>
      )}
      <span className="text-xs text-gray-500">
        Add every place this course&apos;s materials live, e.g. the course website and its GitHub repository.
        They&apos;re imported as one course, and a file found in two places is imported once.
      </span>
    </div>
  );
}

/** After scanning: what each link contributed. Nothing shown for a single link. */
export function SourceSummary({ sources }: { sources: { kind: LinkKind; title: string; fileCount: number }[] }) {
  if (sources.length < 2) return null;
  return (
    <ul className="text-sm mb-4 flex flex-col gap-1">
      {sources.map((source, index) => {
        const { label, Icon } = KIND_LABEL[source.kind];
        return (
          <li key={index} className="flex items-center gap-2">
            <Icon size={14} className="text-gray-500 shrink-0" aria-label={label} />
            <span className="truncate flex-1">{source.title}</span>
            <span className="text-gray-500 tabular-nums">
              {source.fileCount} {source.fileCount === 1 ? "file" : "files"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
