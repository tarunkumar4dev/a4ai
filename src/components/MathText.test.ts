import { describe, expect, it } from "vitest";
import { renderMathToHtml } from "@/lib/mathRender";

describe("MathText renderMathToHtml", () => {
  it("renders inline $, display $$, \\(...\\), and \\[...\\]", () => {
    expect(renderMathToHtml("Area is $\\pi r^2$")).toContain("katex");
    expect(renderMathToHtml("$$a^2 + b^2 = c^2$$")).toContain("katex-display");
    expect(renderMathToHtml("Find \\(x + 2\\)")).toContain("katex");
    expect(renderMathToHtml("Result: \\[\\frac{1}{2}\\]")).toContain("katex-display");
  });

  it("preserves escaped currency and escapes unsafe HTML", () => {
    const currency = renderMathToHtml("Costs \\$50 and \\$100");
    expect(currency).toBe("Costs $50 and $100");

    const xss = renderMathToHtml("<script>alert(1)</script> $x$");
    expect(xss).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(xss).not.toContain("<script>");
  });
});
