"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { CirclePayload } from "@/lib/tutor/prompt";

// "Circle to ask": the lesson content and the tutor panel are separate parts of
// the page, so a circled question is handed from one to the other through here.

export type CircleAsk = CirclePayload & {
  question: string;
  /** Data URL of the circled area; empty when there is no picture (notes). */
  thumbnail: string;
};

type Circle = {
  /** This course has the tutor, so content may offer "Circle to ask". */
  enabled: boolean;
  ask: (a: CircleAsk) => void;
  /** A question not yet picked up by the tutor panel. */
  pending: CircleAsk | null;
  /** Returns the pending question and clears it. */
  take: () => CircleAsk | null;
};

const CircleContext = createContext<Circle>({ enabled: false, ask: () => {}, pending: null, take: () => null });

export function CircleProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [pending, setPending] = useState<CircleAsk | null>(null);
  const pendingRef = useRef<CircleAsk | null>(null);

  const ask = useCallback(
    (a: CircleAsk) => {
      if (!enabled) return;
      pendingRef.current = a;
      setPending(a);
    },
    [enabled],
  );

  const take = useCallback(() => {
    const a = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    return a;
  }, []);

  const value = useMemo(() => ({ enabled, ask, pending, take }), [enabled, ask, pending, take]);
  return <CircleContext.Provider value={value}>{children}</CircleContext.Provider>;
}

export const useCircle = () => useContext(CircleContext);
