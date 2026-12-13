import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QuestionCard } from "./GeneratedTestView";

it("renders math throughout a newly generated question and its solution guide", () => {
  const root = document.createElement("div");
  const view = createRoot(root);
  flushSync(() => view.render(createElement(QuestionCard, {
    index: 0, showAnswer: true,
    onStatusChange: vi.fn(), onEdit: vi.fn(), onSaveEdit: vi.fn(), onAcceptFix: vi.fn(),
    question: {
      id: "q1", status: "pending", format: "short_answer", options: [], marks: 3,
      chapter: "Polynomials", topic: null, section: null, difficulty: "medium",
      validationStatus: "needs_review", bloomLevel: null, explanation: "",
      text: "Find $x^2$.", correctAnswer: "$4$", modelAnswer: "$2^2=4$",
      markingScheme: [{ step: "Use $x=2$", description: "Square $x$", marks: 3 }],
      commonMistakes: ["Giving $2x$"], acceptableAlternatives: ["Use $x × x$"],
    },
  })));
  expect(root.querySelectorAll(".katex")).toHaveLength(7);
  expect(root.textContent).not.toContain("$");
  view.unmount();
});
