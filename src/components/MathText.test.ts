import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderMathToHtml } from "@/lib/mathRender";
import MathText from "./MathText";
import { PointList } from "./checker/AiGradeBreakdown";

function render(text: string) {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(createElement(MathText, { text }));
  return root;
}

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

describe("test generator math", () => {
  it("typesets the polynomial question with both reciprocal fractions", () => {
    const root = render("If $\\alpha$, $\\beta$ are the zeroes of polynomial $p(x) = 6x^2 - 5x - 3$, then find the value of $\\frac{1}{\\alpha} + \\frac{1}{\\beta}$.");
    expect(root.querySelectorAll(".katex")).toHaveLength(4);
    expect(root.querySelectorAll("mfrac")).toHaveLength(2);
    expect(root.querySelector("msup")?.textContent).toBe("x2");
    expect(root.querySelectorAll("mi")[0].textContent).toBe("α");
    expect(root.querySelectorAll("mi")[1].textContent).toBe("β");
  });

  it("handles inline and display delimiters alongside prices", () => {
    const root = render("Pay $5 and $10. \\(x\\) \\[y\\] $$z$$ $ \\triangle ABC $");
    expect(root.textContent).toContain("Pay $5 and $10.");
    expect(root.querySelectorAll(".katex")).toHaveLength(4);
    expect(root.querySelectorAll(".katex-display")).toHaveLength(2);
  });

  it("keeps invalid math and markup inert without losing later formulas", () => {
    const root = render("<img src=x> $\\badcommand$ $\\href{https://example.org}{x}$ $x^2$");
    expect(root.querySelector("img,a")).toBeNull();
    expect(root.textContent).toContain("$\\badcommand$");
    expect(root.querySelector("msup")).toBeTruthy();
  });

  it("renders marking points, key, evidence and explanation", () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(createElement(PointList, { points: [{
      id: "1", text: "Find $x$", expected: "$x=2$", evidence: "$x=3$", reason: "Check $x^2$",
      max_marks: 1, marks_awarded: 0, verdict: "none",
    }] }));
    expect(root.querySelectorAll(".katex")).toHaveLength(4);
  });
});
