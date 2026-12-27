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
      return renderMathToHtml(String(text ?? ""));
    } catch {
      return escHtml(String(text ?? ""));
    }
  }, [text]);

  return (
    <span
      className={className}
      style={{ whiteSpace: "pre-line" }}
      dangerouslySetInnerHTML={{ __html: rendered }}
    />
  );
};

export default MathText;
