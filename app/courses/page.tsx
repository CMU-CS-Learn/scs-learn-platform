import type { Metadata } from "next";
import "@/components/v5/v5.css";
import Skip from "@/components/v5/Skip";
import CatalogPage from "@/components/v5/CatalogPage";

export const metadata: Metadata = { title: "Find a course" };

export default function Page() {
  return (
    <>
      <Skip />
      <CatalogPage />
    </>
  );
}
