import React, { useMemo } from "react";
import katex from "katex";
import "katex/dist/katex.min.css";

interface MathTextProps {
  text: string;
  className?: string;
}

// Match display delimiters first. Keep escaped dollars inside math and avoid
// treating prices like "$5 and $10" as an inline expression.
const mathPattern = /\\\$|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$(?!\$)((?:\\(?![([]).|[^$\\\n])+?)(?:(?<!\s)\$(?!\d)|\$(?=\s|[.,;:!?)]|$))/g;

function renderText(text: string) {
  const nodes: React.ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(mathPattern)) {
    const [source, block, bracket, paren, inline] = match;
    const index = match.index!;
    nodes.push(text.slice(start, index));
    start = index + source.length;
    if (source === "\\$") {
      nodes.push("$");
      continue;
    }
    const displayMode = block !== undefined || bracket !== undefined;
    try {
      const html = katex.renderToString(block ?? bracket ?? paren ?? inline, {
        displayMode, trust: false, throwOnError: true, strict: "ignore",
      });
      nodes.push(
        <span key={index} className={displayMode ? "block overflow-x-auto" : undefined}
          dangerouslySetInnerHTML={{ __html: html }} />,
      );
    } catch {
      // Preserve an unsupported expression as plain text. Other formulas still render.
      nodes.push(source);
    }
  }
  nodes.push(text.slice(start));
  return nodes;
}

export default function MathText({ text, className = "" }: MathTextProps) {
  const rendered = useMemo(() => renderText(String(text ?? "")), [text]);
  return <span className={className} style={{ whiteSpace: "pre-line" }}>{rendered}</span>;
}
