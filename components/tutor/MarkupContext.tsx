"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { Mark } from "@/lib/tutor/marks";
import type { ViewPayload } from "@/lib/tutor/prompt";

// "Tutor marks up the page": the lesson viewers and the tutor panel are
// separate parts of the page. Viewers report the page the student has open, and
// the panel hands the answer's marks back to them, both through here.

export type PlacedMark = Mark & {
  id: string;
  blockId: string;
  /** PDF page range the mark's words are looked for in; null for notes. */
  pages: [number, number] | null;
};

export type ViewSource = {
  blockId: string;
  el: HTMLElement;
  /** What is open in `el` right now; null when it can't be read yet. */
  read: () => ViewPayload | null;
};

type ScrollHandler = (m: PlacedMark) => void;

type Markup = {
  /** This course has the tutor, so content reports itself and shows marks. */
  enabled: boolean;
  /** Returns the function that removes the registration. */
  register: (v: ViewSource) => () => void;
  /** The source showing the most height in the window, read now. */
  currentView: () => ViewPayload | null;
  marks: PlacedMark[];
  setMarks: (m: PlacedMark[]) => void;
  addMark: (m: PlacedMark) => void;
  clear: () => void;
  /** A viewer that can scroll to its marks says how; returns the remover. */
  registerScroll: (blockId: string, handler: ScrollHandler) => () => void;
  /** Scrolls the mark's viewer to it; null when no viewer can scroll. */
  scrollTo: ScrollHandler | null;
};

const noop = () => {};

const MarkupContext = createContext<Markup>({
  enabled: false,
  register: () => noop,
  currentView: () => null,
  marks: [],
  setMarks: noop,
  addMark: noop,
  clear: noop,
  registerScroll: () => noop,
  scrollTo: null,
});

export function MarkupProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [marks, setMarks] = useState<PlacedMark[]>([]);
  const [scrollers, setScrollers] = useState<ReadonlyMap<string, ScrollHandler>>(new Map());
  // A ref: registering must not re-render, and views are read only on demand.
  const sources = useRef(new Map<string, ViewSource>());

  const register = useCallback(
    (v: ViewSource) => {
      if (!enabled) return noop;
      sources.current.set(v.blockId, v);
      return () => {
        if (sources.current.get(v.blockId) === v) sources.current.delete(v.blockId);
      };
    },
    [enabled],
  );

  const currentView = useCallback(() => {
    if (!enabled) return null;
    const middle = window.innerHeight / 2;
    let best: ViewSource | null = null;
    let bestVisible = 0;
    let bestDistance = Infinity;
    for (const source of sources.current.values()) {
      const r = source.el.getBoundingClientRect();
      // Hidden elements measure zero.
      const visible = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0);
      if (!r.width || visible <= 0) continue;
      // Ties (two sources filling the same height) go to the more central one.
      const distance = Math.abs(r.top + r.height / 2 - middle);
      if (visible > bestVisible || (visible === bestVisible && distance < bestDistance)) {
        best = source;
        bestVisible = visible;
        bestDistance = distance;
      }
    }
    return best?.read() ?? null;
  }, [enabled]);

  const addMark = useCallback((m: PlacedMark) => setMarks((all) => [...all, m]), []);
  const clear = useCallback(() => setMarks([]), []);

  const registerScroll = useCallback(
    (blockId: string, handler: ScrollHandler) => {
      if (!enabled) return noop;
      setScrollers((all) => new Map(all).set(blockId, handler));
      return () =>
        setScrollers((all) => {
          if (all.get(blockId) !== handler) return all;
          const rest = new Map(all);
          rest.delete(blockId);
          return rest;
        });
    },
    [enabled],
  );

  const scrollTo = useMemo(
    () => (scrollers.size ? (m: PlacedMark) => scrollers.get(m.blockId)?.(m) : null),
    [scrollers],
  );

  const value = useMemo(
    () => ({ enabled, register, currentView, marks, setMarks, addMark, clear, registerScroll, scrollTo }),
    [enabled, register, currentView, marks, addMark, clear, registerScroll, scrollTo],
  );
  return <MarkupContext.Provider value={value}>{children}</MarkupContext.Provider>;
}

export const useMarkup = () => useContext(MarkupContext);
