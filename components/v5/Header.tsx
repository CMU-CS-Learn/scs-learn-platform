"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BtnRed } from "./ui";
import { ROUTES } from "./links";

type Active = "home" | "courses" | "about" | "none";

export default function Header({ active }: { active: Active }) {
  const [open, setOpen] = useState(false);
  const [stuck, setStuck] = useState(false);
  const home = active === "home";

  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 600);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const supportHref = home ? "#support" : ROUTES.support;
  const eaHref = home ? "#early-access" : ROUTES.earlyAccess;
  const cur = (k: Active) => (active === k ? "page" : undefined);

  return (
    <div className="c-header" style={{ position: "sticky", top: 0, zIndex: 50 }}>
      <header className="hd5" style={{ "--navline": stuck ? "var(--ink-2)" : "var(--black)" } as React.CSSProperties}>
        <div className="wrap hrow">
          <Link className="hlogo" href={ROUTES.home} aria-label="CS Learn home, Carnegie Mellon University Kenneth C. Griffin School of Computer Science">
            <img src="/v5/scs-logo-reverse.png" alt="" />
          </Link>
          <nav className="hnav" aria-label="Main">
            <div className="hlinks">
              <Link className={active === "courses" ? "navlink is-hover" : "navlink"} href={ROUTES.courses} aria-current={cur("courses")}>
                Courses
              </Link>
              <Link className={active === "about" ? "navlink is-hover" : "navlink"} href={ROUTES.about} aria-current={cur("about")}>
                About
              </Link>
              <a className="hsup" href={supportHref}>
                Support CS Learn
              </a>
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
                  <a className="mlink" href={supportHref} onClick={() => setOpen(false)}>
                    Support CS Learn
                  </a>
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
