"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { handleTabListKeyDown } from "@/lib/a11y/tabs";
import LessonTitle from "@/components/lesson/LessonTitle";
import CheckpointVideo from "@/components/lesson/CheckpointVideo";
import type { VideoCheckpoint } from "@/lib/lesson/checkpoints";

export type TopicLessonBlock = {
  id: string;
  kind: "slide_file" | "video" | "question_group" | "course_notes";
  title: string | null;
  renderMode: "pdf_embed" | "slide_card_images" | "slide_rendered_images" | null;
  bodyHtml: string | null;
  renderedImageUrls: string[] | null;
  pdfUrl: string | null;
  videoUrl: string | null;
  /** Video blocks only: ungraded questions the video pauses for. */
  checkpoints?: VideoCheckpoint[] | null;
};

type LessonTab = "video" | "files";

/** The embed URL, keeping a clip's start/end (seconds) so a lesson plays only its part of a lecture. */
function youtubeEmbedUrl(url: string): string | null {
  const watch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]+)/);
  if (!watch) return null;
  const params = new URLSearchParams(url.split("?")[1] ?? "");
  const clip = new URLSearchParams();
  for (const key of ["start", "end"]) {
    const value = params.get(key);
    if (value && /^\d+$/.test(value)) clip.set(key, value);
  }
  const query = clip.toString();
  return `https://www.youtube.com/embed/${watch[1]}${query ? `?${query}` : ""}`;
}

/** Drive's own player for a Drive video link (file/d/<id>/..., open?id=<id>, uc?id=<id>). */
function driveEmbedUrl(url: string): string | null {
  if (!/(?:drive|docs)\.google\.com/.test(url)) return null;
  const id = url.match(/\/file\/d\/([\w-]+)/)?.[1] ?? url.match(/[?&]id=([\w-]+)/)?.[1];
  if (!id) return null;
  const resourceKey = url.match(/[?&]resourcekey=([\w-]+)/i)?.[1];
  return `https://drive.google.com/file/d/${id}/preview${resourceKey ? `?resourcekey=${resourceKey}` : ""}`;
}

function slideBlockHasContent(block: TopicLessonBlock): boolean {
  if (block.kind !== "slide_file") return false;
  if (block.renderMode === "pdf_embed" && block.pdfUrl) return true;
  if (block.renderMode === "slide_card_images" && block.bodyHtml) return true;
  return block.renderMode === "slide_rendered_images" && (block.renderedImageUrls?.length ?? 0) > 0;
}

export function SlideFileContent({ block }: { block: TopicLessonBlock }) {
  const hasPdf = block.renderMode === "pdf_embed" && block.pdfUrl;
  const hasCards = block.renderMode === "slide_card_images" && block.bodyHtml;
  const hasImages =
    block.renderMode === "slide_rendered_images" && (block.renderedImageUrls?.length ?? 0) > 0;

  if (hasPdf) {
    return <iframe src={block.pdfUrl!} className="slide-deck-pdf" title={block.title ?? "Slides"} />;
  }
  if (hasCards) {
    return (
      <div
        className="slide-deck lesson-content-editor prose prose-sm max-w-none"
        dangerouslySetInnerHTML={{ __html: block.bodyHtml! }}
      />
    );
  }
  if (hasImages) {
    return (
      <div className="slide-deck">
        {block.renderedImageUrls!.map((url, index) => (
          <div key={url}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={`Slide ${index + 1}`} className="slide-image" />
            {index < block.renderedImageUrls!.length - 1 && <hr className="slide-divider" />}
          </div>
        ))}
      </div>
    );
  }
  return <p className="text-sm text-gray-500 py-2">This file could not be rendered.</p>;
}

function CollapsibleFileItem({
  block,
  defaultOpen,
}: {
  block: TopicLessonBlock;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="supporting-file-item">
      <button
        type="button"
        className="supporting-file-toggle"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        {open ? (
          <ChevronDown size={18} className="shrink-0 text-gray-500" aria-hidden />
        ) : (
          <ChevronRight size={18} className="shrink-0 text-gray-500" aria-hidden />
        )}
        <span className="supporting-file-toggle-label">{block.title ?? "Untitled file"}</span>
      </button>
      {open && (
        <div className="supporting-file-panel">
          <SlideFileContent block={block} />
        </div>
      )}
    </div>
  );
}

/** A YouTube video's id and the part of it a lesson plays, when the URL sets one. */
function youtubeClip(url: string): { videoId: string; startSec: number; endSec: number | null } | null {
  const watch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]+)/);
  if (!watch) return null;
  const params = new URLSearchParams(url.split("?")[1] ?? "");
  const seconds = (key: string) => (/^\d+$/.test(params.get(key) ?? "") ? Number(params.get(key)) : null);
  return { videoId: watch[1]!, startSec: seconds("start") ?? 0, endSec: seconds("end") };
}

export function LessonVideoPanel({ block, onWatched }: { block: TopicLessonBlock; onWatched?: () => void }) {
  if (!block.videoUrl) return null;
  // YouTube plays in our own player: it keeps a clip inside its part of the
  // lecture (the embed's own `end` is unreliable), pauses for checkpoints and
  // reports ~90% watched.
  const clip = youtubeClip(block.videoUrl);
  if (clip) {
    return <CheckpointVideo {...clip} title={block.title} checkpoints={block.checkpoints ?? []} onWatched={onWatched} />;
  }
  // Drive plays in Drive's player: no checkpoints or watch tracking (it reports nothing back).
  const embedUrl = youtubeEmbedUrl(block.videoUrl) ?? driveEmbedUrl(block.videoUrl);

  return (
    <div className="lesson-video-wrap">
      {embedUrl ? (
        <iframe
          src={embedUrl}
          className="lesson-video-embed"
          allow="autoplay; fullscreen"
          allowFullScreen
          title={block.title ? `Video: ${block.title}` : "Lesson video"}
        />
      ) : (
        <a href={block.videoUrl} target="_blank" rel="noreferrer" className="text-sm text-primary underline">
          Watch video
        </a>
      )}
    </div>
  );
}

function SupportingFilesPanel({ blocks }: { blocks: TopicLessonBlock[] }) {
  const renderable = blocks.filter(slideBlockHasContent);
  if (renderable.length === 0) {
    return <p className="text-sm text-gray-500">No lesson files in this lesson.</p>;
  }

  return (
    <div className="supporting-files-list">
      {renderable.map((block, index) => (
        <CollapsibleFileItem key={block.id} block={block} defaultOpen={index === 0} />
      ))}
    </div>
  );
}

function LessonContentPanel({ block }: { block: TopicLessonBlock }) {
  if (!block.bodyHtml) {
    return <p className="text-sm text-gray-500">No lesson content in this lesson.</p>;
  }

  return (
    <div
      className="course-notes-content lesson-content-editor"
      dangerouslySetInnerHTML={{ __html: block.bodyHtml }}
    />
  );
}

const TAB_LABELS: Record<LessonTab, string> = {
  video: "Lesson Content",
  files: "Lesson Files",
};

/**
 * Topic lesson with a tab bar to switch between video and lesson files.
 * Lesson content (course notes) appears below the video when a video is present.
 */
export default function TopicLessonViewer({
  blocks,
  lessonTitle,
  onTitleChange,
}: {
  blocks: TopicLessonBlock[];
  lessonTitle: string;
  /** Instructor editor only: makes the title an inline input. */
  onTitleChange?: (title: string) => void;
}) {
  const videoBlock = blocks.find((b) => b.kind === "video" && b.videoUrl);
  const slideBlocks = blocks.filter((b) => b.kind === "slide_file");
  const notesBlock = blocks.find((b) => b.kind === "course_notes" && b.bodyHtml);

  const availableTabs = useMemo(() => {
    const tabs: LessonTab[] = [];
    if (videoBlock) tabs.push("video");
    if (slideBlocks.some(slideBlockHasContent)) tabs.push("files");
    return tabs;
  }, [videoBlock, slideBlocks]);

  const [activeTab, setActiveTab] = useState<LessonTab>(() => availableTabs[0] ?? "video");

  useEffect(() => {
    if (!availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0] ?? "video");
    }
  }, [activeTab, availableTabs]);

  const hasNotes = Boolean(notesBlock?.bodyHtml);

  if (availableTabs.length === 0 && !hasNotes) {
    return (
      <article className="topic-lesson min-h-full flex flex-col w-full">
        <div className="topic-lesson-header">
          <LessonTitle title={lessonTitle} onChange={onTitleChange} />
        </div>
        <p className="px-8 py-6 text-sm text-gray-500">
          No content loaded for this lesson. Re-import the courseware folder.
        </p>
      </article>
    );
  }

  return (
    <article className="topic-lesson min-h-full flex flex-col w-full">
      <div className="topic-lesson-header">
        <LessonTitle title={lessonTitle} onChange={onTitleChange} />

        {availableTabs.length >= 1 && (
          <div className="lesson-tab-bar" role="tablist" aria-label="Lesson sections" onKeyDown={handleTabListKeyDown}>
            {availableTabs.map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`lesson-tab-${tab}`}
                aria-controls="lesson-tabpanel"
                aria-selected={activeTab === tab}
                tabIndex={activeTab === tab ? 0 : -1}
                className={`lesson-tab${activeTab === tab ? " is-active" : ""}`}
                onClick={() => setActiveTab(tab)}
              >
                {TAB_LABELS[tab]}
              </button>
            ))}
          </div>
        )}
      </div>

      {!videoBlock && hasNotes && notesBlock && (
        <div className="lesson-tab-panel" role="region" aria-label="Lesson content">
          <LessonContentPanel block={notesBlock} />
        </div>
      )}

      {availableTabs.length > 0 && (
        <div
          className="lesson-tab-panel"
          role="tabpanel"
          id="lesson-tabpanel"
          aria-labelledby={`lesson-tab-${activeTab}`}
        >
          {activeTab === "video" && videoBlock && (
            <>
              <LessonVideoPanel block={videoBlock} />
              {hasNotes && notesBlock && (
                <div className="lesson-content-below-video">
                  <LessonContentPanel block={notesBlock} />
                </div>
              )}
            </>
          )}
          {activeTab === "files" && <SupportingFilesPanel blocks={slideBlocks} />}
        </div>
      )}
    </article>
  );
}
