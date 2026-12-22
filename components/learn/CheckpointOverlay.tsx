"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import RichText from "@/components/quiz/RichText";
import type { CheckpointQuestion } from "@/lib/lesson/checkpoints";
import { CheckIcon } from "@/components/learn/icons";

type Answer = { wrong: number[]; result: "correct" | "revealed" | null };

const ADVANCE_MS = 1100;
const RESUME_SECONDS = 4;

/**
 * In-video practice: when the lecture reaches a checkpoint, the frame dims and
 * blurs and a question card rises over it, one question at a time. A right
 * answer moves on by itself; after the last one the video resumes after a
 * short countdown. Ungraded, unlimited tries, nothing saved.
 * Keys: 1-9 pick a choice, Enter goes on, Esc skips.
 */
export default function CheckpointOverlay({
  label,
  covers,
  questions,
  onContinue,
  onSkip,
  onRewatch,
}: {
  /** e.g. "Quick check 2 of 5". */
  label: string;
  covers: string[];
  questions: CheckpointQuestion[];
  /** Finished: mark done and resume. */
  onContinue: () => void;
  /** Close without finishing; resume. */
  onSkip: () => void;
  /** Replay the part these questions cover. */
  onRewatch: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Answer[]>(() => questions.map(() => ({ wrong: [], result: null })));
  const [shake, setShake] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [countdown, setCountdown] = useState(RESUME_SECONDS);
  const cardRef = useRef<HTMLDivElement>(null);
  const total = questions.length;
  const finished = index >= total;
  const question = finished ? null : questions[index]!;
  const answer = finished ? null : answers[index]!;

  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
  }, [index]);

  // A right answer moves on by itself.
  useEffect(() => {
    if (answer?.result !== "correct") return;
    const t = setTimeout(() => setIndex((i) => i + 1), ADVANCE_MS);
    return () => clearTimeout(t);
  }, [answer?.result, index]);

  // Done: count down, then back to the video (unless the learner holds it).
  useEffect(() => {
    if (!finished || paused) return;
    if (countdown <= 0) {
      onContinue();
      return;
    }
    const t = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [finished, paused, countdown, onContinue]);

  const pick = useCallback(
    (choice: number) => {
      if (!question || !answer || answer.result || answer.wrong.includes(choice)) return;
      const next: Answer =
        choice === question.answerIndex
          ? { ...answer, result: "correct" }
          : {
              wrong: [...answer.wrong, choice],
              result: answer.wrong.length + 1 >= question.choices.length - 1 ? "revealed" : null,
            };
      if (choice !== question.answerIndex) {
        setShake(choice);
        setTimeout(() => setShake(null), 400);
      }
      setAnswers((prev) => prev.map((a, k) => (k === index ? next : a)));
    },
    [question, answer, index]
  );

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onSkip();
    } else if (/^[1-9]$/.test(event.key) && question) {
      const choice = Number(event.key) - 1;
      if (choice < question.choices.length) pick(choice);
    } else if (event.key === "Enter" && event.target === cardRef.current) {
      if (finished) onContinue();
      else if (answer?.result) setIndex((i) => i + 1);
    }
  };

  const firstTry = answers.filter((a) => a.result === "correct" && a.wrong.length === 0).length;

  return (
    <div className="lx cp-ov" onKeyDown={onKeyDown}>
      <div
        ref={cardRef}
        className="cp-card"
        role="dialog"
        aria-label={`${label}: check your understanding`}
        tabIndex={-1}
      >
        <div className="cp-head">
          <span className="eb">{label}</span>
          <span className="cp-dots" aria-hidden>
            {questions.map((_, k) => (
              <i key={k} className={k === index ? "cur" : answers[k]!.result ? "done" : ""} />
            ))}
          </span>
          {!finished && (
            <button type="button" className="lk2" onClick={onSkip}>
              Skip for now
            </button>
          )}
        </div>

        <div className="cp-main">
        <div className="cp-inner">
        {question && answer ? (
          <div key={index} className="cp-body">
            {covers.length > 0 && index === 0 && <p className="meta">On {covers.join(" · ")}</p>}
            <div className="cp-q">
              <RichText>{question.prompt}</RichText>
            </div>
            <ul className="cp-opts" aria-label="Choices">
              {question.choices.map((choice, k) => {
                const isAnswer = answer.result !== null && k === question.answerIndex;
                const isWrong = answer.wrong.includes(k);
                const state = isAnswer ? "ok" : isWrong ? "no" : answer.result ? "dim" : "";
                return (
                  <li key={k}>
                    <button
                      type="button"
                      className={`cp-opt ${state}${shake === k ? " shake" : ""}`}
                      aria-disabled={answer.result !== null || isWrong}
                      onClick={() => pick(k)}
                    >
                      <kbd aria-hidden>{isAnswer ? <CheckIcon size={13} /> : k + 1}</kbd>
                      <span className="txt">
                        <RichText>{choice}</RichText>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="cp-fb" aria-live="polite">
              {answer.result === "correct" && (
                <span className="cp-good">
                  <CheckIcon /> {answer.wrong.length === 0 ? "Correct" : "Got it"}
                </span>
              )}
              {answer.result === "revealed" && (
                <>
                  <span>Here&rsquo;s the answer.</span>
                  <button type="button" className="btn-sec cp-small" onClick={() => setIndex((i) => i + 1)}>
                    {index === total - 1 ? "Finish" : "Next question"}
                  </button>
                </>
              )}
              {answer.result === null && (
                <>
                  <span className="meta">{answer.wrong.length > 0 ? "Not quite. Try another." : "Practice only, not graded."}</span>
                  <button
                    type="button"
                    className="lk2"
                    onClick={() => setAnswers((prev) => prev.map((a, k) => (k === index ? { ...a, result: "revealed" } : a)))}
                  >
                    Show answer
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="cp-body">
            <p className="cp-q" style={{ margin: 0 }}>
              {firstTry === total ? "Nice, all right on the first try." : `${firstTry} of ${total} on the first try.`}
            </p>
            <div className="cp-resume">
              {!paused && (
                <div className="cp-bar" aria-hidden>
                  <i style={{ animationDuration: `${RESUME_SECONDS}s` }} />
                </div>
              )}
              <p className="meta" aria-live="polite">
                {paused ? "Paused here." : `Back to the lecture in ${countdown}…`}
              </p>
            </div>
            <div className="cp-acts">
              <button type="button" className="btn-red" onClick={onContinue}>
                <span className="bi">
                  <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden>
                    <path d="M8 5v14l11-7z" fill="currentColor" />
                  </svg>
                </span>
                <span className="bt">Keep watching</span>
              </button>
              <button type="button" className="lk2" onClick={onRewatch}>
                Rewatch this part
              </button>
              {!paused && (
                <button type="button" className="lk2" onClick={() => setPaused(true)}>
                  Stay here
                </button>
              )}
            </div>
          </div>
        )}
        </div>
        </div>
      </div>
    </div>
  );
}
