import type { Metadata } from "next";
import "@/components/v5/v5.css";
import Skip from "@/components/v5/Skip";
import AboutPage from "@/components/v5/AboutPage";

export const metadata: Metadata = { title: "About" };

export default function Page() {
  return (
    <>
      <Skip />
      <AboutPage />
    </>
  );
}
