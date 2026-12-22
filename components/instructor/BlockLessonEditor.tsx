"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, Eye, FileText, Pencil, Plus, Trash2, Video } from "lucide-react";
import LessonTitle from "@/components/lesson/LessonTitle";
import TopicLessonViewer, { LessonVideoPanel, SlideFileContent, type TopicLessonBlock } from "@/components/lesson/TopicLessonViewer";
import CheckpointEditor from "@/components/instructor/CheckpointEditor";
import NotesBlockEditor from "@/components/instructor/NotesBlockEditor";
import { addLessonBlockForEditor, deleteLessonBlockForEditor, updateLessonBlockForEditor } from "@/lib/instructor/data/lesson-blocks";
import type { LessonBlockView } from "@/lib/instructor/mock-data";

const inputClass = "border border-gray-300 px-2 py-1 text-sm bg-white outline-none focus:border-primary/60";

/** A clip's start (seconds) from its URL, so a first new checkpoint starts there. */
function clipStart(url: string | null): number {
  const value = new URLSearchParams(url?.split("?")[1] ?? "").get("start");
  return value && /^\d+$/.test(value) ? Number(value) : 0;
}

/**
 * The editor for a lesson made of blocks (what the import creates): text in
 * Tiptap, the video's link and checkpoints, and the slide files. Students see
 * the same blocks through TopicLessonViewer, which "Preview" shows.
 */
export default function BlockLessonEditor({
  courseCode,
  lessonId,
  blocks,
  lessonTitle,
  onTitleChange,
  onBlocksChange,
}: {
  courseCode: string;
  lessonId: string;
  blocks: LessonBlockView[];
  lessonTitle: string;
  onTitleChange?: (title: string) => void;
  onBlocksChange: (update: (blocks: LessonBlockView[]) => LessonBlockView[]) => void;
}) {
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newVideoUrl, setNewVideoUrl] = useState<string | null>(null);
  const editable = blocks.filter((b) => b.kind !== "question_group");
  const hasNotes = blocks.some((b) => b.kind === "course_notes");
  const hasVideo = blocks.some((b) => b.kind === "video");

  const patchBlock = (id: string, patch: Partial<LessonBlockView>) => onBlocksChange((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const run = (work: Promise<unknown>) => {
    setError(null);
    work.catch((e) => setError(e instanceof Error ? e.message : "Something went wrong."));
  };

  const remove = (block: LessonBlockView) => {
    const what = block.kind === "course_notes" ? "this text" : block.kind === "video" ? "this video and its checkpoints" : `"${block.title ?? "this file"}"`;
    if (!window.confirm(`Remove ${what} from the lesson?`)) return;
    run(deleteLessonBlockForEditor(courseCode, block.id).then(() => onBlocksChange((prev) => prev.filter((b) => b.id !== block.id))));
  };

  const addBlock = (spec: Parameters<typeof addLessonBlockForEditor>[2]) =>
    run(
      addLessonBlockForEditor(courseCode, lessonId, spec).then((b) =>
        onBlocksChange((prev) => [
          ...prev,
          { id: b.id, kind: b.kind, title: b.title, renderMode: null, bodyHtml: b.bodyHtml, renderedImageUrls: null, pdfUrl: null, videoUrl: b.videoUrl, checkpoints: null, questionGroupId: null, questions: null },
        ])
      )
    );

  return (
    <div className="topic-lesson min-h-full flex flex-col w-full">
      <div className="topic-lesson-header flex items-start justify-between gap-4">
        <div className="flex-1 min-w-0">
          <LessonTitle title={lessonTitle} onChange={onTitleChange} />
        </div>
        <button
          type="button"
          onClick={() => setPreview((p) => !p)}
          className="mt-2 shrink-0 inline-flex items-center gap-1.5 text-sm border border-gray-300 px-3 py-1.5 hover:bg-gray-50"
        >
          {preview ? <Pencil size={14} /> : <Eye size={14} />} {preview ? "Edit" : "Preview as student"}
        </button>
      </div>

      {preview ? (
        <TopicLessonViewer blocks={blocks as TopicLessonBlock[]} lessonTitle={lessonTitle} />
      ) : (
        <div className="px-8 py-6 flex flex-col gap-6">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {editable.length === 0 && <p className="text-sm text-gray-500">This lesson has no content yet. Add text or a video below.</p>}

          {editable.map((block) => (
            <section key={block.id} className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  {block.kind === "course_notes" ? "Text" : block.kind === "video" ? "Video" : "File"}
                </p>
                <button type="button" onClick={() => remove(block)} className="inline-flex items-center gap-1 text-xs text-gray-500 hover:text-red-600">
                  <Trash2 size={13} /> Remove
                </button>
              </div>

              {block.kind === "course_notes" && (
                <NotesBlockEditor
                  courseCode={courseCode}
                  lessonId={lessonId}
                  blockId={block.id}
                  initialHtml={block.bodyHtml ?? ""}
                  onSaved={(html) => patchBlock(block.id, { bodyHtml: html })}
                />
              )}

              {block.kind === "video" && (
                <VideoBlockEditor
                  block={block}
                  onTitle={(title) => run(updateLessonBlockForEditor(courseCode, block.id, { title }).then(() => patchBlock(block.id, { title })))}
                  onUrl={(videoUrl) => run(updateLessonBlockForEditor(courseCode, block.id, { videoUrl }).then(() => patchBlock(block.id, { videoUrl })))}
                  onCheckpoints={async (checkpoints) => {
                    await updateLessonBlockForEditor(courseCode, block.id, { checkpoints });
                    patchBlock(block.id, { checkpoints: checkpoints.length ? checkpoints : null });
                  }}
                />
              )}

              {block.kind === "slide_file" && (
                <SlideBlockEditor
                  block={block}
                  onTitle={(title) => run(updateLessonBlockForEditor(courseCode, block.id, { title }).then(() => patchBlock(block.id, { title })))}
                />
              )}
            </section>
          ))}

          <div className="flex flex-wrap items-center gap-2 border-t border-gray-200 pt-4">
            {!hasNotes && (
              <button type="button" onClick={() => addBlock({ kind: "course_notes" })} className="inline-flex items-center gap-1.5 text-sm border border-gray-300 px-3 py-1.5 hover:bg-gray-50">
                <FileText size={14} /> Add text
              </button>
            )}
            {!hasVideo &&
              (newVideoUrl === null ? (
                <button type="button" onClick={() => setNewVideoUrl("")} className="inline-flex items-center gap-1.5 text-sm border border-gray-300 px-3 py-1.5 hover:bg-gray-50">
                  <Video size={14} /> Add video
                </button>
              ) : (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    addBlock({ kind: "video", videoUrl: newVideoUrl });
                    setNewVideoUrl(null);
                  }}
                >
                  <input autoFocus placeholder="https://www.youtube.com/watch?v=…" value={newVideoUrl} onChange={(e) => setNewVideoUrl(e.target.value)} className={`${inputClass} w-80`} aria-label="Video link" />
                  <button type="submit" className="inline-flex items-center gap-1 text-sm bg-primary text-white px-3 py-1.5" disabled={!newVideoUrl.trim()}>
                    <Plus size={14} /> Add
                  </button>
                  <button type="button" className="text-sm text-gray-500 underline" onClick={() => setNewVideoUrl(null)}>
                    Cancel
                  </button>
                </form>
              ))}
            <p className="text-xs text-gray-500">Slides and other files go in Attachments, in the lesson settings on the right.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function VideoBlockEditor({
  block,
  onTitle,
  onUrl,
  onCheckpoints,
}: {
  block: LessonBlockView;
  onTitle: (title: string) => void;
  onUrl: (url: string) => void;
  onCheckpoints: Parameters<typeof CheckpointEditor>[0]["onSave"];
}) {
  const [title, setTitle] = useState(block.title ?? "");
  const [url, setUrl] = useState(block.videoUrl ?? "");
  return (
    <div className="flex flex-col gap-3 border border-gray-200 p-4">
      <div className="grid grid-cols-[6rem_1fr] items-center gap-2">
        <label className="text-sm text-gray-600" htmlFor={`video-title-${block.id}`}>
          Title
        </label>
        <input id={`video-title-${block.id}`} value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title !== (block.title ?? "") && onTitle(title)} className={inputClass} />
        <label className="text-sm text-gray-600" htmlFor={`video-url-${block.id}`}>
          Link
        </label>
        <input
          id={`video-url-${block.id}`}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={() => url.trim() && url !== block.videoUrl && onUrl(url)}
          className={`${inputClass} font-mono text-[13px]`}
        />
      </div>
      <p className="text-xs text-gray-500">
        To play only part of a video, add <code>&amp;start=SECONDS&amp;end=SECONDS</code> to a YouTube link.
      </p>
      <div className="max-w-3xl">
        <LessonVideoPanel block={block as TopicLessonBlock} />
      </div>
      <CheckpointEditor checkpoints={block.checkpoints ?? []} defaultStartSec={clipStart(block.videoUrl)} onSave={onCheckpoints} />
    </div>
  );
}

function SlideBlockEditor({ block, onTitle }: { block: LessonBlockView; onTitle: (title: string) => void }) {
  const [title, setTitle] = useState(block.title ?? "");
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-gray-200">
      <div className="flex items-center gap-2 px-3 py-2">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={open ? "Hide file" : "Show file"} className="text-gray-500">
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        <input aria-label="File title" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title !== (block.title ?? "") && onTitle(title)} className={`${inputClass} flex-1`} />
      </div>
      {open && (
        <div className="border-t border-gray-200">
          <SlideFileContent block={block as TopicLessonBlock} />
        </div>
      )}
    </div>
  );
}
