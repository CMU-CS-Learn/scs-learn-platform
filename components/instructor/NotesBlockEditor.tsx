"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SimpleEditor } from "@/components/tiptap-templates/simple/simple-editor";
import { updateLessonBlockForEditor } from "@/lib/instructor/data/lesson-blocks";

const SAVE_DELAY_MS = 800;

/** Old imports put each file's name in a hidden heading; editing would make it visible, so drop it. */
function withoutSourceTitles(html: string): string {
  return html.replace(/<(h[1-6])[^>]*class="[^"]*course-notes-source-title[^"]*"[^>]*>[\s\S]*?<\/\1>/gi, "");
}

type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * A text block (imported course notes or a programming handout) in the Tiptap
 * editor. Saves itself a moment after typing stops, and on the way out.
 */
export default function NotesBlockEditor({
  courseCode,
  lessonId,
  blockId,
  initialHtml,
  onSaved,
}: {
  courseCode: string;
  lessonId: string;
  blockId: string;
  initialHtml: string;
  onSaved?: (html: string) => void;
}) {
  const content = useMemo(() => withoutSourceTitles(initialHtml), [initialHtml]);
  const [state, setState] = useState<SaveState>("idle");
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);

  const flush = useRef(async () => {});
  useEffect(() => {
    flush.current = async () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const html = pending.current;
      if (html === null) return;
      pending.current = null;
      setState("saving");
      try {
        await updateLessonBlockForEditor(courseCode, blockId, { bodyHtml: html });
        onSavedRef.current?.(html);
        setState(pending.current === null ? "saved" : "saving");
      } catch {
        pending.current ??= html;
        setState("error");
      }
    };
  }, [courseCode, blockId]);

  // Save whatever is left when the block or lesson closes.
  useEffect(() => () => void flush.current(), []);

  const onChange = (html: string) => {
    pending.current = html;
    setState("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush.current(), SAVE_DELAY_MS);
  };

  return (
    <div className="flex flex-col border border-gray-200">
      <div className="lesson-content-editor h-[65vh] min-h-[22rem]">
        <SimpleEditor lessonId={lessonId} content={content} onContentChange={onChange} />
      </div>
      <p className="px-3 py-1.5 text-xs text-gray-500 border-t border-gray-200 bg-gray-50" aria-live="polite">
        {state === "saving" && "Saving…"}
        {state === "saved" && "Saved"}
        {state === "error" && (
          <span className="text-red-600">
            Couldn&apos;t save.{" "}
            <button type="button" className="underline" onClick={() => void flush.current()}>
              Try again
            </button>
          </span>
        )}
        {state === "idle" && "Changes save automatically."}
      </p>
    </div>
  );
}
