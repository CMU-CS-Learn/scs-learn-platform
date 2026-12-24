import type { Metadata } from "next";
import "@/components/v5/v5.css";
import Skip from "@/components/v5/Skip";
import SupportPage from "@/components/v5/SupportPage";

export const metadata: Metadata = { title: "Support CS Learn" };

export default function Page() {
  return (
    <>
      <Skip />
      <SupportPage />
    </>
  );
}
