"use client";

import Link from "next/link";
import { useState } from "react";
import { BtnRed } from "./ui";
import { ROUTES } from "./links";

type Active = "home" | "courses" | "about" | "support" | "none";

export default function Header({ active }: { active: Active }) {
  const [open, setOpen] = useState(false);
  const home = active === "home";

  const eaHref = home ? "#early-access" : ROUTES.earlyAccess;
  const cur = (k: Active) => (active === k ? "page" : undefined);

  return (
    <div className="c-header" style={{ position: "sticky", top: 0, zIndex: 50 }}>
      <header className="hd5">
        <div className="wrap hrow">
          <Link className="hlogo" href={ROUTES.home} aria-label="CS Learn home, Carnegie Mellon University Kenneth C. Griffin School of Computer Science">
            {/* Skinny CMU unitmark: about 219px wide at 38px tall, above the 150px brand minimum. */}
            <img src="/scs-2026-skinny-cmu.svg" alt="" />
          </Link>
          <nav className="hnav" aria-label="Main">
            <div className="hlinks">
              <Link className={active === "courses" ? "navlink is-hover" : "navlink"} href={ROUTES.courses} aria-current={cur("courses")}>
                Courses
              </Link>
              <Link className={active === "about" ? "navlink is-hover" : "navlink"} href={ROUTES.about} aria-current={cur("about")}>
                About
              </Link>
              <Link className="hsup" href={ROUTES.support} aria-current={cur("support")}>
                Support CS Learn
              </Link>
            </div>
            <BtnRed href={eaHref} className="hd">
              Get Early Access
            </BtnRed>
          </nav>
          <button className="hmenu" type="button" aria-label="Menu" aria-expanded={open} aria-controls="mnav" onClick={() => setOpen(!open)}>
            {open ? (
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            ) : (
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            )}
          </button>
        </div>
        {open && (
          <div id="mnav" className="mpanel">
            <div className="wrap">
              <ul className="mlist">
                <li>
                  <Link className={active === "courses" ? "mlink on" : "mlink"} href={ROUTES.courses} onClick={() => setOpen(false)}>
                    Courses
                  </Link>
                </li>
                <li>
                  <Link className={active === "about" ? "mlink on" : "mlink"} href={ROUTES.about} onClick={() => setOpen(false)}>
                    About
                  </Link>
                </li>
                <li>
                  <Link className={active === "support" ? "mlink on" : "mlink"} href={ROUTES.support} onClick={() => setOpen(false)}>
                    Support CS Learn
                  </Link>
                </li>
              </ul>
              <BtnRed href={eaHref}>Get Early Access</BtnRed>
            </div>
          </div>
        )}
      </header>
    </div>
  );
}
