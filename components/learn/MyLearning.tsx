"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { courseCover } from "@/components/v5/data";
import Link from "next/link";
import type { StudentCourseSummary } from "@/lib/student/types";
import { lessonKindFromType, LESSON_KIND_LABEL } from "@/lib/student/lesson-kind";
import { ArrowIcon, BoltIcon, ChevronIcon } from "@/components/learn/icons";

const subscribeNever = () => () => {};
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Days in a row with at least one finished lesson, ending today (or yesterday, if today isn't done yet). */
function streakFrom(dates: string[]) {
  const days = new Set(dates.map((d) => dayKey(new Date(d))));
  const today = new Date();
  const learnedToday = days.has(dayKey(today));
  const cursor = new Date(today);
  if (!learnedToday) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (days.has(dayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const week = WEEKDAYS.map((label, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return { label, done: days.has(dayKey(d)), today: dayKey(d) === dayKey(today) };
  });
  return { streak, learnedToday, week };
}

function Streak({ dates }: { dates: string[] }) {
  // Dates are bucketed in the learner's own time zone, so this renders in the browser only.
  const mounted = useSyncExternalStore(subscribeNever, () => true, () => false);
  if (!mounted) return <section className="streak" style={{ minHeight: 190 }} aria-hidden />;
  const { streak, learnedToday, week } = streakFrom(dates);
  return (
    <section className="streak" aria-labelledby="streak-heading">
      <h2 id="streak-heading" className="vh">Streak</h2>
      <div className="snum">
        <span>{streak}</span>
        <BoltIcon size={34} filled={false} />
        <span className="vh">day streak</span>
      </div>
      <p style={{ margin: "10px 0 0", fontSize: "var(--fs-body)" }}>
        {learnedToday
          ? "You learned today. Come back tomorrow to keep it going."
          : streak > 0
            ? "Finish 1 item today to keep your streak"
            : "Finish 1 item today to start a streak"}
      </p>
      <ol className="days" aria-label="This week">
        {week.map((day) => (
          <li key={day.label} className={day.today ? "now" : ""}>
            <span className={`day${day.done ? " done" : ""}${day.today ? " today" : ""}`}>
              <BoltIcon />
            </span>
            {day.label}
            <span className="vh">{day.done ? ", learned" : ""}{day.today ? ", today" : ""}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function CourseCard({ course }: { course: StudentCourseSummary }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const done = course.totalLessonCount > 0 && course.completedLessonCount === course.totalLessonCount;
  const notStarted = course.completedLessonCount === 0;
  const unit = course.resumeUnitIndex !== null ? course.units[course.resumeUnitIndex] : null;
  const href = `/student/${course.code}/learn${course.resumeLessonId ? `?lesson=${course.resumeLessonId}` : ""}`;

  useEffect(() => {
    if (!menu) return;
    const close = (e: PointerEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);

  const cover = courseCover(course.code, course.title);

  const eyebrow = course.totalLessonCount === 0
    ? "Coming soon"
    : done
      ? "Completed"
      : notStarted
        ? "Not started"
        : `${unit?.code || `Unit ${(course.resumeUnitIndex ?? 0) + 1}`} of ${course.units.length} · up next`;

  return (
    <article className="ccard" aria-label={`${course.code} ${course.title}`}>
      <div className="cmain">
        <div className={`cimg${cover.hasText ? " baked" : ""}`} aria-hidden>
          <img className="cbg" src={cover.src} alt="" />
          {cover.hover && <img className="cbg hov" src={cover.hover} alt="" />}
          {!cover.hasText && (
            <>
              <span className="n">{course.code}</span>
              <span className="bar4" />
              <span className="t">{course.title}</span>
              {course.department && <span className="by">{course.department}</span>}
            </>
          )}
        </div>
        <div className="cinf">
          <div ref={menuRef}>
            <button
              type="button"
              className="dots"
              aria-label={`More options for ${course.code}`}
              aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
                <circle cx="5" cy="12" r="2" fill="currentColor" />
                <circle cx="12" cy="12" r="2" fill="currentColor" />
                <circle cx="19" cy="12" r="2" fill="currentColor" />
              </svg>
            </button>
            {menu && (
              <div className="cmenu">
                <Link href={`/student/${course.code}`}>Course home</Link>
                <Link href={`/student/${course.code}/learn`}>Course outline</Link>
              </div>
            )}
          </div>
          <p className="nextl">{eyebrow}</p>
          <p className="nextt">
            {course.totalLessonCount === 0
              ? "No lessons are published yet."
              : done
                ? `All ${course.totalLessonCount} lessons done`
                : `${course.resumeLessonCode ?? ""} ${course.resumeLessonTitle ?? ""}`}
          </p>
          {!done && course.resumeLessonType && (
            <p className="meta">{LESSON_KIND_LABEL[lessonKindFromType(course.resumeLessonType)]}</p>
          )}
          <div style={{ marginTop: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "var(--fs-caption)", fontWeight: 600, marginBottom: 8 }}>
              <span>
                {course.completedLessonCount} of {course.totalLessonCount} lessons
              </span>
              <span>{course.percentComplete}%</span>
            </div>
            <div className="pbar" role="img" aria-label={`${course.completedLessonCount} of ${course.totalLessonCount} lessons done`}>
              <i style={{ width: `${course.percentComplete}%` }} />
            </div>
          </div>
          {course.totalLessonCount > 0 && (
            <Link className="btn-red" href={href} style={{ alignSelf: "flex-start", marginTop: "auto" }}>
              <span className="bi"><ArrowIcon /></span>
              <span className="bt">{done ? "Review" : notStarted ? "Get started" : "Continue"}</span>
            </Link>
          )}
        </div>
      </div>
      {course.units.length > 1 && (
        <>
          <button type="button" className="more2" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <span>{open ? "Hide units" : `Show all ${course.units.length} units`}</span>
            <ChevronIcon open={open} />
          </button>
          {open && (
            <ul className="ulist2" aria-label="Units">
              {course.units.map((u, i) => {
                const current = !done && i === course.resumeUnitIndex;
                return (
                  <li key={i} className={current ? "cur" : ""}>
                    <span>
                      <span className="k">{u.code || `Unit ${i + 1}`}</span>
                      <br />
                      {u.title}
                    </span>
                    <span className="ust">
                      {u.done === u.total ? "Done" : `${u.done} of ${u.total}${current ? " · Up next" : ""}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </article>
  );
}

/** My learning (design: core journey v2, screen 11). */
export default function MyLearning({ firstName, courses }: { firstName: string; courses: StudentCourseSummary[] }) {
  const [tab, setTab] = useState<"progress" | "all">("progress");
  const inProgress = courses.filter(
    (c) => c.totalLessonCount > 0 && c.completedLessonCount < c.totalLessonCount
  );
  const list = tab === "all" ? courses : inProgress;
  const started = courses.some((c) => c.completedLessonCount > 0);

  return (
    <main id="main" className="ml-wrap">
      <section className="ml-top">
        <div>
          <h1 className="serif" style={{ margin: 0, fontSize: "var(--fs-h1)", fontWeight: 700, lineHeight: 1.1 }}>
            Welcome, {firstName}
          </h1>
          <p style={{ margin: "14px 0 0", fontSize: "var(--fs-body-l)", color: "var(--ink-2)" }}>
            {started ? "Pick up where you left off." : "Choose a course below to get started."}
          </p>
        </div>
        <Streak dates={courses.flatMap((c) => c.completionDates)} />
      </section>

      <div className="tabs2" role="tablist" aria-label="My courses">
        <button type="button" role="tab" className="tab2" aria-selected={tab === "progress"} onClick={() => setTab("progress")}>
          In progress
        </button>
        <button type="button" role="tab" className="tab2" aria-selected={tab === "all"} onClick={() => setTab("all")}>
          All courses
        </button>
      </div>

      <div className="cards" role="tabpanel">
        {list.map((course) => (
          <CourseCard key={course.code} course={course} />
        ))}
        {list.length === 0 && (
          <p className="meta">
            {tab === "progress" ? "Nothing in progress. Open All courses to start one." : "No courses yet."}
          </p>
        )}
      </div>
    </main>
  );
}
