"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { CheckpointQuestion, VideoCheckpoint } from "@/lib/lesson/checkpoints";

/** "1:05:30", "5:30" or "330" -> seconds; null when it isn't a time. */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length === 0 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

export function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

type DraftQuestion = { prompt: string; choices: string[]; answerIndex: number };
type Draft = { start: string; end: string; title: string; questions: DraftQuestion[] };

function toDraft(checkpoints: VideoCheckpoint[]): Draft[] {
  return checkpoints.map((c) => ({
    start: formatTime(c.startSec),
    end: formatTime(c.endSec),
    title: c.title,
    questions: c.questions.map((q) => ({ prompt: q.prompt, choices: [...q.choices], answerIndex: q.answerIndex })),
  }));
}

/** The checkpoints a draft describes, or the problems that stop it from saving. */
function fromDraft(drafts: Draft[]): { checkpoints: VideoCheckpoint[]; problems: string[] } {
  const problems: string[] = [];
  const checkpoints = drafts.map((d, i) => {
    const label = `Segment ${i + 1}`;
    const startSec = parseTime(d.start);
    const endSec = parseTime(d.end);
    if (startSec === null || endSec === null) problems.push(`${label}: times must look like 5:30 or 1:05:30.`);
    else if (endSec <= startSec) problems.push(`${label}: the end must come after the start.`);
    if (!d.title.trim()) problems.push(`${label}: give it a title.`);
    const questions: CheckpointQuestion[] = d.questions.map((q, j) => {
      const qLabel = `${label}, question ${j + 1}`;
      const choices = q.choices.map((c) => c.trim());
      if (!q.prompt.trim()) problems.push(`${qLabel}: write the question.`);
      if (choices.filter(Boolean).length < 2 || choices.some((c) => !c)) problems.push(`${qLabel}: needs at least two choices, none empty.`);
      return { prompt: q.prompt.trim(), choices, answerIndex: Math.min(q.answerIndex, choices.length - 1) };
    });
    return { startSec: startSec ?? 0, endSec: endSec ?? 0, title: d.title.trim(), questions };
  });
  return { checkpoints: checkpoints.sort((a, b) => a.startSec - b.startSec), problems };
}

const inputClass = "border border-gray-300 px-2 py-1 text-sm bg-white outline-none focus:border-primary/60";

/**
 * Edits a video's checkpoints: the segments it's split into (chapters) and the
 * multiple-choice questions it pauses for at the end of a segment. Times are
 * positions in the YouTube video.
 */
export default function CheckpointEditor({
  checkpoints,
  defaultStartSec,
  onSave,
}: {
  checkpoints: VideoCheckpoint[];
  /** Where a first segment starts when there are none (a clip's start). */
  defaultStartSec: number;
  onSave: (checkpoints: VideoCheckpoint[]) => Promise<void>;
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() => toDraft(checkpoints));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const { checkpoints: parsed, problems } = fromDraft(drafts);

  const change = (update: (prev: Draft[]) => Draft[]) => {
    setDrafts(update);
    setDirty(true);
    setMessage(null);
  };
  const editSegment = (i: number, patch: Partial<Draft>) => change((prev) => prev.map((d, k) => (k === i ? { ...d, ...patch } : d)));
  const editQuestion = (i: number, j: number, patch: Partial<DraftQuestion>) =>
    change((prev) => prev.map((d, k) => (k === i ? { ...d, questions: d.questions.map((q, m) => (m === j ? { ...q, ...patch } : q)) } : d)));

  const addSegment = () =>
    change((prev) => {
      const lastEnd = prev.length ? parseTime(prev[prev.length - 1]!.end) : null;
      const start = lastEnd ?? defaultStartSec;
      return [...prev, { start: formatTime(start), end: formatTime(start + 300), title: "", questions: [] }];
    });

  const save = async () => {
    setSaving(true);
    try {
      await onSave(parsed);
      setDrafts(toDraft(parsed));
      setDirty(false);
      setMessage({ kind: "ok", text: "Saved" });
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "Couldn't save the checkpoints." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p className="text-sm font-semibold">Checkpoints</p>
        <p className="text-xs text-gray-500">
          The video is split into segments. When a segment has questions, the video pauses at its end and asks them
          (ungraded, unlimited tries). Times are positions in the YouTube video. Questions support Markdown.
        </p>
      </div>

      {drafts.length === 0 && <p className="text-sm text-gray-500">No checkpoints: the video plays straight through.</p>}

      {drafts.map((d, i) => (
        <div key={i} className="border border-gray-200 p-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-gray-500 w-20">Segment {i + 1}</span>
            <input aria-label={`Segment ${i + 1} title`} placeholder="Title" value={d.title} onChange={(e) => editSegment(i, { title: e.target.value })} className={`${inputClass} flex-1 min-w-[12rem]`} />
            <input aria-label={`Segment ${i + 1} start`} value={d.start} onChange={(e) => editSegment(i, { start: e.target.value })} className={`${inputClass} w-20`} />
            <span className="text-gray-400">–</span>
            <input aria-label={`Segment ${i + 1} end`} value={d.end} onChange={(e) => editSegment(i, { end: e.target.value })} className={`${inputClass} w-20`} />
            <button type="button" aria-label={`Delete segment ${i + 1}`} className="text-gray-500 hover:text-red-600 p-1" onClick={() => change((prev) => prev.filter((_, k) => k !== i))}>
              <Trash2 size={15} />
            </button>
          </div>

          {d.questions.map((q, j) => (
            <div key={j} className="ml-4 border-l-2 border-amber-300 pl-3 flex flex-col gap-1.5">
              <div className="flex items-start gap-2">
                <textarea
                  aria-label={`Segment ${i + 1}, question ${j + 1}`}
                  placeholder="Question"
                  rows={2}
                  value={q.prompt}
                  onChange={(e) => editQuestion(i, j, { prompt: e.target.value })}
                  className={`${inputClass} flex-1 font-mono text-[13px]`}
                />
                <button
                  type="button"
                  aria-label={`Delete question ${j + 1}`}
                  className="text-gray-500 hover:text-red-600 p-1"
                  onClick={() => change((prev) => prev.map((s, k) => (k === i ? { ...s, questions: s.questions.filter((_, m) => m !== j) } : s)))}
                >
                  <Trash2 size={15} />
                </button>
              </div>
              {q.choices.map((choice, c) => (
                <div key={c} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`answer-${i}-${j}`}
                    checked={q.answerIndex === c}
                    onChange={() => editQuestion(i, j, { answerIndex: c })}
                    aria-label={`Choice ${c + 1} is correct`}
                    title="Correct answer"
                  />
                  <input
                    aria-label={`Choice ${c + 1}`}
                    placeholder={`Choice ${c + 1}`}
                    value={choice}
                    onChange={(e) => editQuestion(i, j, { choices: q.choices.map((x, n) => (n === c ? e.target.value : x)) })}
                    className={`${inputClass} flex-1`}
                  />
                  {q.choices.length > 2 && (
                    <button
                      type="button"
                      aria-label={`Delete choice ${c + 1}`}
                      className="text-gray-400 hover:text-red-600 p-1"
                      onClick={() =>
                        editQuestion(i, j, {
                          choices: q.choices.filter((_, n) => n !== c),
                          answerIndex: q.answerIndex === c ? 0 : q.answerIndex > c ? q.answerIndex - 1 : q.answerIndex,
                        })
                      }
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
              <button type="button" className="self-start text-xs text-gray-600 underline" onClick={() => editQuestion(i, j, { choices: [...q.choices, ""] })}>
                Add choice
              </button>
            </div>
          ))}

          <button
            type="button"
            className="self-start ml-4 inline-flex items-center gap-1 text-xs text-gray-700 underline"
            onClick={() => change((prev) => prev.map((s, k) => (k === i ? { ...s, questions: [...s.questions, { prompt: "", choices: ["", ""], answerIndex: 0 }] } : s)))}
          >
            <Plus size={12} /> Add question
          </button>
        </div>
      ))}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={addSegment} className="inline-flex items-center gap-1 text-sm border border-gray-300 px-3 py-1.5 hover:bg-gray-50">
          <Plus size={14} /> Add segment
        </button>
        <button
          type="button"
          onClick={() => void save()}
          disabled={!dirty || saving || problems.length > 0}
          className="text-sm bg-primary text-white px-3 py-1.5 disabled:opacity-40"
        >
          {saving ? "Saving…" : "Save checkpoints"}
        </button>
        {message && <span className={`text-sm ${message.kind === "ok" ? "text-green-700" : "text-red-600"}`}>{message.text}</span>}
      </div>
      {dirty && problems.length > 0 && (
        <ul className="text-xs text-red-600 list-disc pl-5">
          {problems.slice(0, 6).map((p) => (
            <li key={p}>{p}</li>
          ))}
          {problems.length > 6 && <li>and {problems.length - 6} more</li>}
        </ul>
      )}
    </div>
  );
}
