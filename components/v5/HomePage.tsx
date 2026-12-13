import Link from "next/link";
import Header from "./Header";
import Footer from "./Footer";
import Supporters from "./Supporters";
import EarlyAccess from "./EarlyAccess";
import { BtnRed } from "./ui";
import { EXTERNAL, ROUTES, SCS_LEARN_YOUTUBE_URL } from "./links";

const COVERS = [
  { src: "/v5/cov-10605.jpg", label: "10-605 Machine Learning with Large Datasets, William Cohen. Browse the course catalog", href: ROUTES.courses },
  { src: "/v5/cov-15110.jpg", label: "15-110 Principles of Computing, Franceska Xhakaj. View course", href: ROUTES.course15110 },
  { src: "/v5/cov-17214.jpg", label: "17-214 Principles of Software Construction, Hammad Ahmad. Browse the course catalog", href: ROUTES.courses },
  { src: "/v5/cov-17635.jpg", label: "17-635 Software Architectures, Swarnalatha Ashok and Scott Pavetti. Browse the course catalog", href: ROUTES.courses },
  { src: "/v5/cov-17643.jpg", label: "17-643 Quality Management, Jeffrey Gennari and Christopher Timperley. Browse the course catalog", href: ROUTES.courses },
];

// PLACEHOLDER learner stories for layout review only: these are not real people.
// Replace with real testimonials (or set SHOW_STORIES to false) before this ships to production.
const SHOW_STORIES = true;
const STORIES = [
  { quote: "I wanted the real course, not a summary. The same 10-605 lectures CMU students watch finally made distributed training click for my work.", name: "Daniel Okafor", role: "Software Engineer", org: "Fintech startup" },
  { quote: "I’m a product designer, and I finally wanted to understand how software is built. These lectures filled that gap, and now I follow what my engineers are talking about.", name: "Mei Lin Chen", role: "Product Designer", org: "Health-tech company" },
  { quote: "I graduated before this course existed. Now I can take Software Architectures and see how the field has moved.", name: "Rahul Mehta", role: "Engineering Manager", org: "CMU alum" },
  { quote: "My university doesn’t offer anything like 17-214. Here I learn it from the people who teach it at CMU.", name: "Sofia Alvarez", role: "CS Student", org: "State university" },
  { quote: "I started Principles of Computing before college. It’s hard, but I can pause and rewatch until it makes sense.", name: "Aiden Park", role: "High School Senior", org: "Before college" },
  { quote: "I use the lectures to prepare my class. It’s how CMU actually teaches it, and my students can watch too.", name: "Grace Thompson", role: "CS Teacher", org: "High school" },
];

const READY = [
  { href: EXTERNAL.scsResearch, img: "/v5/rfm-research.jpg", t: "Explore research at the Griffin School", d: "Our faculty lead labs in AI, robotics, systems and more." },
  { href: EXTERNAL.cmuOnline, img: "/v5/rfm-credential.jpg", t: "Earn a CMU credential", d: "Go deeper with graded work and an official credential through CMU Online." },
  { href: EXTERNAL.scsExecEd, img: "/v5/rfm-train.jpg", t: "Train your organization", d: "Bring CMU computer science to your team with SCS Executive Education." },
  { href: EXTERNAL.scsEducation, img: "/v5/rfm-campus.jpg", t: "Study on campus", d: "Join the Griffin School of Computer Science as a full-time student in Pittsburgh." },
];

const TL = [
  { t: "Self-paced courseware", d: <path d="M4 5h7v14H4zM13 5h7v14h-7z" /> },
  { t: "Practice problems", d: <><path d="M4 20l4-1L19 8l-3-3L5 16z" /><path d="M14 7l3 3" /></> },
  { t: "AI-assisted guide", d: <><path d="M12 3v5M12 16v5M3 12h5M16 12h5" /><path d="M12 8l1.5 2.5L16 12l-2.5 1.5L12 16l-1.5-2.5L8 12l2.5-1.5z" /></> },
  { t: "Badges", d: <><circle cx="12" cy="9" r="5" /><path d="M9 13.5L8 21l4-2 4 2-1-7.5" /></> },
];

const h1Style = { margin: 0, fontFamily: "var(--font-serif)", fontWeight: 700, fontSize: "var(--fs-h1)", lineHeight: 1.08 } as const;

export default function HomePage() {
  const covers = [...COVERS.map((c) => ({ ...c, dup: false })), ...COVERS.map((c) => ({ ...c, dup: true }))];
  const stories = [...STORIES.map((s) => ({ ...s, dup: false })), ...STORIES.map((s) => ({ ...s, dup: true }))];

  return (
    <div className="v5 p-home">
      <div className="v41" style={{ fontFamily: "var(--font-sans)", color: "var(--black)", background: "var(--white)" }}>
        <Header active="home" />
        <main id="main-content">
          <section id="early-access" className="h41" aria-labelledby="h41-title">
            <div className="h41-top">
              <div className="h41-badge rise">
                <span className="cslh" role="img" aria-label="CS Learn">
                  <span className="cs" aria-hidden="true">CS</span>
                  <span className="ln" aria-hidden="true">Learn</span>
                </span>
              </div>
              <h1 id="h41-title" className="rise d1">
                <span>Learn from top CS faculty.</span>
                <span>Build skills for the AI era.</span>
              </h1>
              <p className="h41-sub rise d2">Free courseware from Carnegie Mellon’s School of Computer Science, #1&nbsp;in undergraduate CS (U.S.&nbsp;News), is on the way.</p>
              <EarlyAccess />
            </div>
            <div className="marquee" aria-label="Lectures, scrolling slowly. Hover to pause.">
              <div className="track">
                {covers.map((c, i) => (
                  <Link key={i} className="cover" href={c.href} aria-label={c.label} aria-hidden={c.dup || undefined} tabIndex={c.dup ? -1 : 0}>
                    <img src={c.src} alt="" />
                  </Link>
                ))}
              </div>
            </div>
          </section>

          <section className="frame" aria-labelledby="yt-h">
            <div className="fphoto">
              <img src="/v5/hero-cmu-learner.jpg" alt="" />
              <div className="ov" aria-hidden="true" />
              <div className="fin">
                <span className="tag yr">Now available</span>
                <h2 id="yt-h" className="yr y1" style={{ width: 721 }}>
                  Watch real CMU lectures on YouTube
                </h2>
                <p className="yr y2">These lectures are recorded in CMU classrooms. Anyone can watch for free.</p>
                <div className="ctas yr y3">
                  <BtnRed href={SCS_LEARN_YOUTUBE_URL}>Watch on YouTube</BtnRed>
                  <BtnRed href={ROUTES.courses}>View all courses</BtnRed>
                </div>
              </div>
            </div>
          </section>

          <section id="about" className="scr next" aria-labelledby="next-h">
            <div className="wrap" style={{ width: "100%" }}>
              <div className="ngrid">
                <div>
                  <h2 id="next-h" className="nh reveal">What’s coming next?</h2>
                  <p className="nsub">The lectures are just the start.</p>
                  <ol className="tl">
                    {TL.map((x) => (
                      <li className="reveal" key={x.t}>
                        <span className="tic" aria-hidden="true">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square">
                            {x.d}
                          </svg>
                        </span>
                        <h3 className="tt">{x.t}</h3>
                      </li>
                    ))}
                  </ol>
                </div>
                <div className="stack" aria-label="Preview of upcoming courseware">
                  <span className="soon">Coming soon</span>
                  <figure className="scard a" style={{ margin: 0 }}>
                    <img src="/v5/practice.jpg" alt="Practice problem from a CMU course" />
                  </figure>
                  <figure className="scard b" style={{ margin: 0 }}>
                    <img src="/v5/tutor.jpg" alt="AI-assisted guide inside a lesson" />
                  </figure>
                </div>
              </div>
            </div>
          </section>

          {SHOW_STORIES && (
            <section className="scr minds" aria-labelledby="minds-h">
              <div className="wrap" style={{ width: "100%" }}>
                <h2 id="minds-h" style={h1Style}>
                  Sample learner stories
                </h2>
                <p className="nsub">These fictional examples show how people might use CS Learn.</p>
              </div>
              <div className="qmarq" aria-label="Fictional learner stories, scrolling slowly. Hover to pause.">
                <div className="qtrack">
                  {stories.map((s, i) => (
                    <figure className="qc" key={i} aria-hidden={s.dup || undefined}>
                      <span className="qmark" aria-hidden="true">
                        “
                      </span>
                      <blockquote>{s.quote}</blockquote>
                      <figcaption>
                        <span className="qname">{s.name}</span>
                        <span className="qrole">
                          {s.role}, {s.org}
                        </span>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </div>
            </section>
          )}

          <section id="ready" className="scr ready41" aria-labelledby="ready-h">
            <div className="wrap" style={{ width: "100%" }}>
              <h2 id="ready-h" style={{ ...h1Style, margin: "0 0 40px" }}>
                Ready for more?
              </h2>
              <div className="mcgrid reveal">
                {READY.map((r) => (
                  <a className="mc" href={r.href} key={r.t}>
                    <div className="mc-img">
                      <img src={r.img} alt="" />
                    </div>
                    <h3 className="mc-t">{r.t}</h3>
                    <span className="mc-bar" aria-hidden="true" />
                    <p className="mc-d">{r.d}</p>
                  </a>
                ))}
              </div>
            </div>
          </section>

          <section id="support" aria-labelledby="support-h">
            <div className="sup41">
              <img src="/v5/support-students.jpg" alt="" />
              <div className="ov" aria-hidden="true" />
              <div style={{ position: "relative", padding: "80px 24px", display: "flex", flexDirection: "column", alignItems: "center" }}>
                <h2 id="support-h" style={{ margin: 0, fontFamily: "var(--font-serif)", fontWeight: 700, fontSize: "clamp(40px, 5vw, 68px)", lineHeight: 1.06 }}>
                  Support CS Learn
                </h2>
                <p style={{ margin: "18px auto 0", maxWidth: "34em", fontSize: "var(--fs-body-l)", lineHeight: 1.55 }}>Keep the real CMU courses free for anyone, anywhere.</p>
                <div style={{ display: "flex", gap: 20, flexWrap: "wrap", justifyContent: "center", marginTop: 36 }}>
                  <BtnRed href={ROUTES.give} className="eq">
                    Give as an individual
                  </BtnRed>
                  <BtnRed href={EXTERNAL.partnerships} className="eq">
                    Become a corporate sponsor
                  </BtnRed>
                </div>
              </div>
            </div>
            <Supporters />
          </section>
        </main>
        <Footer />
      </div>
    </div>
  );
}
