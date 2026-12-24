import Link from "next/link";
import { EXTERNAL, ROUTES, SCS_LEARN_YOUTUBE_URL } from "./links";

/**
 * CS Learn's own footer, one full screen: the product and its links on top; at the bottom one row with the
 * official Griffin School logo on the left and the credit line, legal links and copyright on the right.
 * No divider lines.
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
      { label: "Our supporters", href: `${ROUTES.support}#supporters` },
    ],
  },
];

// The same legal links as the cmu.edu footer. University counsel (Dan Munsch, 12/21) said to use CMU's standard
// Privacy Notice. Our own /privacy and /terms stay live for the YouTube API audit but cover only that app.
const LEGAL: L[] = [
  { label: "Privacy", href: "https://www.cmu.edu/legal/privacy-notice" },
  { label: "Legal", href: "https://www.cmu.edu/legal" },
  { label: "Report an accessibility barrier", href: "https://rainier.accessiblelearning.com/s-CMU/Feedback.aspx?TID=2OZKVmkBkGikuPoGBST1ciVMcWKHwaTjhawfBSDPJQA" },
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
                <svg width="28" height="20" viewBox="0 0 22 16" aria-hidden="true">
                  <rect width="22" height="16" rx="4" fill="currentColor" />
                  <path d="M9 4.5v7l6-3.5z" fill="#fff" />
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
            <a className="f6mark" href={EXTERNAL.scs} aria-label="Carnegie Mellon University Kenneth C. Griffin School of Computer Science">
              <img src="/v5/scs-horizontal-reverse.svg" alt="" />
            </a>
            <div className="f6fine">
              <p className="f6init">CS Learn is an initiative of the Kenneth C. Griffin School of Computer Science at Carnegie Mellon University.</p>
              <div className="f6legal">
                {LEGAL.map((l) => (
                  <FLink key={l.label} className="f6in" href={l.href}>
                    {l.label}
                  </FLink>
                ))}
                <span>© {new Date().getFullYear()} Carnegie Mellon University</span>
              </div>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
