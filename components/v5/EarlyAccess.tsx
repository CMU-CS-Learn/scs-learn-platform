"use client";

import { useEffect, useState } from "react";
import EmailSignupForm from "@/components/landing/EmailSignupForm";
import { ArrowUpRight, BtnSecondary } from "./ui";
import { ROUTES } from "./links";

/** Hero buttons: the red one opens the real email signup in place, and Browse courses goes to the catalog.
    Arriving from another page via /#early-access opens the signup straight away. */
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
      <>
        <div className="hform rise">
          <EmailSignupForm buttonLabel="Get Early Access" source="landing-v6" tone="dark" />
        </div>
        <div className="hcta">
          <BtnSecondary href={ROUTES.courses}>Browse courses</BtnSecondary>
        </div>
      </>
    );
  }
  return (
    <div className="hcta rise d3">
      <button type="button" className="btn-red" style={{ cursor: "pointer", font: "inherit", fontWeight: 700 }} onClick={() => setOpen(true)}>
        <span className="bi">
          <ArrowUpRight />
        </span>
        <span className="bt">Get Early Access</span>
      </button>
      <BtnSecondary href={ROUTES.courses}>Browse courses</BtnSecondary>
    </div>
  );
}
