import { dummyEngine } from "@/lib/programming/engines/dummy";
import { tangoEngine } from "@/lib/programming/engines/tango";
import type { GradingEngine } from "@/lib/programming/types";
import { createServiceClient } from "@/lib/supabase/service";

export type EngineName = "dummy" | "tango" | "autolab";

/** The engines a course can choose, in the order the switch shows them. */
export const ENGINE_OPTIONS: { name: EngineName; label: string; description: string; available: boolean }[] = [
  { name: "dummy", label: "Dummy", description: "Runs nothing; repeatable made-up scores.", available: true },
  { name: "tango", label: "Local Tango (dev)", description: "Grades for real through a Tango server on this machine (~/tango-local/start.sh).", available: true },
  { name: "autolab", label: "Autolab", description: "The course's Autolab. Not connected yet.", available: false },
];

const isEngineName = (value: unknown): value is EngineName => ENGINE_OPTIONS.some((o) => o.name === value);

/** The server-wide default: GRADING_ENGINE, else dummy. */
export function defaultEngineName(): EngineName {
  const fromEnv = process.env.GRADING_ENGINE?.trim();
  return isEngineName(fromEnv) ? fromEnv : "dummy";
}

/**
 * The engine a course chose (courses.grading_engine), or null for the default.
 * Null too while supabase/migrations/add-course-grading-engine.sql hasn't run.
 */
export async function courseEngineName(courseId: string): Promise<EngineName | null> {
  const { data, error } = await createServiceClient().from("courses").select("grading_engine").eq("id", courseId).maybeSingle();
  if (error) return null;
  const value = (data as { grading_engine?: unknown } | null)?.grading_engine;
  return isEngineName(value) ? value : null;
}

/** A grading engine by name (default: the server default). */
export function getGradingEngine(name: EngineName = defaultEngineName()): { name: EngineName; engine: GradingEngine } {
  switch (name) {
    case "dummy":
      return { name, engine: dummyEngine };
    case "tango":
      return { name, engine: tangoEngine };
    case "autolab":
      throw new Error("Autolab grading isn't connected yet. Switch this course to Dummy or Local Tango in the Submit tab.");
  }
}
