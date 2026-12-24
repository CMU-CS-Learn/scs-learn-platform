"use client";

import { useEffect, useState } from "react";
import EmailSignupForm from "@/components/landing/EmailSignupForm";
import { ArrowUpRight, BtnRed } from "./ui";
import { ROUTES } from "./links";

/** Hero CTAs: the first red button opens the real email signup in place, and Browse courses goes to the catalog.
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

  const browse = <BtnRed href={ROUTES.courses}>Browse courses</BtnRed>;
  if (open) {
    return (
      <>
        <div className="rise" style={{ marginTop: 28, width: "100%", display: "flex", justifyContent: "center" }}>
          <EmailSignupForm buttonLabel="Get Early Access" source="landing-v5" tone="dark" className="text-left" />
        </div>
        <div className="h41-ctas">{browse}</div>
      </>
    );
  }
  return (
    <div className="h41-ctas rise d3">
      <button type="button" className="btn-red" style={{ cursor: "pointer", font: "inherit", fontWeight: 700 }} onClick={() => setOpen(true)}>
        <span className="bi">
          <ArrowUpRight />
        </span>
        <span className="bt">Get Early Access</span>
      </button>
      {browse}
    </div>
  );
}
