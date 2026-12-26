"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { ArrowUp, BookOpenText, Clock, RotateCcw, Sparkles, Square } from "lucide-react";
import { card } from "@/components/app/ui";
import { MARKUP } from "@/lib/tutor/config";
import { createMarkStream, placeMark, stripMarks, type Mark } from "@/lib/tutor/marks";
import { circleHistoryText } from "@/lib/tutor/prompt";
import type { CircleAsk } from "./CircleContext";
import { useMarkup } from "./MarkupContext";
import SourceViewer from "./SourceViewer";

type Course = { id: string; code: string; term: string; courseNumber: string; title: string; lectureCount: number };

type Source = {
  n: number;
  id: string;
  sourceType: string;
  viewable: boolean;
  lectureTitle: string;
  lectureNumber: number | null;
  chapter: string | null;
  t0: number | null;
  timestamp: string | null;
  snippet: string;
  similarity: number;
  /** Where the source sits, for placing the tutor's marks. */
  place: { openBlock: boolean; pageStart: number | null; pageEnd: number | null };
};

type Turn = {
  id: string;
  question: string;
  answer: string;
  sources: Source[];
  /** Marks on other lessons, opened from chips under the answer. */
  remoteMarks: { mark: Mark; source: Source }[];
  /** Set when the question was about something circled on the lesson page. */
  circle?: { words: string; thumbnail: string };
  status: "streaming" | "answered" | "not_covered" | "refused" | "preview" | "error";
};

const MAX_CHARS = 1000;
const HISTORY_EXCHANGES = 6;
const QUEUED_NOTICE = "Your circle will be sent when this answer finishes.";
const MARK_CHIP =
  "inline-flex items-center rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary hover:bg-primary/20";

function termLabel(term: string) {
  const m = /^([FSM])(\d{2})$/.exec(term);
  return m ? `${{ F: "Fall", S: "Spring", M: "Summer" }[m[1]]} 20${m[2]}` : term;
}

/** Turns "[2]" citation markers into links the markdown renderer shows as chips. */
function linkCitations(text: string) {
  return text.replace(/\[(\d{1,2})\](?!\()/g, "[$1](#cite-$1)");
}

const sourceLabel = (s: Source) => [s.lectureTitle, s.chapter].filter(Boolean).join(" · ");

export default function TutorChat({
  courses,
  initialCourseId,
  embedded = false,
  incoming,
  onIncomingHandled,
}: {
  courses: Course[];
  initialCourseId: string;
  /** In the course sidebar: course is fixed, no picker, URL left alone. */
  embedded?: boolean;
  /** A circled question from the lesson page, to be sent once. */
  incoming?: CircleAsk | null;
  onIncomingHandled?: () => void;
}) {
  const [courseId, setCourseId] = useState(initialCourseId);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openSource, setOpenSource] = useState<string | null>(null);
  // A slide/PDF or notes source open in the document viewer, and the turn it
  // was opened from (to scroll back to it).
  const [viewing, setViewing] = useState<{ chunkId: string; label: string; turnId: string; marks?: Mark[] } | null>(null);
  const markup = useMarkup();
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const course = useMemo(() => courses.find((c) => c.id === courseId) ?? courses[0], [courses, courseId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns]);

  function switchCourse(id: string) {
    abortRef.current?.abort();
    markup.clear();
    setCourseId(id);
    setTurns([]);
    setNotice(null);
    if (embedded) return;
    const url = new URL(window.location.href);
    url.searchParams.set("course", courses.find((c) => c.id === id)?.code ?? id);
    window.history.replaceState(null, "", url);
  }

  function update(id: string, patch: (t: Turn) => Partial<Turn>) {
    setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch(t) } : t)));
  }

  /** Slide and notes sources open in the viewer; lecture sources toggle their snippet. */
  function openChip(turnId: string, s: Source, key: string) {
    if (s.viewable && s.id) {
      setViewing({ chunkId: s.id, label: sourceLabel(s), turnId });
      return;
    }
    setOpenSource(openSource === key ? null : key);
  }

  function closeViewer() {
    const turnId = viewing?.turnId;
    setViewing(null);
    if (turnId) requestAnimationFrame(() => document.getElementById(`tutor-turn-${turnId}`)?.scrollIntoView({ block: "start" }));
  }

  async function ask(question: string, circled?: CircleAsk) {
    const q = question.trim() || (circled ? "Explain this." : "");
    if (!q || busy) return;
    setNotice(null);
    // A circle question does not come from the box, so a half-typed one stays.
    if (!circled) setInput("");

    // History: completed answered exchanges only, most recent last.
    const history = turns
      .filter((t) => t.status === "answered")
      .slice(-HISTORY_EXCHANGES)
      .flatMap((t) => [
        { role: "user" as const, content: t.circle ? circleHistoryText(t.question, t.circle.words) : t.question },
        { role: "assistant" as const, content: stripMarks(t.answer) },
      ]);

    // The last answer's marks go; the open page is read as it is now. A circle
    // says what it is about, so it sends no view.
    markup.clear();
    const view = circled ? null : markup.currentView();

    const id = crypto.randomUUID();
    const turnCircle = circled && { words: circled.words, thumbnail: circled.thumbnail };
    setTurns((ts) => [...ts, { id, question: q, answer: "", sources: [], remoteMarks: [], circle: turnCircle, status: "streaming" }]);
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    // What the server needs of a circle; the thumbnail stays here.
    const circle = circled && {
      lessonBlockId: circled.lessonBlockId,
      page: circled.page,
      words: circled.words,
      pageText: circled.pageText,
      image: circled.image,
    };

    // Mark tags are cut out of the streamed answer and each is put in its place.
    const tags = createMarkStream(MARKUP.maxMarks);
    const openPage = circled ?? view;
    const openBlock = openPage && { blockId: openPage.lessonBlockId, page: openPage.page };
    let openAccepted = Boolean(circled);
    let sources: Source[] | null = null;
    let waiting: Mark[] = []; // numbered marks that came before their sources
    let placed = 0;

    function place(mark: Mark) {
      const to = placeMark(mark, { sources: sources ?? [], openBlock, openAccepted });
      if (to.kind === "open") {
        markup.addMark({ ...mark, id: `${id}:${placed++}`, blockId: to.blockId, pages: to.pages });
      } else if (to.kind === "remote") {
        const source = sources!.find((s) => s.n === to.sourceN)!;
        update(id, (t) => ({ remoteMarks: [...t.remoteMarks, { mark, source }] }));
      }
    }

    function receive({ text, marks }: { text: string; marks: Mark[] }) {
      if (text) update(id, (t) => ({ answer: t.answer + text }));
      for (const mark of marks) {
        if (mark.n > 0 && !sources) waiting.push(mark);
        else place(mark);
      }
    }

    try {
      const res = await fetch("/api/tutor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId: course.id, question: q, history, circle, view: view ?? undefined }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        setTurns((ts) => ts.filter((t) => t.id !== id));
        if (!circled) setInput(q);
        setNotice(body.error ?? "The tutor hit a problem. Please try again.");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const e = JSON.parse(line);
          if (e.type === "view") openAccepted ||= e.accepted;
          else if (e.type === "sources") {
            sources = e.sources;
            update(id, () => ({ sources: e.sources }));
            waiting.forEach(place);
            waiting = [];
          } else if (e.type === "delta") receive(tags.push(e.text));
          else if (e.type === "done") update(id, () => ({ status: e.outcome }));
          else if (e.type === "error") {
            receive(tags.end());
            update(id, (t) => ({ status: "error", answer: t.answer || e.message }));
          }
        }
      }
      receive(tags.end());
      update(id, (t) => (t.status === "streaming" ? { status: "answered" } : {}));
    } catch (err) {
      receive(tags.end()); // stopped or cut off: keep any held text that is not a tag
      if ((err as Error).name === "AbortError") update(id, (t) => ({ status: t.answer ? "answered" : "error", answer: t.answer || "Stopped." }));
      else update(id, () => ({ status: "error", answer: "Couldn't reach the tutor. Check your connection and try again." }));
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  // A circle that arrives while an answer is streaming stays pending (not
  // taken) and is sent once, when `busy` turns false and this effect re-runs.
  const sendIncoming = useEffectEvent((c: CircleAsk) => {
    setViewing(null); // show the chat, not an open source document
    if (busy) {
      setNotice(QUEUED_NOTICE);
      return;
    }
    onIncomingHandled?.();
    void ask(c.question, c);
  });
  useEffect(() => {
    if (!incoming) return;
    // Sent just after the effect; the cleanup keeps a re-run from sending twice.
    const timer = setTimeout(() => sendIncoming(incoming));
    return () => clearTimeout(timer);
  }, [incoming, busy]);

  return (
    <div className="flex flex-1 flex-col gap-4 text-gray-900">
      {embedded ? (
        turns.length > 0 && (
          <button
            type="button"
            onClick={() => switchCourse(course.id)}
            className="inline-flex items-center gap-1.5 self-end rounded-lg px-3 py-1.5 text-sm font-semibold text-gray-600 btn-fill-gray-100"
          >
            <RotateCcw size={14} /> New chat
          </button>
        )
      ) : (
      <div className={`${card} flex flex-col gap-3 p-4 sm:flex-row sm:items-center`}>
        <label htmlFor="tutor-course" className="text-sm font-semibold text-gray-700">
          Course
        </label>
        <select
          id="tutor-course"
          value={course.id}
          onChange={(e) => switchCourse(e.target.value)}
          className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary focus:outline-none"
        >
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.courseNumber} {c.title} · {termLabel(c.term)} ({c.lectureCount} lectures)
            </option>
          ))}
        </select>
        {turns.length > 0 && (
          <button
            type="button"
            onClick={() => switchCourse(course.id)}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-gray-600 btn-fill-gray-100"
          >
            <RotateCcw size={14} /> New chat
          </button>
        )}
      </div>
      )}

      {viewing && (
        <SourceViewer
          key={viewing.chunkId}
          chunkId={viewing.chunkId}
          label={viewing.label}
          marks={viewing.marks}
          onClose={closeViewer}
        />
      )}

      <div className={`flex flex-1 flex-col gap-5 ${viewing ? "hidden" : ""}`} aria-live="polite">
        {turns.length === 0 && (
          <div className={`${card} flex flex-col items-center gap-3 px-6 py-10 text-center`}>
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Sparkles size={20} />
            </span>
            <p className="font-serif text-lg font-semibold">
              Ask anything about {course.courseNumber} {course.title}
            </p>
            <p className="max-w-md text-sm text-gray-600">
              For example: &ldquo;Can you explain that idea from lecture 3 again, more slowly?&rdquo; or &ldquo;Why did
              the professor say this approach doesn&apos;t scale?&rdquo;
            </p>
          </div>
        )}

        {turns.map((t) => {
          // One chip for each page of the open lesson that has a mark still on it,
          // and one for each other source with marks.
          const onSlides = new Map(
            (markup.scrollTo ? markup.marks : [])
              .filter((m) => m.id.startsWith(`${t.id}:`) && m.pages)
              .map((m) => [`${m.blockId}:${m.pages![0]}`, m]),
          );
          const elsewhere = new Map(t.remoteMarks.map(({ source }) => [source.n, source]));
          return (
            <div key={t.id} id={`tutor-turn-${t.id}`} className="flex scroll-mt-4 flex-col gap-3">
              <div className="ml-auto flex max-w-[85%] flex-col items-end gap-1.5">
                {t.circle?.thumbnail ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a data URL, nothing to optimise
                  <img
                    src={t.circle.thumbnail}
                    alt="What you circled"
                    className="max-h-40 max-w-full rounded-xl border border-gray-200 bg-white"
                  />
                ) : (
                  t.circle?.words && (
                    <p className="line-clamp-3 border-r-2 border-gray-300 pr-2 text-right text-xs italic text-gray-500">
                      &ldquo;{t.circle.words}&rdquo;
                    </p>
                  )
                )}
                <div className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-gray-900 px-4 py-2.5 text-sm text-white">
                  {t.question}
                </div>
              </div>
              <div className={`${card} max-w-[95%] px-5 py-4 text-gray-900`}>
                {t.answer ? (
                  <div className="tutor-answer text-[15px] leading-relaxed text-gray-900">
                    <ReactMarkdown
                      remarkPlugins={[remarkGfm]}
                      components={{
                        a: ({ href, children }) => {
                          const m = /^#cite-(\d+)$/.exec(href ?? "");
                          if (!m) return <span className="underline">{children}</span>;
                          const key = `${t.id}:${m[1]}`;
                          const source = t.sources.find((s) => s.n === Number(m[1]));
                          if (!source) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => openChip(t.id, source, key)}
                              className="mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/10 px-1.5 align-text-top text-[11px] font-bold text-primary hover:bg-primary/20"
                              aria-label={`Source ${m[1]}`}
                            >
                              {m[1]}
                            </button>
                          );
                        },
                        p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
                        ul: ({ children }) => <ul className="mb-3 list-disc space-y-1 pl-5 last:mb-0">{children}</ul>,
                        ol: ({ children }) => <ol className="mb-3 list-decimal space-y-1 pl-5 last:mb-0">{children}</ol>,
                        code: ({ children }) => (
                          <code className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[13px]">{children}</code>
                        ),
                        pre: ({ children }) => (
                          <pre className="mb-3 overflow-x-auto rounded-lg bg-gray-100 p-3 text-[13px]">{children}</pre>
                        ),
                      }}
                    >
                      {linkCitations(t.answer)}
                    </ReactMarkdown>
                    {t.status === "streaming" && <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-gray-400 align-middle" />}
                  </div>
                ) : (
                  // A finished answer can be empty: one made only of mark tags.
                  t.status === "streaming" && (
                  <p className="flex items-center gap-2 text-sm text-gray-500">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-primary" /> Searching the lectures…
                  </p>
                  )
                )}

                {(onSlides.size > 0 || elsewhere.size > 0) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {[...onSlides].map(([key, m]) => (
                      <button key={key} type="button" onClick={() => markup.scrollTo?.(m)} className={MARK_CHIP}>
                        On slide {m.pages![0]} ↓
                      </button>
                    ))}
                    {[...elsewhere.values()].map((s) => (
                      <button
                        key={s.n}
                        type="button"
                        onClick={() =>
                          setViewing({
                            chunkId: s.id,
                            label: sourceLabel(s),
                            turnId: t.id,
                            marks: t.remoteMarks.filter((r) => r.source.n === s.n).map((r) => r.mark),
                          })
                        }
                        className={MARK_CHIP}
                      >
                        Marked in {s.lectureTitle}
                        {s.place.pageStart !== null && `, slide ${s.place.pageStart}`}
                      </button>
                    ))}
                  </div>
                )}

                {t.sources.length > 0 && (
                  <div className="mt-4 border-t border-gray-100 pt-3">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Sources</p>
                    <ul className="flex flex-col gap-1.5">
                      {t.sources.map((s) => {
                        const key = `${t.id}:${s.n}`;
                        const open = openSource === key;
                        return (
                          <li key={key}>
                            <button
                              type="button"
                              onClick={() => openChip(t.id, s, key)}
                              className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-gray-50 ${open ? "bg-gray-50" : ""}`}
                              aria-expanded={open}
                            >
                              <span className="mt-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                                {s.n}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="inline-flex items-center gap-1 font-semibold text-gray-800">
                                    <BookOpenText size={13} className="text-gray-400" />
                                    {s.lectureTitle}
                                  </span>
                                  {s.chapter && <span className="text-gray-500">· {s.chapter}</span>}
                                  {s.timestamp && (
                                    <span className="inline-flex items-center gap-1 text-gray-500">
                                      <Clock size={12} /> {s.timestamp}
                                    </span>
                                  )}
                                </span>
                                {open && <span className="mt-1.5 block text-[13px] leading-relaxed text-gray-600">&ldquo;{s.snippet}&rdquo;</span>}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      <div className={`sticky bottom-0 -mx-4 ${viewing ? "hidden" : ""} bg-gradient-to-t from-gray-50 via-gray-50 to-transparent px-4 pb-4 pt-6 sm:-mx-6 sm:px-6`}>
        {notice && (
          <p role="alert" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {notice}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
          className={`${card} flex items-end gap-2 p-2 focus-within:border-gray-400`}
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value.slice(0, MAX_CHARS))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                ask(input);
              }
            }}
            rows={2}
            placeholder={`Ask about ${course.courseNumber} ${course.title}…`}
            aria-label="Your question"
            className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent px-2 py-1.5 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none"
          />
          {busy ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-gray-200 text-gray-700 hover:bg-gray-300"
              aria-label="Stop"
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-white btn-fill-primary-dark disabled:opacity-40"
              aria-label="Ask"
            >
              <ArrowUp size={16} />
            </button>
          )}
        </form>
        <p className="mt-1.5 text-center text-[11px] text-gray-400">
          AI answers can be wrong. Check the cited lecture. {input.length > MAX_CHARS * 0.8 && `${input.length}/${MAX_CHARS}`}
        </p>
      </div>
    </div>
  );
}
