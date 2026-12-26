import { CircleProvider } from "@/components/tutor/CircleContext";
import { MarkupProvider } from "@/components/tutor/MarkupContext";
import TutorSidebar from "@/components/tutor/TutorSidebar";
import { listTutorCourses } from "@/lib/tutor/server";

// Adds the AI tutor button to every student page of a course whose material
// has been loaded into the tutor: matched by tutor code, or by the platform
// course the tutor course is linked to (newest term first, as listed).
// Courses without tutor material, or a server without the tutor configured,
// show nothing.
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
    const code = decodeURIComponent(courseCode);
    tutorCourse = (await listTutorCourses()).find((c) => c.code === code || c.platformCourseCode === code) ?? null;
  } catch {
    tutorCourse = null;
  }
  const onPage = Boolean(tutorCourse?.platformCourseCode);
  return (
    <CircleProvider enabled={onPage}>
      <MarkupProvider enabled={onPage}>
        {children}
        {tutorCourse && <TutorSidebar course={tutorCourse} />}
      </MarkupProvider>
    </CircleProvider>
  );
}
