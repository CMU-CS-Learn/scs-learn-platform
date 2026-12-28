"use client";

import { useEffect, useState } from "react";
import { BookOpen, ClipboardCheck, Loader2, Upload } from "lucide-react";
import AssignmentTabs, { type AssignmentTab } from "@/components/lesson/AssignmentTabs";
import LessonTitle from "@/components/lesson/LessonTitle";
import ProgrammingSubmissionCard from "@/components/student/ProgrammingSubmissionCard";
import {
  getProgrammingAssignmentForEditor,
  getStarterFilesLinkForEditor,
  type InstructorProgrammingView,
} from "@/lib/instructor/data/programming";
import type { LessonBlockView } from "@/lib/instructor/mock-data";

type Tab = "instructions" | "submit" | "grading";
const TABS: AssignmentTab<Tab>[] = [
  { id: "instructions", label: "Instructions", icon: BookOpen },
  { id: "submit", label: "Submit", icon: Upload },
  { id: "grading", label: "Grading", icon: ClipboardCheck },
];

const GRADER_LABELS: Record<string, string> = {
  autolab: "Autolab grader",
  gradescope: "Gradescope autograder",
  github_classroom: "GitHub Classroom tests",
  tests: "Test files only (no grader)",
  none: "No grader or tests",
};

/**
 * Editor pane for a programming assignment: the handout, the submission box
 * exactly as students see it, and (instructors only) what the import stored
 * for grading.
 */
export default function InstructorProgrammingLessonPane({
  courseCode,
  lessonId,
  lessonTitle,
  onTitleChange,
  blocks,
}: {
  courseCode: string;
  lessonId: string;
  lessonTitle: string;
  onTitleChange?: (title: string) => void;
  blocks: LessonBlockView[];
}) {
  const handouts = blocks.filter((block) => block.bodyHtml);
  const tabs: Tab[] = handouts.length > 0 ? ["instructions", "submit", "grading"] : ["submit", "grading"];
  const [selected, setSelected] = useState<Tab>(tabs[0]!);
  const active = tabs.includes(selected) ? selected : tabs[0]!;
  const [assignment, setAssignment] = useState<InstructorProgrammingView | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    getProgrammingAssignmentForEditor(courseCode, lessonId)
      .catch(() => null)
      .then((view) => {
        if (!cancelled) setAssignment(view);
      });
    return () => {
      cancelled = true;
    };
  }, [courseCode, lessonId]);

  return (
    <div className="h-full min-h-0 flex flex-col">
      <div className="assignment-header shrink-0">
        <LessonTitle title={lessonTitle} onChange={onTitleChange} />
        <AssignmentTabs
          idPrefix="programming-editor"
          label="Assignment sections"
          tabs={TABS.filter((tab) => tabs.includes(tab.id))}
          active={active}
          onSelect={setSelected}
        />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto" role="tabpanel" id="programming-editor-tabpanel" aria-labelledby={`programming-editor-tab-${active}`}>
        {active === "instructions" && (
          <div className="lesson-tab-panel">
            {handouts.map((block) => (
              <div key={block.id} className="course-notes-content lesson-content-editor" dangerouslySetInnerHTML={{ __html: block.bodyHtml! }} />
            ))}
          </div>
        )}

        {active !== "instructions" && assignment === undefined && (
          <p className="px-8 py-6 text-sm text-gray-500 flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" /> Loading the assignment…
          </p>
        )}
        {active !== "instructions" && assignment === null && (
          <p className="px-8 py-6 text-sm text-gray-500">
            No code is linked to this assignment yet. Import the course&apos;s repository, or a folder or archive with the
            starter code and grader, and it will attach here.
          </p>
        )}

        {active === "submit" && assignment && (
          <div className="px-8 py-6 flex flex-col gap-2">
            <p className="text-xs text-gray-500">Student preview</p>
            <ProgrammingSubmissionCard
              assignment={assignment.student}
              getStarterLink={() => getStarterFilesLinkForEditor(courseCode, lessonId)}
            />
          </div>
        )}

        {active === "grading" && assignment && <GradingDetails assignment={assignment} />}
      </div>
    </div>
  );
}

function GradingDetails({ assignment }: { assignment: InstructorProgrammingView }) {
  const { grader } = assignment;
  return (
    <div className="px-8 py-6 flex flex-col gap-5 text-sm">
      <p className="text-xs text-gray-500">
        Only instructors see this. It is what the import stored for an autograder to run; nothing runs yet.
      </p>

      <div className={`border px-4 py-3 ${assignment.status === "ready" ? "border-green-200 bg-green-50" : "border-amber-200 bg-amber-50"}`}>
        <p className="font-bold">{assignment.status === "ready" ? "Ready to autograde" : "Needs review before autograding"}</p>
        {assignment.reviewNotes.length > 0 && (
          <ul className="list-disc pl-5 mt-1.5 flex flex-col gap-1 text-gray-700">
            {assignment.reviewNotes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </div>

      {grader && (
        <>
          <Detail label="Grader">
            {GRADER_LABELS[grader.format] ?? grader.format} · {grader.fileCount} files stored privately
            {assignment.sourceUrl && (
              <>
                {" · "}
                <a href={assignment.sourceUrl} target="_blank" rel="noreferrer" className="underline">
                  source
                </a>
              </>
            )}
          </Detail>
          {(grader.graderFiles.length > 0 || grader.testFiles.length > 0) && (
            <Detail label="Grader and test files">
              <FileList paths={[...grader.graderFiles, ...grader.testFiles]} />
            </Detail>
          )}
          <Detail label="Runs in">
            <code className="text-[13px]">{grader.runSpec.image || "(no image chosen)"}</code>
            {" · "}
            {grader.runSpec.timeoutSeconds}s limit · {grader.runSpec.needsNetwork ? "needs network" : "no network"}
          </Detail>
          {grader.runSpec.setup.length > 0 && (
            <Detail label="Setup">
              <Commands lines={grader.runSpec.setup} />
            </Detail>
          )}
          <Detail label="Grading commands">
            {grader.runSpec.commands.length > 0 ? (
              <Commands lines={grader.runSpec.commands.map((c) => (c.points != null ? `${c.run}    # ${c.points} pts` : c.run))} />
            ) : (
              <span className="text-gray-500">None yet. Someone needs to write the tests that grade this.</span>
            )}
          </Detail>
        </>
      )}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-gray-500 mb-1">{label}</p>
      <div>{children}</div>
    </div>
  );
}

function Commands({ lines }: { lines: string[] }) {
  return <pre className="text-[13px] bg-gray-50 border border-gray-200 px-3 py-2 overflow-x-auto whitespace-pre-wrap">{lines.join("\n")}</pre>;
}

function FileList({ paths }: { paths: string[] }) {
  const shown = paths.slice(0, 12);
  return (
    <ul className="flex flex-col gap-0.5">
      {shown.map((path) => (
        <li key={path}>
          <code className="text-[13px]">{path}</code>
        </li>
      ))}
      {paths.length > shown.length && <li className="text-gray-500">and {paths.length - shown.length} more</li>}
    </ul>
  );
}
