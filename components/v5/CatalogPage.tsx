"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import Header from "./Header";
import Footer from "./Footer";
import { ArrowRight, ExtArrow, MoreCoursesBand } from "./ui";
import { COLOR_IMG, COURSES, COURSE_PAGES, PLAYLISTS } from "./data";

type C = (typeof COURSES)[number];

const PRE: [string, (c: C) => boolean][] = [
  ["No prerequisites", (c) => /no experience/i.test(c.before)],
  ["Programming", (c) => /programming/i.test(c.before)],
  ["Discrete math", (c) => /discrete math/i.test(c.before)],
  ["Probability and statistics", (c) => /probability/i.test(c.before)],
  ["Machine learning", (c) => /machine learning/i.test(c.before)],
  ["Software engineering", (c) => /software engineering/i.test(c.before)],
];
// Search matches every word of the query against the course's number (with or without the hyphen), title,
// instructors, department and description. Short words must match a whole word, so "ai" doesn't match "maintain".
const ALIASES: Record<string, string> = { ml: "machine learning", nlp: "language", llm: "language model", python: "python" };
const haystack = (c: C) => `${c.num} ${c.num.replace("-", "")} ${c.title} ${c.teacher} ${c.dept} ${c.desc} ${c.intro}`.toLowerCase();
const matches = (c: C, q: string) => {
  const hay = haystack(c);
  return q
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => {
      const term = ALIASES[w] ?? w;
      if (term.length > 3) return hay.includes(term);
      return new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(hay);
    });
};
const lvl = (c: C) => c.academic.replace("’", "'");
const avail = (c: C) => (c.now ? "Available now" : "Premiering soon");
const progLabel = (c: C) => `${c.academic} level`;

function Cover({ c }: { c: C }) {
  const color = COLOR_IMG[c.num];
  if (!c.img) {
    return (
      <div className="gph" role="img" aria-label={`${c.num} ${c.title}, ${c.teacher}`}>
        <span className="gph-num">{c.num}</span>
        <span className="gph-title">{c.title}</span>
        <span className="gph-by">{c.teacher}</span>
      </div>
    );
  }
  if (c.img.startsWith("/v5/tile-")) {
    return (
      <div className="gimgw gtile">
        <img className="gcover" src={c.img} alt={`${c.num} ${c.title}, ${c.teacher}`} />
        <div className="gtxt" aria-hidden="true">
          <span className="gph-num">{c.num}</span>
          <span className="gbar" />
          <span className="gph-title">{c.title}</span>
          <span className="gph-by">{c.teacher}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="gimgw">
      <img className="gcover" src={c.img} alt={`${c.num} ${c.title}, ${c.teacher}`} />
      {color && (
        <>
          <img className="gcolor" src={color} alt="" />
          <div className="gtxt" aria-hidden="true">
            <span className="gph-num">{c.num}</span>
            <span className="gbar" />
            <span className="gph-title">{c.title}</span>
            <span className="gph-by">{c.teacher}</span>
          </div>
        </>
      )}
    </div>
  );
}

function CardBody({ c, link }: { c: C; link: "page" | "youtube" | null }) {
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", padding: "22px 24px 24px" }}>
      <p className="intro2">{c.intro}</p>
      <div style={{ marginTop: 16, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <span className="chip">{progLabel(c)}</span>
      </div>
      <p className="pre2">
        <span className="prel">Prereqs</span>
        {c.before}
      </p>
      {link && (
        <span className="more" style={{ marginTop: "auto", paddingTop: 20, alignSelf: "flex-start" }}>
          {link === "page" ? (
            <>
              View Course <ArrowRight />
            </>
          ) : (
            <>
              Watch on YouTube <ExtArrow />
            </>
          )}
        </span>
      )}
      {!c.now && <span style={{ marginTop: "auto", paddingTop: 20, fontSize: "var(--fs-small)", fontWeight: 700, color: "var(--iron)" }}>Coming {c.date}</span>}
    </div>
  );
}

// A course with its own page links there; any other available course links to its lecture playlist on YouTube.
function Card({ c }: { c: C }) {
  const href = COURSE_PAGES[c.num];
  const playlist = c.now ? PLAYLISTS[c.num] : undefined;
  if (href) {
    return (
      <Link className="gcard glink reveal" href={href} aria-label={`${c.num} ${c.title}`}>
        <Cover c={c} />
        <CardBody c={c} link="page" />
      </Link>
    );
  }
  if (playlist) {
    return (
      <a className="gcard glink reveal" href={playlist} aria-label={`${c.num} ${c.title}: watch the lectures on YouTube`}>
        <Cover c={c} />
        <CardBody c={c} link="youtube" />
      </a>
    );
  }
  return (
    <article className="gcard reveal">
      <Cover c={c} />
      <CardBody c={c} link={null} />
    </article>
  );
}

function Checks({ title, items, on, toggle, extra }: { title: string; items: { name: string; count: number }[]; on: string[]; toggle: (n: string) => void; extra?: React.ReactNode }) {
  return (
    <div className="fg">
      <h3 className="flabel" style={extra ? { display: "flex", alignItems: "center", gap: 8 } : undefined}>
        {title}
        {extra}
      </h3>
      {items.map((it) => (
        <label className="fopt" key={it.name}>
          <input type="checkbox" checked={on.includes(it.name)} onChange={() => toggle(it.name)} />
          <span>{it.name}</span>
          <span className="fcount">{it.count}</span>
        </label>
      ))}
    </div>
  );
}

export default function CatalogPage() {
  const [q, setQ] = useState("");
  const [levels, setLevels] = useState<string[]>([]);
  const [prereqs, setPrereqs] = useState<string[]>([]);
  const [avails, setAvails] = useState<string[]>([]);
  const [sort, setSort] = useState("rec");
  const [fopen, setFopen] = useState(false);

  const tog = (set: React.Dispatch<React.SetStateAction<string[]>>) => (n: string) => set((a) => (a.includes(n) ? a.filter((x) => x !== n) : [...a, n]));

  const list = useMemo(() => {
    const qq = q.trim().toLowerCase();
    const res = COURSES.filter((c) => {
      if (qq && !matches(c, qq)) return false;
      if (levels.length && !levels.includes(lvl(c))) return false;
      if (prereqs.length && !PRE.some(([n, f]) => prereqs.includes(n) && f(c))) return false;
      if (avails.length && !avails.includes(avail(c))) return false;
      return true;
    });
    return res.sort((a, b) => {
      if (sort === "title") return a.title.localeCompare(b.title);
      if (sort === "rec") {
        const pa = a.num === "15-110" ? 0 : 1;
        const pb = b.num === "15-110" ? 0 : 1;
        if (pa !== pb) return pa - pb;
      }
      return a.num.localeCompare(b.num);
    });
  }, [q, levels, prereqs, avails, sort]);

  const nowList = list.filter((c) => c.now);
  const soonList = list.filter((c) => !c.now);
  const clearAll = () => {
    setQ("");
    setLevels([]);
    setPrereqs([]);
    setAvails([]);
  };

  return (
    <div className="v5 p-catalog">
      <div style={{ fontFamily: "var(--font-sans)", color: "var(--black)", background: "var(--white)" }}>
        <Header active="courses" />
        <main id="main-content">
          <section className="wrap" style={{ paddingTop: 56, paddingBottom: 40 }}>
            <h1 className="serif rise" style={{ margin: 0, fontSize: "var(--fs-h1)", fontWeight: 700, lineHeight: 1.1 }}>
              Find a course
            </h1>
          </section>

          <section className="wrap layout" style={{ paddingBottom: 88 }}>
            <aside className="side" aria-label="Search and filters">
              <div className="sbox">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" strokeWidth="2" aria-hidden="true" style={{ stroke: "var(--black)", position: "absolute", left: 16, top: 16 }}>
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
                <label htmlFor="q" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clipPath: "inset(50%)" }}>
                  Search courses
                </label>
                <input id="q" className="search2" type="search" placeholder="Course, topic or instructor" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <button className="ftoggle" type="button" aria-expanded={fopen} aria-controls="fbody" onClick={() => setFopen(!fopen)}>
                <span>Filters</span>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" style={{ transform: fopen ? "rotate(180deg)" : "none" }}>
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
              <div id="fbody" className={fopen ? "fbody open" : "fbody"}>
                <div className="fhead">
                  <span style={{ fontFamily: "var(--font-serif)", fontSize: "var(--fs-h4)", fontWeight: 700 }}>Filters</span>
                  <button className="clear" type="button" onClick={clearAll}>
                    Clear all
                  </button>
                </div>
                <Checks title="Level" items={["Undergraduate", "Master's", "PhD"].map((n) => ({ name: n, count: COURSES.filter((c) => lvl(c) === n).length }))} on={levels} toggle={tog(setLevels)} />
                <Checks
                  title="Prerequisites"
                  items={PRE.map(([n, f]) => ({ name: n, count: COURSES.filter(f).length }))}
                  on={prereqs}
                  toggle={tog(setPrereqs)}
                  extra={
                    <span className="info">
                      <button type="button" className="ibtn" aria-label="About prerequisites" aria-describedby="tip-pre">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                          <circle cx="12" cy="12" r="9" />
                          <path d="M12 11v6M12 7.5v.01" />
                        </svg>
                      </button>
                      <span className="tip" role="tooltip" id="tip-pre">
                        Show courses that build on what you already know.
                      </span>
                    </span>
                  }
                />
                <Checks title="Availability" items={["Available now", "Premiering soon"].map((n) => ({ name: n, count: COURSES.filter((c) => avail(c) === n).length }))} on={avails} toggle={tog(setAvails)} />
                <Link className="startlink" href="/courses/15-110">
                  New to coding? Start with 15-110 <ArrowRight />
                </Link>
              </div>
            </aside>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap", marginBottom: 20 }}>
                <p style={{ margin: 0, fontSize: "var(--fs-small)", color: "var(--iron)" }} aria-live="polite">
                  {list.length} {list.length === 1 ? "course" : "courses"}
                </p>
                <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: "var(--fs-small)", fontWeight: 600 }}>
                  Sort by
                  <span className="selw">
                    <select className="select" value={sort} onChange={(e) => setSort(e.target.value)}>
                      <option value="rec">Recommended</option>
                      <option value="number">Course number</option>
                      <option value="title">Course name</option>
                    </select>
                    <svg className="selchev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" aria-hidden="true">
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </span>
                </label>
              </div>

              {nowList.length > 0 && (
                <>
                  <h2 className="serif" style={{ margin: "0 0 16px", fontSize: "var(--fs-h3)", fontWeight: 700 }}>
                    Available on YouTube
                  </h2>
                  <div className="grid2">
                    {nowList.map((c) => (
                      <Card c={c} key={c.num} />
                    ))}
                  </div>
                </>
              )}

              {soonList.length > 0 && (
                <>
                  <h2 className="serif" style={{ margin: "64px 0 16px", fontSize: "var(--fs-h3)", fontWeight: 700 }}>
                    Coming soon
                  </h2>
                  <div className="grid2">
                    {soonList.map((c) => (
                      <Card c={c} key={c.num} />
                    ))}
                  </div>
                </>
              )}

              {list.length === 0 && (
                <div style={{ background: "var(--card)", padding: 40, textAlign: "center" }}>
                  <p style={{ margin: 0, fontSize: "var(--fs-body)", fontWeight: 700 }}>No courses match these filters.</p>
                  <button className="clear" type="button" onClick={clearAll} style={{ marginTop: 12 }}>
                    Clear all filters
                  </button>
                </div>
              )}
            </div>
          </section>
          <MoreCoursesBand />
        </main>
        <Footer />
      </div>
    </div>
  );
}
