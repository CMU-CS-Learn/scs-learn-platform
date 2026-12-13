import Link from "next/link";
import { BtnRed } from "./ui";
import { EXTERNAL, ROUTES, SCS_LEARN_YOUTUBE_URL } from "./links";

type L = { label: string; href: string };

const COLS: { title: string; links: L[] }[] = [
  {
    title: "Learn",
    links: [
      { label: "Find a course", href: ROUTES.courses },
      { label: "Watch lectures", href: SCS_LEARN_YOUTUBE_URL },
      { label: "Get early access", href: ROUTES.earlyAccess },
    ],
  },
  {
    title: "About",
    links: [
      { label: "Our mission", href: ROUTES.about },
      { label: "Our team", href: "/about#team" },
      { label: "Get in touch", href: "/about#contact" },
    ],
  },
  {
    title: "Support",
    links: [
      { label: "Support CS Learn", href: ROUTES.support },
      { label: "Become a supporter", href: EXTERNAL.partnerships },
    ],
  },
  {
    title: "Carnegie Mellon",
    links: [
      { label: "School of Computer Science", href: EXTERNAL.scs },
      { label: "Explore CMU Online", href: EXTERNAL.cmuOnline },
      { label: "SCS Executive Education", href: EXTERNAL.scsExecEd },
      { label: "Study on campus", href: EXTERNAL.scsEducation },
    ],
  },
];

function FLink({ href, children }: { href: string; children: React.ReactNode }) {
  return href.startsWith("/") ? (
    <Link className="fl" href={href}>
      {children}
    </Link>
  ) : (
    <a className="fl" href={href}>
      {children}
    </a>
  );
}

export default function Footer() {
  return (
    <div className="c-footer">
      <footer className="ft">
        <div className="wrap">
          <div className="fmain">
            <a className="fstackl" href={EXTERNAL.scs} aria-label="Carnegie Mellon University Kenneth C. Griffin School of Computer Science">
              <img className="fstack" src="/v5/scs-unitmark-stacked.svg" alt="" />
            </a>
            <div className="fgrid5">
              {COLS.map((c) => (
                <div className="fcol" key={c.title}>
                  <h2 className="fh">{c.title}</h2>
                  <ul className="flist">
                    {c.links.map((l) => (
                      <li key={l.label}>
                        <FLink href={l.href}>{l.label}</FLink>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
          <div className="fbot">
            <div className="fbotl">
              <Link className="cslh" href={ROUTES.home} aria-label="CS Learn home">
                <span className="cs">CS</span>
                <span className="ln">Learn</span>
              </Link>
              <span>© {new Date().getFullYear()} Carnegie Mellon University · 5000 Forbes Avenue, Pittsburgh, PA 15213</span>
            </div>
            <BtnRed
              href="#top"
              className="on-light sm"
              icon={
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" aria-hidden="true">
                  <path d="M12 20V5M5.5 11.5L12 5l6.5 6.5" />
                </svg>
              }
            >
              Back to top
            </BtnRed>
          </div>
        </div>
      </footer>
    </div>
  );
}
