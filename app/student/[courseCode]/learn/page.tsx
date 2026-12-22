import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import "@/components/learn/learn.css";
import StudentCourseClient from "@/components/student/StudentCourseClient";
import { getPreviewCourse, getStudentCourse } from "@/lib/student/data/course";
import { getSessionUser } from "@/lib/auth/session";
import AppHeader from "@/components/app/AppHeader";

/** Signed out, the top bar offers Sign in as a link, so the page keeps one red action. */
function PreviewHeader({ signInHref }: { signInHref: string }) {
  return (
    <header className="lx-bar">
      <Link href="/" className="lx-brand">
        <Image src="/brand/cs-learn-icon-red.png" alt="" width={28} height={28} />
        CS Learn
      </Link>
      <Link href={signInHref} className="lk2">
        Sign in
      </Link>
    </header>
  );
}

export default async function StudentCoursePage({
  params,
  searchParams,
}: {
  params: Promise<{ courseCode: string }>;
  searchParams: Promise<{ lesson?: string }>;
}) {
  const { courseCode } = await params;
  const { lesson } = await searchParams;

  if (!(await getSessionUser())) {
    const preview = await getPreviewCourse(courseCode);
    if (!preview) notFound();
    const here = `/student/${courseCode}/learn${lesson ? `?lesson=${encodeURIComponent(lesson)}` : ""}`;
    return (
      <StudentCourseClient
        course={preview.course}
        initialLessonId={lesson}
        preview={{ lessonId: preview.previewLessonId, lessonCode: preview.previewLessonCode }}
        header={<PreviewHeader signInHref={`/login?next=${encodeURIComponent(here)}`} />}
      />
    );
  }

  const course = await getStudentCourse(courseCode);
  if (!course) notFound();

  return <StudentCourseClient course={course} initialLessonId={lesson} header={<AppHeader mode="learning" />} />;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ courseCode: string }>;
}): Promise<Metadata> {
  const { courseCode } = await params;
  return { title: `Learn ${courseCode}` };
}
