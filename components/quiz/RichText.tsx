"use client";

import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import katex from "katex";
import "katex/dist/katex.min.css";

/** Private-use markers that stand in for inline controls inside the markdown. */
const BLANK_OPEN = "\uE000";
const BLANK_CLOSE = "\uE001";
/** Same idea for math: the LaTeX is pulled out before markdown can mangle it (`_` as italics, `\{` as an escape). */
const MATH_OPEN = "\uE002";
const MATH_CLOSE = "\uE003";
const MARKER_RE = /\uE000(\d+)\uE001|\uE002(\d+)\uE003/g;

/**
 * Math in a prompt: $$...$$ and \[...\] (display), \(...\) and $...$ (inline).
 * A $ only opens math when followed by a non-space and closes when preceded by
 * one and not followed by a digit, so "costs $5 and $10" stays text.
 */
const MATH_RE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?=\S)((?:\\\$|[^$\n])+?)(?<=\S)\$(?!\d)/g;

type MathPiece = { tex: string; display: boolean };

/** Replaces each math span with a marker; returns the text and the pieces. */
export function extractMath(text: string): { text: string; math: MathPiece[] } {
  const math: MathPiece[] = [];
  const out = text.replace(MATH_RE, (_m, dd?: string, bracket?: string, paren?: string, single?: string) => {
    const display = dd !== undefined || bracket !== undefined;
    math.push({ tex: (dd ?? bracket ?? paren ?? single ?? "").trim(), display });
    const marker = `${MATH_OPEN}${math.length - 1}${MATH_CLOSE}`;
    return display ? `\n\n${marker}\n\n` : marker;
  });
  return { text: out, math };
}

function mathHtml(piece: MathPiece): string {
  return katex.renderToString(piece.tex, { displayMode: piece.display, throwOnError: false, output: "html" });
}

/** Rendered math for one piece (display math centred on its own line). */
function MathSpan({ piece }: { piece: MathPiece }) {
  return piece.display ? (
    <span className="block overflow-x-auto my-2 text-center" dangerouslySetInnerHTML={{ __html: mathHtml(piece) }} />
  ) : (
    <span dangerouslySetInnerHTML={{ __html: mathHtml(piece) }} />
  );
}

/** Plain text with math rendered, no markdown: for answer choices and other one-line labels. */
export function MathText({ children }: { children: string }) {
  const { text, math } = extractMath(children ?? "");
  if (math.length === 0) return <>{children}</>;
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(MARKER_RE)) {
    if (m.index! > last) parts.push(text.slice(last, m.index).replace(/\n\n/g, " "));
    parts.push(<MathSpan key={m.index} piece={math[Number(m[2])]!} />);
    last = m.index! + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last).replace(/\n\n/g, " "));
  return <>{parts}</>;
}

export function blankMarker(index: number): string {
  return `${BLANK_OPEN}${index}${BLANK_CLOSE}`;
}

type HastNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** Rehype plugin: split text nodes on blank / math markers into <span data-blank="i"> / <span data-math="i">. */
function rehypeBlanks() {
  const walk = (node: HastNode) => {
    if (!node.children) return;
    const next: HastNode[] = [];
    for (const child of node.children) {
      if (child.type === "text" && child.value && (child.value.includes(BLANK_OPEN) || child.value.includes(MATH_OPEN))) {
        let last = 0;
        for (const m of child.value.matchAll(MARKER_RE)) {
          if (m.index! > last) next.push({ type: "text", value: child.value.slice(last, m.index) });
          const properties = m[1] !== undefined ? { dataBlank: m[1] } : { dataMath: m[2] };
          next.push({ type: "element", tagName: "span", properties, children: [] });
          last = m.index! + m[0].length;
        }
        if (last < child.value.length) next.push({ type: "text", value: child.value.slice(last) });
      } else {
        walk(child);
        next.push(child);
      }
    }
    node.children = next;
  };
  return (tree: HastNode) => walk(tree);
}

/**
 * Renders question prompts / reference answers as GitHub-flavored Markdown —
 * fenced code blocks, tables, lists, bold/italic — instead of flattening
 * everything to a single run of plain text. Styling is applied via arbitrary
 * Tailwind child selectors rather than component overrides so it stays
 * correct across react-markdown's default element choices.
 */
export default function RichText({
  children,
  className = "",
  id,
  blanks,
}: {
  children: string;
  className?: string;
  id?: string;
  /** Inline controls substituted for blankMarker(i) occurrences in the text. */
  blanks?: ReactNode[];
}) {
  if (!children?.trim()) return null;
  const { text, math } = extractMath(children);

  return (
    <div
      id={id}
      className={`overflow-x-auto text-sm leading-relaxed [&_p]:mb-2 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-2 [&_li]:mb-0.5 [&_strong]:font-semibold [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-gray-300 [&_blockquote]:pl-3 [&_blockquote]:text-gray-600 [&_pre]:bg-gray-900 [&_pre]:text-gray-100 [&_pre]:text-xs [&_pre]:rounded [&_pre]:p-3 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_p_code]:bg-gray-100 [&_p_code]:px-1 [&_p_code]:py-0.5 [&_p_code]:rounded [&_p_code]:text-[0.85em] [&_li_code]:bg-gray-100 [&_li_code]:px-1 [&_li_code]:py-0.5 [&_li_code]:rounded [&_li_code]:text-[0.85em] [&_code]:font-mono [&_table]:w-full [&_table]:border-collapse [&_table]:my-2 [&_th]:border [&_th]:border-gray-200 [&_th]:bg-gray-50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_td]:border [&_td]:border-gray-200 [&_td]:px-2 [&_td]:py-1 [&_img]:block [&_img]:w-full [&_img]:max-w-md [&_img]:h-auto [&_img]:mx-auto [&_img]:my-3 [&_img]:rounded [&_img]:border [&_img]:border-gray-200 ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeBlanks]}
        components={{
          span: (props) => {
            const record = props as Record<string, unknown>;
            const blank = record["data-blank"];
            if (blank !== undefined && blanks) return <>{blanks[Number(blank)]}</>;
            const m = record["data-math"];
            if (m !== undefined && math[Number(m)]) return <MathSpan piece={math[Number(m)]!} />;
            const { node, ...rest } = props;
            void node;
            return <span {...rest} />;
          },
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
