// src/components/MathText.tsx
// KaTeX-based LaTeX renderer — supports inline ($...$, \(...\)) and display ($$...$$, \[...\]) math
import { useMemo } from "react";
import "katex/dist/katex.min.css";
import { escHtml, renderMathToHtml } from "@/lib/mathRender";

interface MathTextProps {
  text: string;
  className?: string;
}

const MathText = ({ text, className = "" }: MathTextProps) => {
  const rendered = useMemo(() => {
    try {
      return renderMathToHtml(text);
    } catch {
      return escHtml(text);
    }
  }, [text]);

  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: rendered }}
    />
  );
};

export default MathText;
