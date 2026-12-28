"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { handleTabListKeyDown } from "@/lib/a11y/tabs";
import LessonTitle from "@/components/lesson/LessonTitle";
import CheckpointVideo from "@/components/lesson/CheckpointVideo";
import type { VideoCheckpoint } from "@/lib/lesson/checkpoints";
import PdfSlideViewer from "@/components/lesson/PdfSlideViewer";
import { useCircle } from "@/components/tutor/CircleContext";
import CircleOverlay from "@/components/tutor/CircleOverlay";
import { CircleButtons, useCircleSession } from "@/components/tutor/CircleControls";
import { useMarkup } from "@/components/tutor/MarkupContext";
import MarksOverlay, { ClearMarksButton } from "@/components/tutor/MarksOverlay";
import { MARKUP } from "@/lib/tutor/config";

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

function slideBlockHasContent(block: TopicLessonBlock): boolean {
  if (block.kind !== "slide_file") return false;
  if (block.renderMode === "pdf_embed" && block.pdfUrl) return true;
  if (block.renderMode === "slide_card_images" && block.bodyHtml) return true;
  return block.renderMode === "slide_rendered_images" && (block.renderedImageUrls?.length ?? 0) > 0;
}

function SlideFileContent({ block }: { block: TopicLessonBlock }) {
  const hasPdf = block.renderMode === "pdf_embed" && block.pdfUrl;
  const hasCards = block.renderMode === "slide_card_images" && block.bodyHtml;
  const hasImages =
    block.renderMode === "slide_rendered_images" && (block.renderedImageUrls?.length ?? 0) > 0;

  if (hasPdf) {
    return <PdfSlideViewer url={block.pdfUrl!} title={block.title ?? "Slides"} blockId={block.id} />;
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

function LessonVideoPanel({ block }: { block: TopicLessonBlock }) {
  if (!block.videoUrl) return null;
  // Checkpoints, or a clip with an end: the player watches playback (the embed's own `end` is unreliable).
  const clip = youtubeClip(block.videoUrl);
  if (clip && (block.checkpoints?.length || clip.endSec !== null)) {
    return <CheckpointVideo {...clip} title={block.title} checkpoints={block.checkpoints ?? []} />;
  }
  const embedUrl = youtubeEmbedUrl(block.videoUrl);

  return (
    <div className="lesson-video-wrap">
      {embedUrl ? (
        <iframe
          src={embedUrl}
          className="lesson-video-embed"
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
  const circleOn = useCircle().enabled;
  const session = useCircleSession();
  const { drawing, circle, setCircle, stopDrawing } = session;
  // The words are read from, and the loop drawn over, this element.
  const [notesEl, setNotesEl] = useState<HTMLDivElement | null>(null);
  // Tells the tutor these notes are open. `register` does nothing without it.
  const { enabled: markupOn, register, marks, clear } = useMarkup();
  const blockMarks = useMemo(() => marks.filter((m) => m.blockId === block.id), [marks, block.id]);
  useEffect(() => {
    if (!notesEl) return;
    return register({
      blockId: block.id,
      el: notesEl,
      read: () => ({
        lessonBlockId: block.id,
        page: null,
        pageText: notesEl.innerText.slice(0, MARKUP.maxPageTextChars),
      }),
    });
  }, [register, block.id, notesEl]);
  // Memoised so drawing doesn't make React rewrite the notes' HTML.
  const notes = useMemo(
    () =>
      block.bodyHtml ? (
        <div
          ref={setNotesEl}
          className="course-notes-content lesson-content-editor"
          dangerouslySetInnerHTML={{ __html: block.bodyHtml }}
        />
      ) : null,
    [block.bodyHtml],
  );

  if (!notes) {
    return <p className="text-sm text-gray-500">No lesson content in this lesson.</p>;
  }
  if (!circleOn && !markupOn) return notes;

  return (
    <div data-block-id={block.id}>
      {(circleOn || blockMarks.length > 0) && (
        <div className="pdf-viewer-toolbar circle-notes-toolbar">
          {blockMarks.length > 0 && <ClearMarksButton onClick={clear} />}
          {circleOn && <CircleButtons {...session} />}
        </div>
      )}
      <div className={`circle-notes${drawing ? " is-drawing" : ""}`}>
        {notes}
        {notesEl && (
          <div className="pdf-viewer-overlay">
            <MarksOverlay pageEl={notesEl} textEl={notesEl} page={null} marks={blockMarks} />
            {circleOn && (
              <CircleOverlay
                mode="notes"
                pageEl={notesEl}
                textEl={notesEl}
                blockId={block.id}
                page={null}
                drawing={drawing}
                circle={circle}
                onCircle={setCircle}
                onDone={stopDrawing}
              />
            )}
          </div>
        )}
      </div>
    </div>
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
          <LessonContentPanel key={notesBlock.id} block={notesBlock} />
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
                  <LessonContentPanel key={notesBlock.id} block={notesBlock} />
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
