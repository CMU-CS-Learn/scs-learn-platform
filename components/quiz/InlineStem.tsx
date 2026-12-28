"use client";

import type { ReactNode } from "react";
import RichText, { blankMarker } from "@/components/quiz/RichText";

/**
 * Question stem with inline controls, rendered as markdown so prompts keep
 * their code blocks, bold, lists, etc. Each part is either prompt text or a
 * control placed at that spot.
 */
export function MarkdownStem({ parts }: { parts: (string | ReactNode)[] }) {
  const blanks: ReactNode[] = [];
  let text = "";
  for (const part of parts) {
    if (typeof part === "string") text += part;
    else {
      text += blankMarker(blanks.length);
      blanks.push(part);
    }
  }
  return (
    <RichText className="font-medium" blanks={blanks}>
      {text}
    </RichText>
  );
}

/** Flowing question stem — text and inline controls on the same line(s). */
export function InlineStem({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      className={`text-sm font-medium leading-relaxed whitespace-pre-wrap ${className}`}
    >
      {children}
    </p>
  );
}

export function inlineTextInputClass(disabled: boolean): string {
  return `inline-block align-baseline min-w-[5rem] max-w-[12rem] mx-0.5 px-2 py-0.5 text-sm font-normal border border-gray-300 bg-white outline-none focus:border-primary/50 ${
    disabled ? "text-gray-700" : "text-gray-900"
  }`;
}

export function inlineSelectClass(disabled: boolean): string {
  return `inline-block align-baseline max-w-full mx-0.5 px-1.5 py-0.5 text-sm font-normal border border-gray-300 bg-white outline-none focus:border-primary/50 ${
    disabled ? "text-gray-700" : "text-gray-900"
  }`;
}
