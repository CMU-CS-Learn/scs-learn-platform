import TutorSidebar from "@/components/tutor/TutorSidebar";
import { listTutorCourses } from "@/lib/tutor/server";

// Adds the AI tutor button to every student page of a course whose material
// has been loaded into the tutor (matched by platform course code). Courses
// without tutor material, or a server without the tutor configured, show nothing.
export default async function StudentCourseLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ courseCode: string }>;
}) {
  const { courseCode } = await params;
  let tutorCourse = null;
  try {
    tutorCourse = (await listTutorCourses()).find((c) => c.code === decodeURIComponent(courseCode)) ?? null;
  } catch {
    tutorCourse = null;
  }
  return (
    <>
      {children}
      {tutorCourse && <TutorSidebar course={tutorCourse} />}
    </>
  );
}
