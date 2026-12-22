"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { StudentLesson, StudentUnit } from "@/lib/student/types";
import { isPracticeKind, lessonKind, LESSON_KIND_LABEL, type LessonKind } from "@/lib/student/lesson-kind";
import { CheckIcon, ChevronIcon, CodeIcon, LockIcon, OutlineIcon, PageIcon, VideoIcon } from "@/components/learn/icons";

const DAILY_GOAL = 3;

function KindIcon({ kind }: { kind: LessonKind }) {
  if (kind === "video") return <VideoIcon />;
  if (kind === "coding") return <CodeIcon />;
  return <PageIcon />;
}

function isToday(iso: string | null): boolean {
  if (!iso) return false;
  return new Date(iso).toDateString() === new Date().toDateString();
}

function OutlineItem({
  lesson,
  current,
  previewTag,
  onSelect,
}: {
  lesson: StudentLesson;
  current: boolean;
  previewTag: boolean;
  onSelect: () => void;
}) {
  const kind = lessonKind(lesson);
  const done = lesson.completedAt != null;
  return (
    <li>
      <button
        type="button"
        className={`k-it${current ? " cur" : ""}${lesson.locked ? " off" : ""}`}
        aria-current={current ? "page" : undefined}
        onClick={onSelect}
      >
        {lesson.locked ? (
          <span className="k-lk"><LockIcon /></span>
        ) : (
          <span className={`k-ck${done ? " on" : ""}`}>{done && <CheckIcon />}</span>
        )}
        <span>
          {lesson.code} {lesson.title}
          <span className="vh">{lesson.locked ? ", sign in to open" : done ? ", done" : ""}</span>
          <span className="k-m">
            <KindIcon kind={kind} />
            {LESSON_KIND_LABEL[kind]}
            {previewTag && <span className="k-pv">Preview</span>}
          </span>
        </span>
      </button>
    </li>
  );
}

/**
 * The course outline beside a lesson: units fold open, each split into Learn
 * and Practice. It scrolls with the page (one scrollbar) and can collapse to a
 * rail. In the signed-out preview, every lesson but the free one shows a lock.
 */
export default function CourseOutline({
  courseCode,
  courseTitle,
  units,
  selectedLessonId,
  onSelectLesson,
  collapsed,
  onToggle,
  preview,
}: {
  courseCode: string;
  courseTitle: string;
  units: StudentUnit[];
  selectedLessonId: string;
  onSelectLesson: (lessonId: string) => void;
  collapsed: boolean;
  onToggle: () => void;
  /** Signed-out preview: the free lesson's code, for the subtitle. */
  preview: { lessonCode: string } | null;
}) {
  const selectedUnitId = units.find((u) => u.lessons.some((l) => l.id === selectedLessonId))?.id;
  const [openUnits, setOpenUnits] = useState<Set<string>>(() => new Set(selectedUnitId ? [selectedUnitId] : []));
  // Opening another lesson's unit keeps it open (derived during render, no effect).
  const [lastSelectedUnit, setLastSelectedUnit] = useState(selectedUnitId);
  if (selectedUnitId !== lastSelectedUnit) {
    setLastSelectedUnit(selectedUnitId);
    if (selectedUnitId && !openUnits.has(selectedUnitId)) setOpenUnits(new Set(openUnits).add(selectedUnitId));
  }

  // The outline scrolls on its own: keep the open lesson in view inside it.
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    navRef.current?.querySelector(".k-it.cur")?.scrollIntoView({ block: "nearest" });
  }, [selectedLessonId, collapsed]);

  if (collapsed) {
    return (
      <div className="k-rail">
        <button type="button" className="k-sbt" aria-label="Show course outline" aria-expanded="false" onClick={onToggle}>
          <OutlineIcon />
        </button>
      </div>
    );
  }

  const lessons = units.flatMap((u) => u.lessons);
  const doneToday = preview ? 0 : lessons.filter((l) => isToday(l.completedAt)).length;
  const doneTotal = lessons.filter((l) => l.completedAt != null).length;

  const toggleUnit = (id: string) =>
    setOpenUnits((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <nav ref={navRef} className="k-sb" aria-label="Course outline">
      <div className="k-sbh">
        <button type="button" className="k-sbt" aria-label="Hide course outline" aria-expanded="true" onClick={onToggle}>
          <OutlineIcon />
        </button>
        <div>
          <p className="k-ct">
            {preview ? courseTitle : <Link href={`/student/${courseCode}`}>{courseTitle}</Link>}
          </p>
          <p className="k-cs">
            {preview
              ? `Free preview: lesson ${preview.lessonCode}`
              : `${courseCode} · ${doneTotal} of ${lessons.length} lessons done`}
          </p>
        </div>
      </div>

      {!preview && (
        <div className="k-goal">
          <span>
            Today&rsquo;s goal · {Math.min(doneToday, DAILY_GOAL)} of {DAILY_GOAL} items
          </span>
          <span className="k-gsq" aria-hidden>
            {Array.from({ length: DAILY_GOAL }, (_, i) => (
              <span key={i} className={i < doneToday ? "on" : ""}>
                {i < doneToday && <CheckIcon />}
              </span>
            ))}
          </span>
        </div>
      )}

      <ol className="k-ul">
        {units.map((unit, unitIndex) => {
          const open = openUnits.has(unit.id);
          const done = unit.lessons.filter((l) => l.completedAt != null).length;
          const allLocked = unit.lessons.every((l) => l.locked);
          const kicker = unit.code || `Unit ${unitIndex + 1}`;
          const status = preview
            ? ""
            : done === unit.lessons.length
              ? " · Done"
              : done > 0
                ? ` · ${done} of ${unit.lessons.length}`
                : "";
          const learn = unit.lessons.filter((l) => !isPracticeKind(lessonKind(l)));
          const practice = unit.lessons.filter((l) => isPracticeKind(lessonKind(l)));
          const groups: [string, StudentLesson[]][] =
            learn.length > 0 && practice.length > 0
              ? [["Learn", learn], ["Practice", practice]]
              : [["", unit.lessons]];
          return (
            <li key={unit.id}>
              <button
                type="button"
                className="k-uh"
                aria-expanded={open}
                onClick={() => toggleUnit(unit.id)}
              >
                <span>
                  <span className="k-uk">{kicker}{status}</span>
                  <span className="k-ut">{unit.title}</span>
                </span>
                {allLocked && !open ? <span className="k-lk" style={{ marginTop: 2 }}><LockIcon /></span> : <ChevronIcon open={open} />}
              </button>
              {open &&
                groups.map(([label, list]) => (
                  <div key={label || "all"}>
                    {label && <p className="k-grp">{label}</p>}
                    <ul className="k-items">
                      {list.map((lesson) => (
                        <OutlineItem
                          key={lesson.id}
                          lesson={lesson}
                          current={lesson.id === selectedLessonId}
                          previewTag={Boolean(preview) && !lesson.locked}
                          onSelect={() => onSelectLesson(lesson.id)}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
            </li>
          );
        })}
      </ol>
      {units.length === 0 && <p className="k-cs" style={{ padding: "16px 24px" }}>No published lessons yet.</p>}
    </nav>
  );
}
