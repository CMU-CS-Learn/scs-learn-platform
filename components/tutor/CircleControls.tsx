"use client";

import { useCallback, useEffect, useState } from "react";
import { Eraser, Lasso } from "lucide-react";
import type { CircleState } from "@/components/tutor/CircleOverlay";

// What a viewer of circleable content (slides, notes) keeps and shows for
// "Circle to ask".

/**
 * Drawing mode and the one loop a viewer keeps (with its ask card while that is
 * open). Held by the viewer because overlays can unmount.
 */
export function useCircleSession() {
  const [drawing, setDrawing] = useState(false);
  const [circle, setCircle] = useState<CircleState | null>(null);
  const stopDrawing = useCallback(() => setDrawing(false), []);

  // Esc cancels: closes the ask card (dropping its loop) and leaves drawing mode.
  const cardOpen = Boolean(circle?.capture);
  useEffect(() => {
    if (!drawing && !cardOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setCircle((c) => (c?.capture ? null : c));
      setDrawing(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawing, cardOpen]);

  const toggleDrawing = () => {
    if (drawing) setCircle((c) => (c?.capture ? null : c));
    setDrawing((d) => !d);
  };

  return { drawing, circle, setCircle, stopDrawing, toggleDrawing };
}

/** The Clear and "Circle to ask" buttons. */
export function CircleButtons({
  drawing,
  circle,
  setCircle,
  toggleDrawing,
}: ReturnType<typeof useCircleSession>) {
  return (
    <>
      {circle && !circle.capture && (
        <button
          type="button"
          onClick={() => setCircle(null)}
          className="inline-flex items-center gap-1.5 rounded px-2 py-1 font-semibold btn-fill-gray-100"
        >
          <Eraser size={14} aria-hidden /> Clear
        </button>
      )}
      <button
        type="button"
        onClick={toggleDrawing}
        aria-pressed={drawing}
        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2 py-1 font-semibold ${
          drawing ? "bg-primary text-white btn-fill-primary-dark" : "btn-fill-gray-100"
        }`}
      >
        <Lasso size={14} aria-hidden /> Circle to ask
      </button>
    </>
  );
}
