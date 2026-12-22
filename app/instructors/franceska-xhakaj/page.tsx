import type { Metadata } from "next";
import "@/components/v5/v5.css";
import Skip from "@/components/v5/Skip";
import InstructorPage from "@/components/v5/InstructorPage";

export const metadata: Metadata = { title: "Franceska Xhakaj" };

export default function Page() {
  return (
    <>
      <Skip />
      <InstructorPage />
    </>
  );
}
