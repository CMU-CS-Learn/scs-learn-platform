"use client";

import { useState, type DragEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ChevronRight,
  ChevronDown,
  Plus,
  Trash2,
  FolderInput,
  UploadCloud,
  RefreshCw,
  Pencil,
  FileText,
  CircleHelp,
  ExternalLink,
  FileCode2,
} from "lucide-react";
import { type Unit, type LessonItem } from "@/lib/instructor/mock-data";
import CourseImportModal from "@/components/instructor/CourseImportModal";
import { programmingSummary, unitCheckSummary } from "@/components/instructor/import-summary";
import { syncCogniterraAssignments } from "@/lib/instructor/data/cogniterra";

// Same icons as the student sidebar, so both views read alike.
function LessonIcon({ type }: { type: LessonItem["type"] }) {
  if (type === "quiz") {
    return <CircleHelp size={14} className="text-gray-500 shrink-0" role="img" aria-label="Quiz" />;
  }
  if (type === "external") {
    return <ExternalLink size={14} className="text-gray-500 shrink-0" role="img" aria-label="External activity" />;
  }
  if (type === "programming") {
    return <FileCode2 size={14} className="text-gray-500 shrink-0" role="img" aria-label="Programming assignment" />;
  }
  return <FileText size={14} className="text-gray-500 shrink-0" role="img" aria-label="Lesson" />;
}

function AddUnitModal({
  onCreate,
  onClose,
}: {
  onCreate: (title: string) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");

  const submit = () => {
    onCreate(title.trim() || "Untitled unit");
  };

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-unit-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-white text-black rounded-md shadow-xl w-full max-w-sm p-6"
      >
        <h2 id="add-unit-title" className="text-lg font-bold mb-3">Name this unit</h2>
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            if (e.key === "Escape") onClose();
          }}
          placeholder="Untitled unit"
          aria-label="Unit name"
          className="w-full text-sm border border-gray-300 rounded-lg px-3 py-2 mb-4 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="text-sm font-bold text-gray-500 px-4 py-2 btn-fill-gray-50 rounded"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            className="text-sm font-semibold rounded-lg border border-gray-300 px-4 py-2 btn-fill-gray-50"
          >
            Create unit
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ContentSidebar({
  courseCode,
  courseTitle,
  units,
  selectedLessonId,
  onSelectLesson,
  onAddLesson,
  onDeleteLesson,
  onDeleteUnit,
  onRenameUnit,
  onChangeUnitNumber,
  onReorderLessons,
  onMoveLessonToUnit,
  onAddUnit,
  onReorderUnits,
  onPublishAll,
}: {
  courseCode: string;
  courseTitle: string;
  units: Unit[];
  selectedLessonId: string;
  onSelectLesson: (lessonId: string) => void;
  onAddLesson: (unitId: string) => void;
  onDeleteLesson: (unitId: string, lessonId: string) => void;
  onDeleteUnit: (unitId: string) => void;
  onRenameUnit: (unitId: string, title: string) => void;
  onChangeUnitNumber: (unitId: string, newNumber: number) => void;
  onReorderLessons: (unitId: string, draggedLessonId: string, targetLessonId: string) => void;
  onMoveLessonToUnit: (
    fromUnitId: string,
    toUnitId: string,
    lessonId: string,
    targetLessonId: string | null
  ) => void;
  onAddUnit: (title: string) => Promise<string>;
  onReorderUnits: (draggedUnitId: string, targetUnitId: string) => void;
  onPublishAll: () => void;
}) {
  const lessonCount = units.reduce((sum, u) => sum + u.lessons.length, 0);
  const unpublishedCount = units.reduce(
    (sum, u) => sum + u.lessons.filter((l) => !l.isPublished).length,
    0
  );

  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const unit = units.find((u) => u.lessons.some((l) => l.id === selectedLessonId));
    return unit ? { [unit.id]: true } : {};
  });
  const [draggingLessonId, setDraggingLessonId] = useState<string | null>(null);
  const [draggingLessonUnitId, setDraggingLessonUnitId] = useState<string | null>(null);
  const [dragOverLessonId, setDragOverLessonId] = useState<string | null>(null);
  const [draggingUnitId, setDraggingUnitId] = useState<string | null>(null);
  const [dragOverUnitId, setDragOverUnitId] = useState<string | null>(null);
  const [isAddUnitOpen, setIsAddUnitOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [isSyncingCogniterra, setIsSyncingCogniterra] = useState(false);
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [editingUnitNumberId, setEditingUnitNumberId] = useState<string | null>(null);
  const [editingNumberValue, setEditingNumberValue] = useState("");

  const toggleUnit = (unitId: string) => {
    setExpanded((prev) => ({ ...prev, [unitId]: !prev[unitId] }));
  };

  const startEditingUnit = (unit: Unit) => {
    setEditingUnitId(unit.id);
    setEditingTitle(unit.title);
  };

  const commitEditingUnit = () => {
    if (editingUnitId) {
      const trimmed = editingTitle.trim();
      if (trimmed) onRenameUnit(editingUnitId, trimmed);
    }
    setEditingUnitId(null);
    setEditingTitle("");
  };

  const cancelEditingUnit = () => {
    setEditingUnitId(null);
    setEditingTitle("");
  };

  const startEditingUnitNumber = (unit: Unit) => {
    setEditingUnitNumberId(unit.id);
    setEditingNumberValue(unit.code.match(/(\d+)/)?.[1] ?? "");
  };

  const commitEditingUnitNumber = () => {
    if (editingUnitNumberId) {
      const parsed = Number.parseInt(editingNumberValue, 10);
      if (Number.isFinite(parsed) && parsed > 0) onChangeUnitNumber(editingUnitNumberId, parsed);
    }
    setEditingUnitNumberId(null);
    setEditingNumberValue("");
  };

  const cancelEditingUnitNumber = () => {
    setEditingUnitNumberId(null);
    setEditingNumberValue("");
  };

  const handleDragStart = (e: DragEvent, unitId: string, lessonId: string) => {
    setDraggingLessonId(lessonId);
    setDraggingLessonUnitId(unitId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: DragEvent, lessonId: string) => {
    e.preventDefault();
    if (lessonId !== dragOverLessonId) setDragOverLessonId(lessonId);
  };

  const handleDrop = (e: DragEvent, unitId: string, lessonId: string) => {
    e.preventDefault();
    if (draggingLessonId && draggingLessonUnitId && draggingLessonUnitId !== unitId) {
      onMoveLessonToUnit(draggingLessonUnitId, unitId, draggingLessonId, lessonId);
    } else if (draggingLessonId) {
      onReorderLessons(unitId, draggingLessonId, lessonId);
    }
    setDraggingLessonId(null);
    setDraggingLessonUnitId(null);
    setDragOverLessonId(null);
  };

  const handleUnitDragStart = (e: DragEvent, unitId: string) => {
    setDraggingUnitId(unitId);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleUnitDragOver = (e: DragEvent, unitId: string) => {
    e.preventDefault();
    if (unitId !== dragOverUnitId) setDragOverUnitId(unitId);
  };

  const handleUnitDrop = (e: DragEvent, unitId: string) => {
    e.preventDefault();
    if (draggingLessonId && draggingLessonUnitId && draggingLessonUnitId !== unitId) {
      onMoveLessonToUnit(draggingLessonUnitId, unitId, draggingLessonId, null);
      setExpanded((prev) => ({ ...prev, [unitId]: true }));
    } else if (draggingUnitId) {
      onReorderUnits(draggingUnitId, unitId);
    }
    setDraggingLessonId(null);
    setDraggingLessonUnitId(null);
    setDraggingUnitId(null);
    setDragOverUnitId(null);
  };

  const handleUnitDragEnd = () => {
    setDraggingUnitId(null);
    setDragOverUnitId(null);
  };

  const handleAddUnit = async (title: string) => {
    setIsAddUnitOpen(false);
    const newId = await onAddUnit(title);
    setExpanded((prev) => ({ ...prev, [newId]: true }));
  };

  const handleSyncCogniterra = async () => {
    setIsSyncingCogniterra(true);
    try {
      const { placed, warning } = await syncCogniterraAssignments(courseCode);
      if (warning) {
        window.alert(warning);
      } else if (placed === 0) {
        window.alert("No new Cogniterra assignments to place — everything's already wired up.");
      } else {
        window.alert(
          `Placed ${placed} Cogniterra assignment${placed === 1 ? "" : "s"} into the courseware by topic.`
        );
        window.location.reload();
      }
    } catch (error) {
      window.alert(
        error instanceof Error ? error.message : "Couldn't sync Cogniterra assignments."
      );
    } finally {
      setIsSyncingCogniterra(false);
    }
  };

  return (
    <div className="h-full min-h-0 bg-white flex flex-col overflow-hidden border-r border-gray-200">
      <div className="px-5 pt-5 pb-4 border-b border-gray-100 flex flex-col text-left">
        <Link
          href={`/instructor/${courseCode}`}
          className="inline-flex items-center gap-1.5 self-start text-xs font-semibold text-gray-500 hover:text-black"
        >
          <ArrowLeft size={14} />
          Courseware dashboard
        </Link>
        <div className="mt-3 w-full min-w-0">
          <div className="min-w-0">
            <p className="text-xs font-bold text-primary">{courseCode}</p>
            <p className="font-serif text-lg font-semibold leading-snug line-clamp-2">{courseTitle}</p>
            <p className="mt-1 text-xs font-bold text-gray-600">
              {lessonCount} lessons
              {unpublishedCount > 0 && (
                <span className="font-semibold text-gray-500"> &middot; {unpublishedCount} unpublished</span>
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto py-4">
        {units.map((unit) => {
          const isOpen = !!expanded[unit.id];
          const isUnitDragOver =
            dragOverUnitId === unit.id &&
            (draggingUnitId ? draggingUnitId !== unit.id : draggingLessonUnitId !== unit.id);
          return (
            <div key={unit.id} className={isOpen ? "mb-5" : "mb-1"}>
              <div
                draggable
                onClick={(e) => {
                  // Only the first click of a double-click toggles, so double-clicking
                  // the unit number to edit it doesn't open and re-close the unit.
                  if (e.detail <= 1) toggleUnit(unit.id);
                }}
                onDragStart={(e) => handleUnitDragStart(e, unit.id)}
                onDragOver={(e) => handleUnitDragOver(e, unit.id)}
                onDragLeave={() =>
                  setDragOverUnitId((prev) => (prev === unit.id ? null : prev))
                }
                onDrop={(e) => handleUnitDrop(e, unit.id)}
                onDragEnd={handleUnitDragEnd}
                className={`group flex items-center gap-1.5 px-5 py-2 hover:bg-gray-50 border-t-2 cursor-pointer ${
                  isUnitDragOver ? "border-primary" : "border-transparent"
                } ${draggingUnitId === unit.id ? "opacity-40" : ""}`}
              >
                {/* The row itself is a mouse target; this button is the keyboard and screen-reader toggle. */}
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-label={`${unit.code}: ${unit.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleUnit(unit.id);
                  }}
                  className="shrink-0 -ml-1 text-gray-400"
                >
                  {isOpen ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                </button>
                <div className="flex-1 min-w-0 text-left">
                  {editingUnitId === unit.id ? (
                    <input
                      autoFocus
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={commitEditingUnit}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitEditingUnit();
                        if (e.key === "Escape") cancelEditingUnit();
                      }}
                      aria-label="Unit title"
                      className="w-full text-[11px] font-bold uppercase tracking-wide text-gray-600 leading-tight bg-white border border-primary rounded px-1 -mx-1 outline-none"
                    />
                  ) : (
                    <p className="text-[11px] font-bold leading-snug uppercase tracking-wide text-gray-500 line-clamp-2">
                      {editingUnitNumberId === unit.id ? (
                        <input
                          autoFocus
                          type="number"
                          min={1}
                          value={editingNumberValue}
                          onChange={(e) => setEditingNumberValue(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onBlur={commitEditingUnitNumber}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitEditingUnitNumber();
                            if (e.key === "Escape") cancelEditingUnitNumber();
                          }}
                          aria-label="Unit number"
                          className="w-12 text-[11px] font-bold bg-white border border-primary rounded px-1 outline-none"
                        />
                      ) : (
                        <span
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            startEditingUnitNumber(unit);
                          }}
                          className="cursor-text"
                          title="Double-click to change this unit's number"
                        >
                          {unit.code}
                        </span>
                      )}
                      {" · "}
                      <span>{unit.title}</span>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={`Rename ${unit.code}`}
                  title="Rename unit"
                  className="shrink-0 text-gray-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-gray-600"
                  onClick={(e) => {
                    e.stopPropagation();
                    startEditingUnit(unit);
                  }}
                >
                  <Pencil size={13} />
                </button>
                <button
                  type="button"
                  aria-label={`Add lesson to ${unit.code}`}
                  className="shrink-0 text-gray-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-gray-500"
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpanded((prev) => ({ ...prev, [unit.id]: true }));
                    onAddLesson(unit.id);
                  }}
                >
                  <Plus size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${unit.code}`}
                  className="shrink-0 text-gray-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-red-500"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteUnit(unit.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>

              {isOpen && (
                <div className="flex flex-col gap-0.5">
                  {unit.lessons.map((lesson) => {
                    const isSelected = lesson.id === selectedLessonId;
                    const isDragOver = dragOverLessonId === lesson.id && draggingLessonId !== lesson.id;
                    return (
                      <div
                        key={lesson.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, unit.id, lesson.id)}
                        onDragOver={(e) => handleDragOver(e, lesson.id)}
                        onDragLeave={() =>
                          setDragOverLessonId((prev) => (prev === lesson.id ? null : prev))
                        }
                        onDrop={(e) => handleDrop(e, unit.id, lesson.id)}
                        onDragEnd={() => {
                          setDraggingLessonId(null);
                          setDraggingLessonUnitId(null);
                          setDragOverLessonId(null);
                        }}
                        className={`group flex items-center gap-3 mx-2 rounded-lg px-3 py-2.5 cursor-pointer border-t-2 transition-colors ${
                          isDragOver ? "border-primary" : "border-transparent"
                        } ${
                          isSelected
                            ? "bg-primary/[0.07] shadow-[inset_3px_0_0_var(--color-primary)]"
                            : "hover:bg-gray-50"
                        } ${draggingLessonId === lesson.id ? "opacity-40" : ""}`}
                        onClick={() => onSelectLesson(lesson.id)}
                      >
                        <LessonIcon type={lesson.type} />
                        <button
                          type="button"
                          aria-current={isSelected ? "true" : undefined}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectLesson(lesson.id);
                          }}
                          className={`text-sm flex-1 min-w-0 truncate text-left ${
                            isSelected ? "text-primary font-semibold" : "text-gray-700"
                          }`}
                        >
                          {lesson.code} {lesson.title}
                        </button>
                        {!lesson.isPublished && (
                          <span className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                            Draft
                          </span>
                        )}
                        <button
                          type="button"
                          aria-label={`Delete lesson ${lesson.title}`}
                          className="shrink-0 text-gray-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-red-500"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteLesson(unit.id, lesson.id);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="p-3 border-t border-gray-100 flex flex-col gap-2">
        {unpublishedCount > 0 && (
          <button
            type="button"
            onClick={onPublishAll}
            className="w-full inline-flex items-center justify-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-800 btn-fill-gray-50 hover:border-gray-400"
          >
            <UploadCloud size={15} />
            Publish all ({unpublishedCount} unpublished)
          </button>
        )}
        <button
          type="button"
          onClick={() => setIsAddUnitOpen(true)}
          className="w-full text-center text-sm font-semibold px-4 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-800 btn-fill-gray-50 hover:border-gray-400"
        >
          + Add unit
        </button>
        <button
          type="button"
          onClick={() => setIsImportOpen(true)}
          className="w-full inline-flex items-center justify-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-800 btn-fill-gray-50 hover:border-gray-400"
        >
          <FolderInput size={15} />
          Import course materials
        </button>
        <button
          type="button"
          onClick={handleSyncCogniterra}
          disabled={isSyncingCogniterra}
          title="Places any Cogniterra assignment that isn't wired to a lesson yet into the right unit by topic — safe to re-run any time, already-wired assignments are skipped."
          className="w-full inline-flex items-center justify-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-800 btn-fill-gray-50 hover:border-gray-400 disabled:opacity-50"
        >
          <RefreshCw size={15} className={isSyncingCogniterra ? "animate-spin" : ""} />
          {isSyncingCogniterra ? "Syncing Cogniterra…" : "Sync Cogniterra assignments"}
        </button>
      </div>

      {isAddUnitOpen && (
        <AddUnitModal onCreate={handleAddUnit} onClose={() => setIsAddUnitOpen(false)} />
      )}

      {isImportOpen && (
        <CourseImportModal
          courseCode={courseCode}
          onClose={() => setIsImportOpen(false)}
          onImportComplete={({
            unitIds,
            lessonIds,
            youtubePlaylistWarning,
            skippedAlreadyImportedCount,
            failedUnitTitles,
            emptyUnitTitles = [],
            programming,
            unitChecks = [],
            transcriptWarnings = [],
          }) => {
            const message = `Imported ${unitIds.length} unit${unitIds.length === 1 ? "" : "s"} and ${lessonIds.length} lesson${
              lessonIds.length === 1 ? "" : "s"
            }. Review titles and types before publishing.${
              skippedAlreadyImportedCount > 0
                ? `\n\nSkipped ${skippedAlreadyImportedCount} file${skippedAlreadyImportedCount === 1 ? "" : "s"} already imported into this courseware.`
                : ""
            }${
              failedUnitTitles.length > 0
                ? `\n\n${failedUnitTitles.length} unit${failedUnitTitles.length === 1 ? "" : "s"} failed to import and were skipped (likely a transient error) — re-run import to retry: ${failedUnitTitles.join(", ")}`
                : ""
            }${
              emptyUnitTitles.length > 0
                ? `\n\nNo files matched ${emptyUnitTitles.length === 1 ? "this unit" : "these units"}, so ${emptyUnitTitles.length === 1 ? "it is" : "they are"} empty for now: ${emptyUnitTitles.join(", ")}`
                : ""
            }${youtubePlaylistWarning ? `\n\nYouTube playlist: ${youtubePlaylistWarning}` : ""}${transcriptWarnings.length > 0 ? `\n\nTranscripts:\n${transcriptWarnings.map((w) => `- ${w}`).join("\n")}` : ""}${programmingSummary(programming)}${unitCheckSummary(unitChecks)}`;
            window.alert(message);
            window.location.reload();
          }}
        />
      )}
    </div>
  );
}
