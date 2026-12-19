import Link from "next/link";
import { EXTERNAL, ROUTES, SCS_LEARN_YOUTUBE_URL } from "./links";

/**
 * CS Learn's own platform footer, laid out like a courseware site's: the product and what it is,
 * its own links, then a band that credits the Griffin School as the parent and links out to it.
 * The Griffin School's footer belongs to cs.cmu.edu; this one doesn't copy it.
 */

type L = { label: string; href: string };

const COLS: { title: string; links: L[] }[] = [
  {
    title: "Learn",
    links: [
      { label: "Find a course", href: ROUTES.courses },
      { label: "Watch on YouTube", href: SCS_LEARN_YOUTUBE_URL },
      { label: "Get early access", href: ROUTES.earlyAccess },
    ],
  },
  {
    title: "CS Learn",
    links: [
      { label: "About", href: ROUTES.about },
      { label: "Our team", href: "/about#team" },
      { label: "Get in touch", href: "/about#contact" },
    ],
  },
  {
    title: "Support",
    links: [
      { label: "Give to CS Learn", href: ROUTES.give },
      { label: "Become a corporate sponsor", href: EXTERNAL.partnerships },
      { label: "Our supporters", href: ROUTES.support },
    ],
  },
];

const LEGAL: L[] = [
  { label: "Privacy", href: "/privacy" },
  { label: "Terms", href: "/terms" },
];

function FLink({ href, className, children }: { href: string; className: string; children: React.ReactNode }) {
  return href.startsWith("/") ? (
    <Link className={className} href={href}>
      {children}
    </Link>
  ) : (
    <a className={className} href={href}>
      {children}
    </a>
  );
}

export default function Footer() {
  return (
    <div className="c-footer">
      <footer className="f6">
        <div className="wrap">
          <div className="f6top">
            <div className="f6brand">
              <Link className="f6name" href={ROUTES.home}>
                CS Learn
              </Link>
              <p className="f6desc">Free computer science courseware from Carnegie Mellon. Built by students for learners everywhere.</p>
              <a className="f6yt" href={SCS_LEARN_YOUTUBE_URL}>
                <svg width="22" height="16" viewBox="0 0 22 16" aria-hidden="true">
                  <rect width="22" height="16" rx="4" fill="currentColor" />
                  <path d="M9 4.5v7l6-3.5z" fill="var(--black)" />
                </svg>
                <span>CS Learn on YouTube</span>
              </a>
            </div>
            {COLS.map((c) => (
              <nav className="f6col" key={c.title} aria-label={c.title}>
                <h2 className="f6h">{c.title}</h2>
                <ul>
                  {c.links.map((l) => (
                    <li key={l.label}>
                      <FLink className="f6l" href={l.href}>
                        {l.label}
                      </FLink>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
          <div className="f6bot">
            <div className="f6parent">
              <a className="f6mark" href={EXTERNAL.scs} aria-label="Carnegie Mellon University Kenneth C. Griffin School of Computer Science">
                <img src="/scs-2026-primary-red-white.svg" alt="" />
              </a>
              <p>
                CS Learn is an initiative of the{" "}
                <a className="f6in" href={EXTERNAL.scs}>
                  Kenneth C. Griffin School of Computer Science
                </a>{" "}
                at Carnegie Mellon University.
              </p>
            </div>
            <div className="f6legal">
              {LEGAL.map((l) => (
                <Link key={l.label} className="f6in" href={l.href}>
                  {l.label}
                </Link>
              ))}
              <span>© {new Date().getFullYear()} Carnegie Mellon University</span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
