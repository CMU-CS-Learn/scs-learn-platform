"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BtnRed } from "./ui";
import { ROUTES } from "./links";
import HeaderLogo from "./HeaderLogo";

type Active = "home" | "courses" | "about" | "support" | "none";

export default function Header({ active }: { active: Active }) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  // On the landing page CS Learn shows in the bar only after the big hero title has scrolled away.
  const [named, setNamed] = useState(active !== "home");
  const was = useRef(false);
  const home = active === "home";

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      was.current = was.current ? y > 8 : y > 24;
      setScrolled(was.current);
      const title = document.getElementById("hero-title");
      setNamed(title ? title.getBoundingClientRect().bottom < 56 : true);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  const eaHref = home ? "#early-access" : ROUTES.earlyAccess;
  const cur = (k: Active) => (active === k ? "page" : undefined);

  return (
    <div className="c-header" style={{ position: "sticky", top: 0, zIndex: 50 }}>
      <header className={`hd6 ${scrolled ? "is-s" : "is-top"}${named ? " has-n" : ""}`}>
        <div className="wrap hrow">
          <HeaderLogo />
          <Link className="csn" href={ROUTES.home}>
            CS Learn
          </Link>
          <nav className="hnav" aria-label="Main">
            <div className="hlinks">
              <Link className={active === "courses" ? "navlink is-hover" : "navlink"} href={ROUTES.courses} aria-current={cur("courses")}>
                Courses
              </Link>
              <Link className={active === "about" ? "navlink is-hover" : "navlink"} href={ROUTES.about} aria-current={cur("about")}>
                About
              </Link>
              <Link className={active === "support" ? "navlink is-hover" : "navlink"} href={ROUTES.support} aria-current={cur("support")}>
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
