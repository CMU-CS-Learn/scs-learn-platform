"use client";

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import Link from "next/link";
import { ROUTES } from "./links";

// How far the page travels while the hanging mark eases into the skinny mark.
const SCROLL_RANGE = 220;

/**
 * CMU brand rule: the full "Carnegie Mellon University" logo sits top left on every page.
 * The full Griffin School mark hangs out of the bar at the top of the page and eases into
 * the skinny mark as the page scrolls (same pattern as components/landing/NavLogo.tsx).
 * While the mobile menu is open, the skinny mark shows so the hanging mark doesn't cover the links.
 */
export default function HeaderLogo({ menuOpen }: { menuOpen: boolean }) {
  const linkRef = useRef<HTMLAnchorElement>(null);

  useLayoutEffect(() => {
    const link = linkRef.current;
    if (!link) return;
    const reduceQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;

    const apply = () => {
      frame = 0;
      const raw = Math.min(1, Math.max(0, window.scrollY / SCROLL_RANGE));
      const progress = reduceQuery.matches ? (raw > 0 ? 1 : 0) : raw * raw * (3 - 2 * raw);
      link.style.setProperty("--logo-full", (1 - progress).toFixed(4));
      link.style.setProperty("--logo-skinny", progress.toFixed(4));
    };

    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(apply);
    };

    apply();
    window.addEventListener("scroll", onScroll, { passive: true });
    reduceQuery.addEventListener("change", apply);
    return () => {
      window.removeEventListener("scroll", onScroll);
      reduceQuery.removeEventListener("change", apply);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <Link
      ref={linkRef}
      className="hlogo"
      href={ROUTES.home}
      aria-label="CS Learn home, Carnegie Mellon University Kenneth C. Griffin School of Computer Science"
      style={{ "--logo-full": 1, "--logo-skinny": 0 } as CSSProperties}
    >
      <img className="hfull" src="/scs-2026-primary-red-white.svg" alt="" style={{ opacity: menuOpen ? 0 : "var(--logo-full)" }} />
      <img className="hskinny" src="/scs-2026-skinny-cmu.svg" alt="" style={{ opacity: menuOpen ? 1 : "var(--logo-skinny)" }} />
    </Link>
  );
}
