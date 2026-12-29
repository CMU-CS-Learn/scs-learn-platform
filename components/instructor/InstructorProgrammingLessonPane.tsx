"use client";

import { useCallback, useEffect, useState } from "react";
import { BookOpen, ClipboardCheck, FileText, Loader2, Upload } from "lucide-react";
import AssignmentTabs, { type AssignmentTab } from "@/components/lesson/AssignmentTabs";
import LessonTitle from "@/components/lesson/LessonTitle";
import ProgrammingSubmissionCard from "@/components/student/ProgrammingSubmissionCard";
import NotesBlockEditor from "@/components/instructor/NotesBlockEditor";
import ProgrammingGradingEditor from "@/components/instructor/ProgrammingGradingEditor";
import GradingEngineSwitch from "@/components/instructor/GradingEngineSwitch";
import { addLessonBlockForEditor } from "@/lib/instructor/data/lesson-blocks";
import {
  createProgrammingAssignmentForEditor,
  getProgrammingAssignmentForEditor,
  getStarterFilesLinkForEditor,
  testRunForEditor,
  type InstructorProgrammingView,
} from "@/lib/instructor/data/programming";
import type { LessonBlockView } from "@/lib/instructor/mock-data";

type Tab = "instructions" | "submit" | "grading";
const TABS: AssignmentTab<Tab>[] = [
  { id: "instructions", label: "Instructions", icon: BookOpen },
  { id: "submit", label: "Submit", icon: Upload },
  { id: "grading", label: "Grading", icon: ClipboardCheck },
];

/**
 * Editor pane for a programming assignment: the handout (editable), the
 * submission box exactly as students see it, and (instructors only) the stored
 * files and how grading runs, all editable.
 */
export default function InstructorProgrammingLessonPane({
  courseCode,
  lessonId,
  lessonTitle,
  onTitleChange,
  blocks,
  onBlocksChange,
}: {
  courseCode: string;
  lessonId: string;
  lessonTitle: string;
  onTitleChange?: (title: string) => void;
  blocks: LessonBlockView[];
  onBlocksChange: (update: (blocks: LessonBlockView[]) => LessonBlockView[]) => void;
}) {
  const [active, setActive] = useState<Tab>("instructions");
  const [assignment, setAssignment] = useState<InstructorProgrammingView | null | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      getProgrammingAssignmentForEditor(courseCode, lessonId)
        .catch(() => null)
        .then(setAssignment),
    [courseCode, lessonId]
  );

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

  const create = () => {
    setCreating(true);
    setError(null);
    createProgrammingAssignmentForEditor(courseCode, lessonId)
      .then(load)
      .then(() => setActive("grading"))
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't set up the assignment."))
      .finally(() => setCreating(false));
  };

  return (
    <div className="h-full min-h-0 flex flex-col">
      <div className="assignment-header shrink-0">
        <LessonTitle title={lessonTitle} onChange={onTitleChange} />
        <AssignmentTabs idPrefix="programming-editor" label="Assignment sections" tabs={TABS} active={active} onSelect={setActive} />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto" role="tabpanel" id="programming-editor-tabpanel" aria-labelledby={`programming-editor-tab-${active}`}>
        {active === "instructions" && <InstructionsEditor courseCode={courseCode} lessonId={lessonId} blocks={blocks} onBlocksChange={onBlocksChange} />}

        {active !== "instructions" && assignment === undefined && (
          <p className="px-8 py-6 text-sm text-gray-500 flex items-center gap-2">
            <Loader2 size={14} className="animate-spin" /> Loading the assignment…
          </p>
        )}
        {active !== "instructions" && assignment === null && (
          <div className="px-8 py-6 flex flex-col gap-3 text-sm max-w-2xl">
            <p className="text-gray-600">
              No code is linked to this assignment yet. Import the course&apos;s repository or an archive with the starter
              code and grader, or set it up by hand: upload the files and write the grading commands yourself.
            </p>
            <button type="button" onClick={create} disabled={creating} className="self-start bg-primary text-white px-3 py-1.5 disabled:opacity-50">
              {creating ? "Setting up…" : "Set up autograding by hand"}
            </button>
            {error && <p className="text-red-600">{error}</p>}
          </div>
        )}

        {active === "submit" && assignment && (
          <div className="px-8 py-6 flex flex-col gap-2">
            <GradingEngineSwitch courseCode={courseCode} />
            <p className="text-xs text-gray-500">Student preview</p>
            <ProgrammingSubmissionCard
              assignment={assignment.student}
              getStarterLink={() => getStarterFilesLinkForEditor(courseCode, lessonId)}
              testRun={(formData) => testRunForEditor(courseCode, lessonId, formData)}
            />
          </div>
        )}

        {active === "grading" && assignment && (
          <ProgrammingGradingEditor assignment={assignment} courseCode={courseCode} lessonId={lessonId} onChanged={() => void load()} />
        )}
      </div>
    </div>
  );
}

function InstructionsEditor({
  courseCode,
  lessonId,
  blocks,
  onBlocksChange,
}: {
  courseCode: string;
  lessonId: string;
  blocks: LessonBlockView[];
  onBlocksChange: (update: (blocks: LessonBlockView[]) => LessonBlockView[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handouts = blocks.filter((b) => b.kind === "course_notes" || (b.kind === "slide_file" && b.bodyHtml));

  const add = () => {
    setAdding(true);
    setError(null);
    addLessonBlockForEditor(courseCode, lessonId, { kind: "course_notes" })
      .then((b) =>
        onBlocksChange((prev) => [
          ...prev,
          { id: b.id, kind: b.kind, title: b.title, renderMode: null, bodyHtml: b.bodyHtml, renderedImageUrls: null, pdfUrl: null, videoUrl: null, checkpoints: null, questionGroupId: null, questions: null },
        ])
      )
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't add instructions."))
      .finally(() => setAdding(false));
  };

  return (
    <div className="lesson-tab-panel flex flex-col gap-6">
      {handouts.map((block) =>
        block.kind === "course_notes" ? (
          <NotesBlockEditor
            key={block.id}
            courseCode={courseCode}
            lessonId={lessonId}
            blockId={block.id}
            initialHtml={block.bodyHtml ?? ""}
            onSaved={(html) => onBlocksChange((prev) => prev.map((b) => (b.id === block.id ? { ...b, bodyHtml: html } : b)))}
          />
        ) : (
          <div key={block.id} className="course-notes-content lesson-content-editor" dangerouslySetInnerHTML={{ __html: block.bodyHtml! }} />
        )
      )}
      {!blocks.some((b) => b.kind === "course_notes") && (
        <div className="flex flex-col gap-2 text-sm">
          {handouts.length === 0 && <p className="text-gray-500">No instructions yet.</p>}
          <button type="button" onClick={add} disabled={adding} className="self-start inline-flex items-center gap-1.5 border border-gray-300 px-3 py-1.5 hover:bg-gray-50 disabled:opacity-50">
            <FileText size={14} /> {adding ? "Adding…" : "Write instructions"}
          </button>
          {error && <p className="text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
