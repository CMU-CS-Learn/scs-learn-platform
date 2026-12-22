"use client";

import type { ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Private-use markers that stand in for inline controls inside the markdown. */
const BLANK_OPEN = "\uE000";
const BLANK_CLOSE = "\uE001";
const BLANK_RE = /\uE000(\d+)\uE001/g;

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

/** Rehype plugin: split text nodes on blank markers into <span data-blank="i">. */
function rehypeBlanks() {
  const walk = (node: HastNode) => {
    if (!node.children) return;
    const next: HastNode[] = [];
    for (const child of node.children) {
      if (child.type === "text" && child.value && child.value.includes(BLANK_OPEN)) {
        let last = 0;
        for (const m of child.value.matchAll(BLANK_RE)) {
          if (m.index! > last) next.push({ type: "text", value: child.value.slice(last, m.index) });
          next.push({ type: "element", tagName: "span", properties: { dataBlank: m[1] }, children: [] });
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

  return (
    <div
      id={id}
      className={`overflow-x-auto text-sm leading-relaxed [&_p]:mb-2 [&_p:last-child]:mb-0 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-2 [&_li]:mb-0.5 [&_strong]:font-semibold [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-gray-300 [&_blockquote]:pl-3 [&_blockquote]:text-gray-600 [&_pre]:bg-gray-900 [&_pre]:text-gray-100 [&_pre]:text-xs [&_pre]:rounded [&_pre]:p-3 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_p_code]:bg-gray-100 [&_p_code]:px-1 [&_p_code]:py-0.5 [&_p_code]:rounded [&_p_code]:text-[0.85em] [&_li_code]:bg-gray-100 [&_li_code]:px-1 [&_li_code]:py-0.5 [&_li_code]:rounded [&_li_code]:text-[0.85em] [&_code]:font-mono [&_table]:w-full [&_table]:border-collapse [&_table]:my-2 [&_th]:border [&_th]:border-gray-200 [&_th]:bg-gray-50 [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold [&_td]:border [&_td]:border-gray-200 [&_td]:px-2 [&_td]:py-1 [&_img]:block [&_img]:w-full [&_img]:max-w-md [&_img]:h-auto [&_img]:mx-auto [&_img]:my-3 [&_img]:rounded [&_img]:border [&_img]:border-gray-200 ${className}`}
    >
      {blanks ? (
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={[rehypeBlanks]}
          components={{
            span: (props) => {
              const i = (props as Record<string, unknown>)["data-blank"];
              if (i !== undefined) return <>{blanks[Number(i)]}</>;
              const { node, ...rest } = props;
              void node;
              return <span {...rest} />;
            },
          }}
        >
          {children}
        </ReactMarkdown>
      ) : (
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{children}</ReactMarkdown>
      )}
    </div>
  );
}
