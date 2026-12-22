"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import CourseOutline from "@/components/learn/CourseOutline";
import StudentLessonViewer, { type LessonNav } from "@/components/student/StudentLessonViewer";
import type { StudentCourse, QuizSubmissionStatus } from "@/lib/student/types";

function initialQuizStatusByLessonId(course: StudentCourse): Record<string, QuizSubmissionStatus> {
  const map: Record<string, QuizSubmissionStatus> = {};
  for (const lesson of course.units.flatMap((u) => u.lessons)) {
    if (lesson.quizSubmission) map[lesson.id] = lesson.quizSubmission;
  }
  return map;
}

function initialCompletedByLessonId(course: StudentCourse): Record<string, string | null> {
  const map: Record<string, string | null> = {};
  for (const lesson of course.units.flatMap((u) => u.lessons)) {
    if (lesson.completedAt) map[lesson.id] = lesson.completedAt;
  }
  return map;
}

/**
 * The courseware page: course outline on the left (collapsible to a rail),
 * the lesson on the right, one page scroll. Signed out (`preview`), only the
 * free lesson opens; the rest show a sign-in panel.
 */
export default function StudentCourseClient({
  course,
  initialLessonId,
  header,
  preview = null,
}: {
  course: StudentCourse;
  initialLessonId?: string;
  /** The app bar, rendered by the (server) page and passed through. */
  header?: React.ReactNode;
  /** Signed-out preview: the free lesson. */
  preview?: { lessonId: string; lessonCode: string } | null;
}) {
  const pathname = usePathname();
  const allLessons = useMemo(() => course.units.flatMap((u) => u.lessons), [course.units]);
  const firstLessonId = preview?.lessonId ?? allLessons[0]?.id ?? "";
  const [selectedLessonId, setSelectedLessonIdState] = useState(
    initialLessonId && allLessons.some((l) => l.id === initialLessonId) ? initialLessonId : firstLessonId
  );
  const [collapsed, setCollapsed] = useState(false);
  const [quizStatusByLessonId, setQuizStatusByLessonId] = useState(() => initialQuizStatusByLessonId(course));
  const [completedByLessonId, setCompletedByLessonId] = useState(() => initialCompletedByLessonId(course));

  // ?lesson=<id> follows the open lesson through the History API: a router
  // navigation would re-run the server page (re-fetching the whole course).
  const selectLesson = useCallback(
    (lessonId: string) => {
      setSelectedLessonIdState(lessonId);
      const params = new URLSearchParams(window.location.search);
      params.set("lesson", lessonId);
      window.history.replaceState(null, "", `${pathname}?${params.toString()}`);
      window.scrollTo({ top: 0 });
    },
    [pathname]
  );

  const units = useMemo(
    () =>
      course.units.map((unit) => ({
        ...unit,
        lessons: unit.lessons.map((lesson) => ({
          ...lesson,
          quizSubmission: quizStatusByLessonId[lesson.id] ?? lesson.quizSubmission,
          completedAt: lesson.id in completedByLessonId ? completedByLessonId[lesson.id]! : lesson.completedAt,
        })),
      })),
    [course.units, quizStatusByLessonId, completedByLessonId]
  );

  const ordered = units.flatMap((u, unitIndex) => u.lessons.map((lesson) => ({ lesson, unit: u, unitIndex })));
  const position = ordered.findIndex((entry) => entry.lesson.id === selectedLessonId);
  const selected = position >= 0 ? ordered[position]! : null;
  const before = position > 0 ? ordered[position - 1]!.lesson : null;
  const after = position >= 0 && position < ordered.length - 1 ? ordered[position + 1]!.lesson : null;
  const nav: LessonNav = {
    previous: before ? { label: `${before.code} ${before.title}`, go: () => selectLesson(before.id) } : null,
    next: after ? { label: `${after.code} ${after.title}`, go: () => selectLesson(after.id) } : null,
  };
  const signInHref = preview
    ? `/login?next=${encodeURIComponent(`${pathname}?lesson=${selected?.lesson.locked ? selected.lesson.id : (after?.id ?? selectedLessonId)}`)}`
    : null;

  const onCompletionChange = useCallback(
    (lessonId: string, completedAt: string | null) =>
      setCompletedByLessonId((prev) => ({ ...prev, [lessonId]: completedAt })),
    []
  );

  return (
    <div className="lx" style={{ minHeight: "100vh", background: "var(--white)" }}>
      {header}
      <div className={`k-cw${collapsed ? " is-collapsed" : ""}`}>
        <CourseOutline
          courseCode={course.code}
          courseTitle={course.title}
          units={units}
          selectedLessonId={selectedLessonId}
          onSelectLesson={selectLesson}
          collapsed={collapsed}
          onToggle={() => setCollapsed((c) => !c)}
          preview={preview ? { lessonCode: preview.lessonCode } : null}
        />
        <main id="main" className="k-mn">
          {selected ? (
            <StudentLessonViewer
              key={selected.lesson.id}
              courseCode={course.code}
              lesson={selected.lesson}
              unitLabel={selected.unit.code || `Unit ${selected.unitIndex + 1}`}
              nav={nav}
              signInHref={signInHref}
              isPreviewLesson={preview?.lessonId === selected.lesson.id}
              onQuizSubmitted={(lessonId, status) => setQuizStatusByLessonId((prev) => ({ ...prev, [lessonId]: status }))}
              onQuizReset={(lessonId) =>
                setQuizStatusByLessonId((prev) => {
                  const next = { ...prev };
                  delete next[lessonId];
                  return next;
                })
              }
              onCompletionChange={onCompletionChange}
            />
          ) : (
            <p className="meta">This course has no published lessons yet.</p>
          )}
        </main>
      </div>
    </div>
  );
}
