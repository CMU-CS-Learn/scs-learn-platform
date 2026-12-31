"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { LessonVideoPanel, SlideFileContent, type TopicLessonBlock } from "@/components/lesson/TopicLessonViewer";
import type { StudentLesson, QuizSubmissionStatus } from "@/lib/student/types";
import { markLessonComplete, unmarkLessonComplete } from "@/lib/student/data/lesson-progress";
import { lessonKind, LESSON_KIND_LABEL } from "@/lib/student/lesson-kind";
import QuizBlock from "@/components/student/QuizBlock";
import AutogradedAssignmentCard from "@/components/student/AutogradedAssignmentCard";
import ProgrammingLessonView from "@/components/student/ProgrammingLessonView";
import ExternalActivity from "@/components/lti/ExternalActivity";
import { handleTabListKeyDown } from "@/lib/a11y/tabs";
import { ArrowIcon, CheckIcon, ChevronIcon, LockIcon } from "@/components/learn/icons";

export type LessonNav = {
  previous: { label: string; go: () => void } | null;
  next: { label: string; go: () => void } | null;
};

function hasSlideContent(block: StudentLesson["blocks"][number]): boolean {
  if (block.kind !== "slide_file") return false;
  if (block.renderMode === "pdf_embed") return Boolean(block.pdfUrl);
  if (block.renderMode === "slide_card_images") return Boolean(block.bodyHtml);
  return block.renderMode === "slide_rendered_images" && (block.renderedImageUrls?.length ?? 0) > 0;
}

/** The lesson's heading row: title and meta on the left, Previous / Next on the right. */
function TitleRow({ lesson, meta, nav }: { lesson: StudentLesson; meta: string; nav: LessonNav }) {
  return (
    <div className="k-tr">
      <div>
        <h1 className="k-h1">
          {lesson.code} {lesson.title}
        </h1>
        <p className="k-meta">{meta}</p>
      </div>
      <div className="k-acts">
        {nav.previous && (
          <button type="button" className="lk2" onClick={nav.previous.go} aria-label={`Previous: ${nav.previous.label}`}>
            Previous
          </button>
        )}
        {nav.next && (
          <button type="button" className="btn-red" onClick={nav.next.go} aria-label={`Next: ${nav.next.label}`}>
            <span className="bi"><ArrowIcon /></span>
            <span className="bt">Next</span>
          </button>
        )}
      </div>
    </div>
  );
}

function Tabs<T extends string>({
  label,
  tabs,
  active,
  onSelect,
  idPrefix,
}: {
  label: string;
  tabs: { id: T; label: string }[];
  active: T;
  onSelect: (id: T) => void;
  idPrefix: string;
}) {
  return (
    <div className="k-tabs" role="tablist" aria-label={label} onKeyDown={handleTabListKeyDown}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${tab.id}`}
          aria-controls={`${idPrefix}-panel`}
          aria-selected={active === tab.id}
          tabIndex={active === tab.id ? 0 : -1}
          className="k-tab"
          onClick={() => onSelect(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function SlidesPanel({ blocks }: { blocks: StudentLesson["blocks"] }) {
  const [open, setOpen] = useState(0);
  if (blocks.length === 1) return <SlideFileContent block={blocks[0] as TopicLessonBlock} />;
  return (
    <ul className="k-files">
      {blocks.map((block, index) => (
        <li key={block.id}>
          <button type="button" className="k-file" aria-expanded={open === index} onClick={() => setOpen(open === index ? -1 : index)}>
            <span>{block.title ?? `File ${index + 1}`}</span>
            <ChevronIcon open={open === index} />
          </button>
          {open === index && (
            <div style={{ paddingBottom: 16 }}>
              <SlideFileContent block={block as TopicLessonBlock} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function Notes({ html }: { html: string }) {
  return <div className="course-notes-content lesson-content-editor" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Lecture lesson: title, video (with its chapters), then Slides / Notes. */
function TopicLesson({
  lesson,
  meta,
  nav,
  onWatched,
}: {
  lesson: StudentLesson;
  meta: string;
  nav: LessonNav;
  onWatched: () => void;
}) {
  const video = lesson.blocks.find((b) => b.kind === "video" && b.videoUrl);
  const slides = lesson.blocks.filter(hasSlideContent);
  const notes = lesson.blocks.filter((b) => b.kind === "course_notes" && b.bodyHtml);
  const tabs = useMemo(() => {
    const list: { id: "slides" | "notes"; label: string }[] = [];
    // With no video, the notes are the lesson: show them first.
    if (notes.length > 0 && !video) list.push({ id: "notes", label: "Notes" });
    // A lone textbook chapter is a reading, not slides.
    const reading = slides.length === 1 && /\b(chapter|textbook|reading)\b/i.test(slides[0]!.title ?? "") && !/\bslides?\b/i.test(slides[0]!.title ?? "");
    if (slides.length > 0) list.push({ id: "slides", label: slides.length > 1 ? "Slides and files" : reading ? "Reading" : "Slides" });
    if (notes.length > 0 && video) list.push({ id: "notes", label: "Notes" });
    return list;
  }, [notes.length, slides.length, video]);
  const [tab, setTab] = useState(tabs[0]?.id ?? "notes");

  return (
    <>
      <TitleRow lesson={lesson} meta={meta} nav={nav} />
      {video && <LessonVideoPanel block={video as TopicLessonBlock} onWatched={onWatched} />}
      {tabs.length > 1 && <Tabs label="Lesson materials" tabs={tabs} active={tab} onSelect={setTab} idPrefix="lesson" />}
      {tabs.length === 0 && !video && <p className="meta">This lesson has no content yet.</p>}
      {tabs.length > 0 && (
        <div role={tabs.length > 1 ? "tabpanel" : undefined} id="lesson-panel" aria-labelledby={tabs.length > 1 ? `lesson-tab-${tab}` : undefined}>
          {tab === "slides" ? <SlidesPanel blocks={slides} /> : notes.map((b) => <Notes key={b.id} html={b.bodyHtml!} />)}
        </div>
      )}
    </>
  );
}

function ExternalLesson({ lesson }: { lesson: StudentLesson }) {
  const writeup = lesson.blocks.find((b) => b.kind === "course_notes" && b.bodyHtml);
  const tabs = useMemo(() => {
    const list: { id: "assignment" | "writeup"; label: string }[] = [];
    if (lesson.lti || lesson.autolab) list.push({ id: "assignment", label: "Assignment" });
    if (writeup) list.push({ id: "writeup", label: "Writeup" });
    return list;
  }, [lesson.lti, lesson.autolab, writeup]);
  const [tab, setTab] = useState(tabs[0]?.id ?? "assignment");

  return (
    <>
      {tabs.length > 1 && <Tabs label="Assignment sections" tabs={tabs} active={tab} onSelect={setTab} idPrefix="external" />}
      <div role={tabs.length > 1 ? "tabpanel" : undefined} id="external-panel">
        {tab === "writeup" && writeup ? (
          <Notes html={writeup.bodyHtml!} />
        ) : (
          <div className="flex flex-col gap-4" style={{ height: lesson.lti ? "75vh" : undefined }}>
            {lesson.lti && (
              <ExternalActivity
                lessonId={lesson.id}
                title={lesson.lti.title}
                kind="lti"
                url={`/api/lti/launch/${lesson.lti.linkId}`}
                directUrl={lesson.lti.directUrl}
                initialScore={lesson.lti.score}
                pointsPossible={lesson.lti.pointsPossible}
                hideTitle
                fillAvailableHeight
              />
            )}
            {lesson.autolab && <AutogradedAssignmentCard lessonId={lesson.id} autolab={lesson.autolab} />}
            {!lesson.lti && !lesson.autolab && <p className="meta">This assignment is not linked to an activity yet.</p>}
          </div>
        )}
      </div>
    </>
  );
}

export function SignInAsk({ href, children }: { href: string; children: ReactNode }) {
  return (
    <div className="k-ask">
      <div>
        <p className="serif" style={{ margin: 0, fontSize: "var(--fs-h3)", lineHeight: 1.2 }}>Sign in to keep learning</p>
        <p className="meta" style={{ marginTop: 8, maxWidth: "34em" }}>{children}</p>
      </div>
      <Link className="btn-red" href={href}>
        <span className="bi"><ArrowIcon /></span>
        <span className="bt">Sign in</span>
      </Link>
    </div>
  );
}

/**
 * One lesson in the courseware page's main column. Lessons complete on their
 * own (no Mark as complete button): a reading when opened, a video at ~90%
 * watched, a quiz once it meets its pass mark. Coding and external assignments
 * are graded elsewhere, so the learner marks those done.
 */
export default function StudentLessonViewer({
  courseCode,
  lesson,
  unitLabel,
  nav,
  signInHref,
  isPreviewLesson = false,
  onQuizSubmitted,
  onQuizReset,
  onCompletionChange,
}: {
  courseCode: string;
  lesson: StudentLesson;
  unitLabel: string;
  nav: LessonNav;
  /** Signed-out preview: where Sign in goes. Null when signed in. */
  signInHref: string | null;
  isPreviewLesson?: boolean;
  onQuizSubmitted?: (lessonId: string, status: QuizSubmissionStatus) => void;
  onQuizReset?: (lessonId: string) => void;
  onCompletionChange?: (lessonId: string, completedAt: string | null) => void;
}) {
  const signedIn = signInHref === null;
  const kind = lessonKind(lesson);
  const meta = `${unitLabel} · ${LESSON_KIND_LABEL[kind]}`;
  const questions = useMemo(() => lesson.blocks.flatMap((b) => b.questions ?? []), [lesson.blocks]);
  const hasYouTube = lesson.blocks.some((b) => b.kind === "video" && /youtube\.com|youtu\.be/.test(b.videoUrl ?? ""));
  const [completedAt, setCompletedAt] = useState(lesson.completedAt);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const requested = useRef(false);

  // Asks the server once; resolves to the completion time, or null if nothing changed.
  const requestComplete = useCallback(async (): Promise<string | null> => {
    if (!signedIn || requested.current || lesson.completedAt) return null;
    requested.current = true;
    try {
      return await markLessonComplete(courseCode, lesson.id);
    } catch {
      requested.current = false; // e.g. quiz below its pass mark: try again on the next trigger
      return null;
    }
  }, [signedIn, lesson.completedAt, lesson.id, courseCode]);

  const applyComplete = useCallback(
    (at: string | null) => {
      if (!at) return;
      setCompletedAt(at);
      onCompletionChange?.(lesson.id, at);
    },
    [lesson.id, onCompletionChange]
  );

  const complete = useCallback(() => {
    void requestComplete().then(applyComplete);
  }, [requestComplete, applyComplete]);

  // A reading completes when opened; a lesson whose video isn't ours to track does too.
  const autoOnOpen = kind === "reading" || (kind === "video" && !hasYouTube);
  useEffect(() => {
    if (autoOnOpen) void requestComplete().then(applyComplete);
  }, [autoOnOpen, requestComplete, applyComplete]);

  // A quiz completes once a submission meets the pass mark.
  const score = lesson.quizSubmission?.scorePercent ?? null;
  const passed = kind === "quiz" && questions.length > 0 && score !== null && score >= lesson.quizCompletionThreshold;
  useEffect(() => {
    if (passed) void requestComplete().then(applyComplete);
  }, [passed, requestComplete, applyComplete]);

  const toggleManual = () => {
    setError(null);
    startTransition(async () => {
      try {
        if (completedAt) {
          await unmarkLessonComplete(courseCode, lesson.id);
          requested.current = false;
          setCompletedAt(null);
          onCompletionChange?.(lesson.id, null);
        } else {
          const at = await markLessonComplete(courseCode, lesson.id);
          setCompletedAt(at);
          onCompletionChange?.(lesson.id, at);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not update this lesson.");
      }
    });
  };

  if (lesson.locked) {
    return (
      <>
        <div className="k-lock">
          <span style={{ color: "var(--ink-2)" }}><LockIcon size={34} stroke={1.6} /></span>
          <p className="serif" style={{ margin: 0, fontSize: 30, lineHeight: 1.2 }}>Sign in to keep learning</p>
          <p style={{ margin: 0, fontSize: "var(--fs-body)", color: "var(--ink-2)", maxWidth: "30em" }}>
            Lessons after the preview, quizzes and your progress open when you sign in. It&rsquo;s free.
          </p>
          {signInHref && (
            <Link className="btn-red" href={signInHref} style={{ marginTop: 8 }}>
              <span className="bi"><ArrowIcon /></span>
              <span className="bt">Sign in</span>
            </Link>
          )}
        </div>
        <TitleRow lesson={lesson} meta={meta} nav={{ previous: nav.previous, next: null }} />
      </>
    );
  }

  const manual = kind === "coding" || kind === "activity";
  const status = !signedIn ? null : completedAt ? (
    <p className="k-done">
      <span className="k-ck on" aria-hidden><CheckIcon /></span> Done
      {manual && (
        <button type="button" className="lk2" onClick={toggleManual} disabled={isPending} style={{ marginLeft: 12 }}>
          Mark as not done
        </button>
      )}
    </p>
  ) : manual ? (
    <div>
      <button type="button" className="btn-sec" onClick={toggleManual} disabled={isPending}>
        {isPending ? "Saving…" : "Mark as done"}
      </button>
    </div>
  ) : kind === "video" && hasYouTube ? (
    <p className="meta">This lesson completes when you&rsquo;ve watched most of the video.</p>
  ) : kind === "quiz" && questions.length > 0 ? (
    <p className="meta">
      {lesson.quizCompletionThreshold >= 100
        ? "Score 100% to complete this quiz."
        : `Score at least ${lesson.quizCompletionThreshold}% to complete this quiz.`}
    </p>
  ) : null;

  let body: ReactNode;
  if (kind === "coding") {
    body = (
      <>
        <TitleRow lesson={lesson} meta={meta} nav={nav} />
        <ProgrammingLessonView lesson={lesson} footer={null} />
      </>
    );
  } else if (kind === "activity") {
    body = (
      <>
        <TitleRow lesson={lesson} meta={meta} nav={nav} />
        <ExternalLesson lesson={lesson} />
      </>
    );
  } else if (kind === "quiz") {
    body = (
      <>
        <TitleRow lesson={lesson} meta={meta} nav={nav} />
        <div style={{ margin: "0 -32px" }}>
          <QuizBlock
            courseCode={courseCode}
            lessonId={lesson.id}
            questions={questions}
            initialSubmission={lesson.quizSubmission}
            allowReferenceAnswers={lesson.showReferenceAnswers}
            previewMode={!signedIn}
            onSubmitted={(s) => onQuizSubmitted?.(lesson.id, s)}
            onReset={() => onQuizReset?.(lesson.id)}
          />
        </div>
      </>
    );
  } else if (lesson.contentSource === "blocks") {
    body = <TopicLesson lesson={lesson} meta={meta} nav={nav} onWatched={complete} />;
  } else {
    body = (
      <>
        <TitleRow lesson={lesson} meta={meta} nav={nav} />
        <Notes html={lesson.contentHtml} />
      </>
    );
  }

  return (
    <>
      {body}
      {status}
      {error && <p className="meta" style={{ color: "var(--cmu-red)" }}>{error}</p>}
      {signInHref && isPreviewLesson && (
        <SignInAsk href={signInHref}>
          The rest of the course, its quizzes and your progress open when you sign in. It&rsquo;s free.
        </SignInAsk>
      )}
    </>
  );
}
