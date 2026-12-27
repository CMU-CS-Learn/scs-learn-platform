"use client";

import { useEffect, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { useCircle, type CircleAsk } from "./CircleContext";
import TutorChat from "./TutorChat";

type Course = { id: string; code: string; term: string; courseNumber: string; title: string; lectureCount: number };

/** "Ask the tutor" button that opens the course's tutor chat in a right-hand panel. */
export default function TutorSidebar({ course }: { course: Course }) {
  const [open, setOpen] = useState(false);
  const { pending, take } = useCircle();
  // Open for each new circle question (adjusted during render, not in an effect).
  const [seen, setSeen] = useState<CircleAsk | null>(null);
  if (pending !== seen) {
    setSeen(pending);
    if (pending) setOpen(true);
  }
  // On wide screens the open panel pushes the page left instead of covering it,
  // so the tutor's marks on the slide stay visible beside the answer.
  useEffect(() => {
    document.documentElement.classList.toggle("tutor-open", open);
    return () => document.documentElement.classList.remove("tutor-open");
  }, [open]);
  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-6 right-6 z-40 inline-flex items-center gap-2 rounded-full bg-primary px-5 py-3 text-sm font-semibold text-white shadow-lg btn-fill-primary-dark"
        >
          <Sparkles size={16} /> Ask the AI tutor
        </button>
      )}
      {/* Kept mounted while closed so the conversation survives closing the panel. */}
      <aside
        aria-label="AI tutor"
        className={`fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-gray-200 bg-gray-50 text-gray-900 [color-scheme:light] shadow-2xl transition-transform duration-200 ${
          open ? "translate-x-0" : "pointer-events-none translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-gray-200 bg-white px-4 py-3">
          <div>
            <p className="text-sm font-semibold text-gray-900">AI Tutor</p>
            <p className="text-xs text-gray-500">Answers from {course.courseNumber}&apos;s course material</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close tutor"
            className="rounded-lg p-2 text-gray-500 btn-fill-gray-100"
          >
            <X size={18} />
          </button>
        </div>
        <div className="flex flex-1 flex-col overflow-y-auto p-4">
          <TutorChat
            courses={[course]}
            initialCourseId={course.id}
            embedded
            incoming={pending}
            onIncomingHandled={take}
          />
        </div>
      </aside>
    </>
  );
}
