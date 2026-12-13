"use client";

import { useEffect, useRef, useState } from "react";

const FIELDS = ["biology", "medicine", "finance", "music", "law", "climate"];

/** "Why we're doing this": numbers count up each time the cards scroll into view;
    the field words turn on a drum every 3 seconds. */
export default function WhyCards() {
  const [cur, setCur] = useState(0);
  const [p, setP] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let timer: ReturnType<typeof setInterval> | undefined;
    let raf = 0;
    if (!reduce) timer = setInterval(() => setCur((c) => c + 1), 3000);
    const start = () => {
      if (reduce) return setP(1);
      cancelAnimationFrame(raf);
      setP(0);
      let t0: number | null = null;
      const step = (ts: number) => {
        if (t0 === null) t0 = ts;
        const k = Math.min(1, (ts - t0) / 2000);
        setP(1 - Math.pow(1 - k, 3));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    };
    const el = ref.current;
    let io: IntersectionObserver | undefined;
    if (el && "IntersectionObserver" in window) {
      io = new IntersectionObserver(
        (en) =>
          en.forEach((e) => {
            if (e.isIntersecting) start();
            else if (!reduce) {
              cancelAnimationFrame(raf);
              setP(0);
            }
          }),
        { threshold: 0.35 },
      );
      io.observe(el);
    } else raf = requestAnimationFrame(start);
    return () => {
      clearInterval(timer);
      io?.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  const on = ((cur % FIELDS.length) + FIELDS.length) % FIELDS.length;
  const n = (v: number) => Math.round(v * p);

  return (
    <div id="why5g" className="why5g" ref={ref}>
      <div className="wc5">
        <svg className="wic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" role="img" aria-label="The world">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18" />
        </svg>
        <p className="wbig">
          <span className="sr">63%</span>
          <span aria-hidden="true">{n(63)}%</span>
        </p>
        <h3>Talent is everywhere. Access isn’t.</h3>
        <p className="wsub">Nearly two in three people on our mailing list live outside the U.S. and Canada.</p>
      </div>
      <div className="wc5">
        <svg className="wic spark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" role="img" aria-label="AI">
          <path d="M11 3c.6 4.8 3.2 7.4 8 8-4.8.6-7.4 3.2-8 8-.6-4.8-3.2-7.4-8-8 4.8-.6 7.4-3.2 8-8z" />
          <path d="M19 2.5c.2 1.4.9 2.1 2.3 2.3-1.4.2-2.1.9-2.3 2.3-.2-1.4-.9-2.1-2.3-2.3 1.4-.2 2.1-.9 2.3-2.3z" />
        </svg>
        <p className="wbig wrot">
          <span className="sr">Biology, medicine, finance, music, law, climate.</span>
          <span className="drum" aria-hidden="true">
            <span className="din" style={{ transform: `translateZ(-49px) rotateX(${cur * 60}deg)` }}>
              {FIELDS.map((name, i) => (
                <span key={name} className={i === on ? "on" : ""} style={{ transform: `rotateX(${-i * 60}deg) translateZ(49px)` }}>
                  {name}
                </span>
              ))}
            </span>
          </span>
        </p>
        <h3>Computing and AI are entering every field</h3>
        <p className="wsub">Understanding how they work shouldn’t belong to one campus.</p>
      </div>
      <div className="wc5">
        <svg className="wic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" role="img" aria-label="CMU">
          <path d="M3 9l9-5 9 5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" />
        </svg>
        <p className="wbig">
          <span className="sr">7</span>
          <span aria-hidden="true">{n(7)}</span>
        </p>
        <h3>CMU is the best place to learn CS</h3>
        <p className="wsub">Seven departments, from robotics to computational biology.</p>
      </div>
      <div className="wc5">
        <svg className="wic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" role="img" aria-label="Us">
          <circle cx="9" cy="8" r="3.2" />
          <path d="M3 20c0-3.6 2.7-6 6-6s6 2.4 6 6" />
          <circle cx="17" cy="9" r="2.6" />
          <path d="M15.5 14.3c3 .1 5.5 2.3 5.5 5.7" />
        </svg>
        <p className="wbig">
          <span className="sr">15</span>
          <span aria-hidden="true">{n(15)}</span>
        </p>
        <h3>Built by CMU students</h3>
        <p className="wsub">CMU students passing on what they learned.</p>
      </div>
    </div>
  );
}
