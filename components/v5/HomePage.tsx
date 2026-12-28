import Link from "next/link";
import Header from "./Header";
import Footer from "./Footer";
import SupportSection from "./SupportSection";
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

// Archived until we have real learner stories: these placeholders are not real people.
// Set SHOW_STORIES to true (with real quotes) to bring the section back.
const SHOW_STORIES = false;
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
              <p className="h41-brand rise">CS Learn</p>
              <h1 id="h41-title" className="rise d1">
                Carnegie Mellon computer science courseware, free for everyone.
              </h1>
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
                <p className="yr y2">Recorded in CMU classrooms, right down to the questions students ask and the answers professors give. Anyone can watch, for free.</p>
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

          <SupportSection />
        </main>
        <Footer />
      </div>
    </div>
  );
}
