import type { Metadata } from "next";
import "@/components/learn/learn.css";
import AppHeader from "@/components/app/AppHeader";
import MyLearning from "@/components/learn/MyLearning";
import { listStudentCourses } from "@/lib/student/data/course";
import { getLaunchingUser } from "@/lib/lti/config";

export default async function StudentDashboardPage() {
  const [courses, learner] = await Promise.all([listStudentCourses(), getLaunchingUser()]);
  const firstName = learner.name.split(" ")[0] || "there";

  return (
    <div className="lx" style={{ minHeight: "100vh", background: "var(--white)" }}>
      <AppHeader mode="learning" />
      <MyLearning firstName={firstName} courses={courses} />
    </div>
  );
}

export const metadata: Metadata = { title: "My learning" };
