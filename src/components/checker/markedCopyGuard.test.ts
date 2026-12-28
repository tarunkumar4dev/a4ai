// @vitest-environment jsdom
import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { MARKED_COPY_TAG, isMarkedCopy } from "./markedCopyGuard";

const pdf = (name: string, creator?: string) => {
  const doc = new jsPDF();
  if (creator) doc.setProperties({ creator });
  doc.text("Q1", 10, 10);
  return new File([doc.output("arraybuffer")], name, { type: "application/pdf" });
};

describe("isMarkedCopy", () => {
  it.each([
    "Unit Test_Ranvir_marked.pdf",
    "question_3239999 (1)_Ranvir_marked (2).pdf",
    "question_3239999_1_Ranvir_marked_Ranvir_marked__Ranvir_marked_1.pdf",
  ])("refuses %s by its name", async name => {
    expect(await isMarkedCopy(pdf(name))).toBe(true);
  });

  it("refuses a renamed marked copy by its PDF properties", async () => {
    expect(await isMarkedCopy(pdf("paper.pdf", MARKED_COPY_TAG))).toBe(true);
  });

  it.each(["question paper.pdf", "most marked questions.pdf", "answers_markedimportant.pdf"])(
    "lets %s through", async name => {
      expect(await isMarkedCopy(pdf(name))).toBe(false);
    });

  it("does not look at photos", async () => {
    expect(await isMarkedCopy(new File(["x"], "page_marked.jpg", { type: "image/jpeg" }))).toBe(false);
  });
});
