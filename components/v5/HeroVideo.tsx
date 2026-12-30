"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Hero background: Walking to the Sky and the campus lawn, from CMU's Campus B-Roll library
 * (cmu.widencollective.com/portals/sjtrw4mo/CampusB-Roll). Decorative, muted and looping, with a pause button.
 * With reduced motion it holds the first frame; the button still lets people play it.
 */
export default function HeroVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    v.muted = true;
    v.defaultMuted = true;
    const mark = () => setPlaying(!v.paused);
    const sync = () => {
      if (q.matches) {
        v.pause();
        v.currentTime = 0;
        mark();
      } else {
        v.play().then(mark, mark);
      }
    };
    v.addEventListener("play", mark);
    v.addEventListener("pause", mark);
    q.addEventListener("change", sync);
    sync();
    return () => {
      v.removeEventListener("play", mark);
      v.removeEventListener("pause", mark);
      q.removeEventListener("change", sync);
    };
  }, []);

  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => setPlaying(false));
    else v.pause();
  };

  return (
    <>
      <video ref={ref} className="hbg" autoPlay muted loop playsInline preload="auto" poster="/v5/hero-mall-poster.jpg" aria-hidden="true">
        <source src="/v5/hero-mall-phone.mp4" media="(max-width: 700px)" type="video/mp4" />
        <source src="/v5/hero-mall.mp4" type="video/mp4" />
      </video>
      <button className="vctl" type="button" aria-label={playing ? "Pause background video" : "Play background video"} onClick={toggle}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d={playing ? "M3.5 2h3v12h-3zM9.5 2h3v12h-3z" : "M4 2l9.5 6L4 14z"} />
        </svg>
      </button>
    </>
  );
}
