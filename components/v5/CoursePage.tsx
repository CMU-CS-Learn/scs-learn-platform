"use client";

import Link from "next/link";
import { useState } from "react";
import Header from "./Header";
import Footer from "./Footer";
import { ArrowRight, BtnRed, InfoTip, MoreCoursesBand } from "./ui";
import { ROUTES } from "./links";
import { PLAYLISTS } from "./data";

const UNITS: [string, number][] = [
  ["Getting started with Python", 4],
  ["Decisions and loops", 5],
  ["Functions", 5],
  ["Strings and lists", 6],
  ["Dictionaries and data", 5],
  ["Algorithms and efficiency", 5],
];

const LEARN = ["Write Python programs from scratch", "Turn a problem into steps a computer can follow", "Work with strings, lists and dictionaries", "Find and fix bugs in your code"];
const SKILLS = ["Python", "Programming fundamentals", "Computational thinking", "Problem solving", "Debugging", "Data structures", "Algorithms", "Recursion"];

const GLANCE: { k: string; v: string; icon: React.ReactNode }[] = [
  { k: "Level", v: "Undergraduate", icon: <path d="M4 20V14M10 20V9M16 20V4" /> },
  { k: "Prerequisites", v: "No experience needed", icon: <><path d="M9 5h11M9 12h11M9 19h11" /><path d="M4 5l1 1 2-2M4 12l1 1 2-2M4 19l1 1 2-2" /></> },
  { k: "Sample outline", v: "30 lectures · 6 topics", icon: <><rect x="3" y="5" width="18" height="14" /><path d="M10 9.5v5l4-2.5z" /></> },
  { k: "Effort", v: "About 6 hours a week", icon: <><circle cx="12" cy="13" r="8" /><path d="M12 9v4l3 2M9 2h6" /></> },
  { k: "Cost", v: "Free", icon: <><path d="M20 12l-8 8-9-9V3h8z" /><circle cx="7.5" cy="7.5" r="1.3" /></> },
];

const PLAYLIST = PLAYLISTS["15-110"];

const MORE = [
  { num: "17-214", title: "Principles of Software Construction", level: "Undergraduate level", img: "/v5/cov-17214.jpg" },
  { num: "10-605", title: "Machine Learning with Large Datasets", level: "Master’s level", img: "/v5/cov-10605.jpg" },
  { num: "17-635", title: "Software Architectures", level: "Master’s level", img: "/v5/cov-17635.jpg" },
];

// Lectures are numbered straight through the units.
const units = UNITS.reduce<{ n: number; title: string; count: number; lectures: number[] }[]>((acc, [title, count], i) => {
  const first = acc.length ? acc[acc.length - 1].lectures.at(-1)! + 1 : 1;
  acc.push({ n: i + 1, title, count, lectures: Array.from({ length: count }, (_, k) => first + k) });
  return acc;
}, []);

export default function CoursePage() {
  const [open, setOpen] = useState(0);
  return (
    <div className="v5 p-course">
      <div style={{ fontFamily: "var(--font-sans)", color: "var(--black)", background: "var(--white)" }}>
        <Header active="courses" />
        <main id="main-content">
          <section className="vx" aria-labelledby="vx-title">
            <img className="vxv" src="/v5/fx-hero.jpg" alt="" />
            <div className="wrap vxin">
              <div className="on-dark vxcr">
                <nav aria-label="Breadcrumb">
                  <ol className="crumbs">
                    <li>
                      <Link href={ROUTES.home}>Home</Link>
                    </li>
                    <li>
                      <Link href={ROUTES.courses}>Find a course</Link>
                    </li>
                    <li>
                      <span aria-current="page">Principles of Computing</span>
                    </li>
                  </ol>
                </nav>
              </div>
              <div className="vxtext">
                <span className="vxk">15-110</span>
                <h1 id="vx-title" className="vxh">
                  Principles of Computing
                </h1>
                <Link className="vxname" href={ROUTES.franceska}>
                  Franceska Xhakaj
                </Link>
                <div className="vxbtns">
                  <BtnRed
                    href={PLAYLIST}
                    icon={
                      <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
                      </svg>
                    }
                  >
                    Watch the lectures
                  </BtnRed>
                  <BtnRed href={ROUTES.earlyAccess}>Get Early Access</BtnRed>
                </div>
              </div>
            </div>
          </section>

          <section className="wrap" style={{ paddingTop: 56 }}>
            <div className="cinfo">
              <div className="ci-learn">
                <h2 className="h2" style={{ marginBottom: 24 }}>
                  What you’ll learn <InfoTip label="About this list">These are some of the skills you’ll practice in Python.</InfoTip>
                </h2>
                <ul className="outs4">
                  {LEARN.map((t) => (
                    <li key={t}>
                      <span className="chk" aria-hidden="true">
                        <svg viewBox="0 0 24 24">
                          <path d="M5 12.5l4.5 4.5L19 7.5" />
                        </svg>
                      </span>
                      <span>{t}</span>
                    </li>
                  ))}
                </ul>
                <p className="ci-k" style={{ marginTop: 36 }}>
                  Skills you’ll gain
                </p>
                <ul className="skills">
                  {SKILLS.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </div>
              <dl className="ci-glance">
                {GLANCE.map((g) => (
                  <div className="gl" key={g.k}>
                    <svg className="gic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" aria-hidden="true">
                      {g.icon}
                    </svg>
                    <dt>{g.k}</dt>
                    <dd>{g.v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          <section className="wrap" style={{ paddingTop: 88 }}>
            <h2 className="h2">
              <span>Sample course outline</span>
              <InfoTip label="About this outline">The topics and lecture order may change.</InfoTip>
            </h2>
            <p>Every lecture link opens the 15-110 playlist on YouTube.</p>
            <div className="ulist">
              {units.map((u, i) => {
                const isOpen = open === i;
                return (
                  <div className="ucard" key={u.n}>
                    <button className="unit" type="button" onClick={() => setOpen(isOpen ? -1 : i)} aria-expanded={isOpen}>
                      <span style={{ fontSize: "var(--fs-small)", fontWeight: 700, color: "var(--cmu-red)" }}>Topic {u.n}</span>
                      <span className="utitle serif" style={{ fontSize: "var(--fs-h4)", fontWeight: 700 }}>
                        {u.title}
                      </span>
                      <span className="ucount" style={{ fontSize: "var(--fs-small)", color: "var(--iron)", textAlign: "right" }}>
                        {u.count} lectures
                      </span>
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" style={{ transform: isOpen ? "rotate(180deg)" : "none", transition: "transform .2s ease" }}>
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                    </button>
                    {isOpen && (
                      <ul className="lecs">
                        {u.lectures.map((n) => (
                          <li key={n}>
                            <a className="lec" href={PLAYLIST} aria-label={`Lecture ${n}: open the 15-110 playlist on YouTube`}>
                              Lecture {n}{" "}
                              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                                <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
                              </svg>
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="wrap" style={{ paddingTop: 88 }}>
            <h2 className="h2">Meet your professor</h2>
            <div className="prof">
              <img className="profimg" src="/v5/fx-portrait-sq.jpg" alt="Franceska Xhakaj" />
              <div>
                <span className="serif" style={{ display: "block", fontSize: "var(--fs-h3)", fontWeight: 700 }}>
                  Franceska Xhakaj
                </span>
                <span style={{ display: "block", marginTop: 4, fontSize: "var(--fs-body)", color: "var(--iron)" }}>Assistant Teaching Professor · Computer Science Department</span>
                <p style={{ margin: "16px 0 0", fontSize: "var(--fs-body)", lineHeight: 1.6, maxWidth: "40em" }}>
                  Franceska studies how data and technology can help teachers improve their practice. She earned her Ph.D. in Human-Computer Interaction at Carnegie Mellon and teaches 15-110 Principles of Computing.
                </p>
                <Link className="more" href={ROUTES.franceska} style={{ marginTop: 18 }}>
                  View profile <ArrowRight />
                </Link>
              </div>
            </div>
          </section>

          <section className="wrap" style={{ paddingTop: 88, paddingBottom: 104 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 16, flexWrap: "wrap" }}>
              <h2 className="h2">Courses like this</h2>
              <Link className="more" href={ROUTES.courses}>
                All courses <ArrowRight />
              </Link>
            </div>
            <div className="minis">
              {MORE.map((m) => (
                <a className="mini" key={m.title} href={PLAYLISTS[m.num]} aria-label={`${m.num} ${m.title}: watch the lectures on YouTube`}>
                  <img src={m.img} alt="" style={{ width: "100%", aspectRatio: "760 / 424", objectFit: "cover", display: "block" }} />
                  <div style={{ padding: "20px 22px 22px", display: "flex", flexDirection: "column", flex: 1 }}>
                    <span className="serif" style={{ color: "var(--black)", fontSize: "var(--fs-h4)", fontWeight: 700, lineHeight: 1.2 }}>
                      {m.title}
                    </span>
                    <span className="chip" style={{ marginTop: 14, alignSelf: "flex-start" }}>
                      {m.level}
                    </span>
                  </div>
                </a>
              ))}
            </div>
          </section>
          <MoreCoursesBand />
        </main>
        <Footer />
      </div>
    </div>
  );
}
