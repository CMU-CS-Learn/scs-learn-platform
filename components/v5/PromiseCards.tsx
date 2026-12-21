"use client";

import { useEffect, useRef, useState } from "react";
import { PROMISE } from "./charter";
import { COURSES } from "./data";

const FIELDS = ["biology", "medicine", "finance", "music", "law", "climate"];
const LIVE = COURSES.filter((c) => c.now).length;

/** The CS Learn Promise: one card per promise, each led by a figure that backs it up.
    Numbers count up each time the cards scroll into view; the field words turn on a drum every 3 seconds. */
export default function PromiseCards() {
  const [cur, setCur] = useState(0);
  const [p, setP] = useState(0);
  const ref = useRef<HTMLOListElement>(null);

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
        { threshold: 0.25 },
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

  const figures: { big: React.ReactNode; cap: string }[] = [
    { big: <span>$0</span>, cap: "to watch, practice and learn" },
    {
      big: (
        <>
          <span className="sr">{LIVE}</span>
          <span aria-hidden="true">{n(LIVE)}</span>
        </>
      ),
      cap: "Carnegie Mellon courses on YouTube now",
    },
    {
      big: (
        <>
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
        </>
      ),
      cap: "and wherever else computing reaches",
    },
    {
      big: (
        <>
          <span className="sr">63%</span>
          <span aria-hidden="true">{n(63)}%</span>
        </>
      ),
      cap: "of our mailing list lives outside the U.S. and Canada",
    },
    {
      big: (
        <span className="pbuild">
          build<span className="pcur" aria-hidden="true" />
        </span>
      ),
      cap: "hands-on lessons, in the works",
    },
  ];

  return (
    <ol className="why5g pgrid" ref={ref}>
      {PROMISE.map((x, i) => (
        <li key={x.title} className="wc5">
          <p className={i === 2 ? "wbig wrot" : "wbig"}>{figures[i].big}</p>
          <p className="pcap">{figures[i].cap}</p>
          <h3>{x.title}</h3>
          <p className="wsub">{x.text}</p>
        </li>
      ))}
    </ol>
  );
}
