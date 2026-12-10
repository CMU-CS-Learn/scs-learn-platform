import type { Metadata } from "next";
import "@/components/v5/v5.css";
import Skip from "@/components/v5/Skip";
import CoursePage from "@/components/v5/CoursePage";

export const metadata: Metadata = { title: "15-110 Principles of Computing" };

export default function Page() {
  return (
    <>
      <Skip />
      <CoursePage />
    </>
  );
}
