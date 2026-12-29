"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { getGradingEngineForEditor, setGradingEngineForEditor, type GradingEngineChoice } from "@/lib/instructor/data/programming";

/**
 * Course-wide switch for what grades programming submissions (Test run and
 * students' Submit): the dummy engine, a local Tango for development, or
 * (once connected) the course's Autolab.
 */
export default function GradingEngineSwitch({ courseCode }: { courseCode: string }) {
  const [choice, setChoice] = useState<GradingEngineChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();

  useEffect(() => {
    getGradingEngineForEditor(courseCode)
      .then(setChoice)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Couldn't load the grading engine."));
  }, [courseCode]);

  const select = (name: GradingEngineChoice["effective"]) => {
    setError(null);
    startSaving(async () => {
      try {
        setChoice(await setGradingEngineForEditor(courseCode, name));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't switch the grading engine.");
      }
    });
  };

  if (!choice) {
    return error ? <p className="text-xs text-red-600">{error}</p> : null;
  }
  const active = choice.options.find((o) => o.name === choice.effective);
  return (
    <div className="flex flex-col gap-1.5 mb-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs text-gray-500">Grading engine (whole course)</span>
        <div role="radiogroup" aria-label="Grading engine" className="inline-flex border border-gray-300">
          {choice.options.map((option) => {
            const on = option.name === choice.effective;
            return (
              <button
                key={option.name}
                type="button"
                role="radio"
                aria-checked={on}
                title={option.description}
                disabled={!option.available || saving || !choice.canSave}
                onClick={() => !on && select(option.name)}
                className={`text-xs px-2.5 py-1 border-l first:border-l-0 border-gray-300 disabled:cursor-not-allowed ${
                  on ? "bg-gray-900 text-white" : option.available ? "text-gray-700 hover:bg-gray-50" : "text-gray-400"
                }`}
              >
                {option.label}
                {!option.available && " (soon)"}
              </button>
            );
          })}
        </div>
        {saving && <Loader2 size={13} className="animate-spin text-gray-400" />}
      </div>
      <p className="text-xs text-gray-500">
        {active?.description}
        {choice.selected === null && ` (Server default${choice.serverDefault !== "dummy" ? ` from GRADING_ENGINE` : ""}.)`}
        {!choice.canSave && " Run supabase/migrations/add-course-grading-engine.sql to switch it per course."}
      </p>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
