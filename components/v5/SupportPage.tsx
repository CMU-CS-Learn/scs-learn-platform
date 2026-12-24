import Link from "next/link";
import Header from "./Header";
import Footer from "./Footer";
import { BtnRed, BtnSecondary } from "./ui";
import { EXTERNAL, ROUTES } from "./links";
import { SCS_LEARN_YOUTUBE_SUBSCRIBE_URL } from "@/components/landing/links";

// What it takes to keep a course free.
const WORK: { t: string; icon: React.ReactNode }[] = [
  { t: "Record real classes", icon: <path d="M3 6h12v12H3zM15 10l6-3v10l-6-3z" /> },
  { t: "Protect students’ privacy", icon: <path d="M12 3l8 3v6c0 4.5-3.2 7.6-8 9-4.8-1.4-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5" /> },
  { t: "Edit and caption every lecture", icon: <path d="M3 5h18v14H3zM6.5 11.5h5M14 11.5h3.5M6.5 15h3M12 15h5.5" /> },
  { t: "Build hands\u2011on lessons", icon: <path d="M4 13h7v7H4zM13 13h7v7h-7zM8.5 4h7v7h-7z" /> },
];

const HELP: { t: string; href: string; icon: React.ReactNode }[] = [
  { t: "Subscribe on YouTube", href: SCS_LEARN_YOUTUBE_SUBSCRIBE_URL, icon: <path d="M3 5h18v14H3zM10 9v6l5-3z" /> },
  { t: "Share a course with a friend", href: ROUTES.courses, icon: <path d="M14 5h6v6M20 5l-9 9M10 6H4v14h14v-6" /> },
  { t: "Tell us how to improve", href: "/about#contact", icon: <path d="M4 4h16v12h-9l-5 4v-4H4zM8 8.5h8M8 12h5" /> },
];

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <span className="ki" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square">
        {children}
      </svg>
    </span>
  );
}

function HelpCard({ t, href, icon }: (typeof HELP)[number]) {
  const inner = (
    <>
      <Icon>{icon}</Icon>
      <h3>{t}</h3>
    </>
  );
  return href.startsWith("/") ? (
    <Link className="kc" href={href}>
      {inner}
    </Link>
  ) : (
    <a className="kc" href={href}>
      {inner}
    </a>
  );
}

export default function SupportPage() {
  return (
    <div className="v5 p-support">
      <div style={{ fontFamily: "var(--font-sans)", color: "var(--black)", background: "var(--white)" }}>
        <Header active="support" />
        <main id="main-content">
          <section className="shero" aria-labelledby="sup-h">
            <img src="/v5/support-students.jpg" alt="" />
            <div className="ov" aria-hidden="true" />
            <div className="shin">
              <h1 id="sup-h">Support CS Learn</h1>
              <p>Every CS Learn course is free. Your gift helps keep it that way.</p>
              <div className="sbtns">
                <BtnRed href={ROUTES.give}>Give as an individual</BtnRed>
                <BtnSecondary href={EXTERNAL.partnerships}>Become a corporate sponsor</BtnSecondary>
              </div>
            </div>
          </section>

          <section className="s6 wh" aria-labelledby="work-h">
            <div className="wrap">
              <h2 id="work-h" className="h6h">
                Where your gift goes
              </h2>
              <p className="h6l">Gifts help us hire the Carnegie Mellon students who do this work.</p>
              <ul className="cards">
                {WORK.map((w) => (
                  <li className="kc" key={w.t}>
                    <Icon>{w.icon}</Icon>
                    <h3>{w.t}</h3>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section id="give" className="s6 gr" aria-labelledby="ways-h">
            <div className="wrap">
              <h2 id="ways-h" className="h6h">
                Ways to give
              </h2>
              <div className="ways">
                <div className="way kc">
                  <h3>As an individual</h3>
                  {/* Official fund name: keep it in full. */}
                  <p>Gifts of any size go to the Griffin School’s Computing Education Innovation Fund</p>
                  <BtnRed href={ROUTES.give} className="on-light">
                    Give to CS Learn
                  </BtnRed>
                </div>
                <div className="way kc">
                  <h3>As a company</h3>
                  <p>Sponsor through the Griffin School’s corporate partnerships program, with cash or in-kind support</p>
                  <BtnSecondary href={EXTERNAL.partnerships} onLight>
                    Become a corporate sponsor
                  </BtnSecondary>
                </div>
              </div>
            </div>
          </section>

          <section className="s6 wh" aria-labelledby="help-h">
            <div className="wrap">
              <h2 id="help-h" className="h6h">
                Other ways to help
              </h2>
              <ul className="cards c3">
                {HELP.map((h) => (
                  <li key={h.t} style={{ display: "grid" }}>
                    <HelpCard {...h} />
                  </li>
                ))}
              </ul>
              <div id="supporters" className="sby">
                <p>Supported by</p>
                <img src="/v5/supporter-modal.png" alt="Modal" />
                <span>NSF ACCESS</span>
              </div>
            </div>
          </section>
        </main>
        <Footer />
      </div>
    </div>
  );
}
