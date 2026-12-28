"use client";

import { useState, type ReactNode } from "react";
import { BookOpen, Upload } from "lucide-react";
import AssignmentTabs, { type AssignmentTab } from "@/components/lesson/AssignmentTabs";
import ProgrammingSubmissionCard from "@/components/student/ProgrammingSubmissionCard";
import type { StudentLesson } from "@/lib/student/types";

type Tab = "instructions" | "submit";
const TABS: AssignmentTab<Tab>[] = [
  { id: "instructions", label: "Instructions", icon: BookOpen },
  { id: "submit", label: "Submit", icon: Upload },
];

/**
 * A programming assignment lesson: the handout under Instructions, the
 * starter download and submission box under Submit.
 */
export default function ProgrammingLessonView({ lesson, footer }: { lesson: StudentLesson; footer: ReactNode }) {
  const handouts = lesson.blocks.filter((block) => block.bodyHtml);
  const tabs: Tab[] = handouts.length > 0 ? ["instructions", "submit"] : ["submit"];
  const [selected, setSelected] = useState<Tab>(tabs[0]!);
  const active = tabs.includes(selected) ? selected : tabs[0]!;

  return (
    <div className="h-full min-h-0 min-w-0 overflow-hidden bg-white flex flex-col">
      <div className="assignment-header shrink-0">
        <h1 className="topic-lesson-title">{lesson.title}</h1>
        <AssignmentTabs
          idPrefix="programming"
          label="Assignment sections"
          tabs={TABS.filter((tab) => tabs.includes(tab.id))}
          active={active}
          onSelect={setSelected}
        />
      </div>

      <div
        className="flex-1 min-h-0 overflow-y-auto"
        role="tabpanel"
        id="programming-tabpanel"
        aria-labelledby={`programming-tab-${active}`}
      >
        {active === "instructions" ? (
          <div className="lesson-tab-panel">
            {handouts.map((block) => (
              <div
                key={block.id}
                className="course-notes-content lesson-content-editor"
                dangerouslySetInnerHTML={{ __html: block.bodyHtml! }}
              />
            ))}
          </div>
        ) : (
          <div className="px-8 py-6">
            {lesson.programming ? (
              <ProgrammingSubmissionCard assignment={lesson.programming} />
            ) : (
              <p className="text-sm text-gray-500">Submissions for this assignment aren&apos;t set up yet.</p>
            )}
          </div>
        )}
        {footer}
      </div>
    </div>
  );
}
