import type { Metadata } from "next";
import AppHeader from "@/components/app/AppHeader";
import TutorChat from "@/components/tutor/TutorChat";
import { card, eyebrow, pageTitle } from "@/components/app/ui";
import { listTutorCourses, TutorNotConfiguredError, type TutorCourse } from "@/lib/tutor/server";

export const metadata: Metadata = { title: "AI Tutor" };

export default async function TutorPage({ searchParams }: { searchParams: Promise<{ course?: string }> }) {
  const { course: requested } = await searchParams;

  let courses: TutorCourse[] = [];
  let problem: string | null = null;
  try {
    courses = await listTutorCourses();
    if (courses.length === 0) problem = "No course material has been loaded into the tutor yet.";
  } catch (err) {
    problem =
      err instanceof TutorNotConfiguredError
        ? "The tutor isn't configured on this server yet (missing Supabase service key)."
        : "The tutor couldn't load its courses. Please try again later.";
    if (!(err instanceof TutorNotConfiguredError)) console.error("tutor courses failed", err);
  }

  const initialCourseId = courses.find((c) => c.code === requested || c.id === requested)?.id ?? courses[0]?.id ?? null;

  return (
    <main className="flex min-h-screen flex-col bg-gray-50 text-black">
      <AppHeader mode="learning" backHref="/student" backLabel="My learning" />
      <section className="border-b border-gray-200 bg-white">
        <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
          <p className={`${eyebrow} mb-1.5`}>AI Tutor · Prototype</p>
          <h1 className={pageTitle}>Ask about your lectures</h1>
          <p className="mt-2 max-w-2xl text-sm text-gray-600">
            Answers come only from the course&apos;s own lecture recordings, with links to the lecture and timestamp they
            came from. The tutor explains concepts; it won&apos;t give quiz answers or write graded code.
          </p>
        </div>
      </section>

      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 py-6 sm:px-6">
        {problem ? (
          <div className={`${card} p-6 text-sm text-gray-700`}>{problem}</div>
        ) : (
          <TutorChat courses={courses} initialCourseId={initialCourseId!} />
        )}
      </div>
    </main>
  );
}
