import type { Metadata } from "next";
import "@/components/v5/v5.css";
import Skip from "@/components/v5/Skip";
import Header from "@/components/v5/Header";
import Footer from "@/components/v5/Footer";
import SupportSection from "@/components/v5/SupportSection";

export const metadata: Metadata = { title: "Support CS Learn" };

export default function Page() {
  return (
    <>
      <Skip />
      <div className="v5 p-home">
        <div className="v41" style={{ fontFamily: "var(--font-sans)", color: "var(--black)", background: "var(--white)" }}>
          <Header active="support" />
          <main id="main-content">
            <SupportSection />
          </main>
          <Footer />
        </div>
      </div>
    </>
  );
}
