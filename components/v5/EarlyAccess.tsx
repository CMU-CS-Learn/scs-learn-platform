"use client";

import { useEffect, useState } from "react";
import EmailSignupForm from "@/components/landing/EmailSignupForm";
import { ArrowUpRight } from "./ui";

/** Hero CTA: the red button opens the real email signup in place.
    Arriving from another page via /#early-access opens it straight away. */
export default function EarlyAccess() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const check = () => {
      if (window.location.hash === "#early-access") setOpen(true);
    };
    check();
    window.addEventListener("hashchange", check);
    return () => window.removeEventListener("hashchange", check);
  }, []);

  if (open) {
    return (
      <div className="rise" style={{ marginTop: 28, width: "100%", display: "flex", justifyContent: "center" }}>
        <EmailSignupForm buttonLabel="Get Early Access" source="landing-v5" tone="dark" className="text-left" />
      </div>
    );
  }
  return (
    <button type="button" className="btn-red rise d3" style={{ marginTop: 28, cursor: "pointer", font: "inherit", fontWeight: 700 }} onClick={() => setOpen(true)}>
      <span className="bi">
        <ArrowUpRight />
      </span>
      <span className="bt">Get Early Access</span>
    </button>
  );
}
