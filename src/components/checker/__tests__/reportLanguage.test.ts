// Nothing a student or parent reads may carry the machinery words or a hedge.
//
// The report pages are drawn on a canvas and flattened to JPEG, so there is no rendered text to read back
// — by the time it is a PDF it is pixels. The text therefore has two sources and each is checked where it
// still exists as a string: the literals in these files (here), and the model's own words (scanned at
// generation time by answer_checker/report_language.py in the backend, which also owns the word lists).
//
// Why it is worth a test: before the backend guard existed, production had let through appears x5,
// likely x5, might x4, seems x3, perhaps x2, may x1 and reliable x1 — across advice and point reasons.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// One source for the lists: the same module the report scrubs stored text with at draw time.
import { BANNED, HEDGING, isClean, safeText } from "../reportLanguage";

const DIR = join(__dirname, "..");

/** Every file whose strings end up in front of a student or a parent. */
const REPORT_FACING = [
  "advancedReportExport.ts",   // the advanced report PDF
  "markedCopyExport.ts",       // the red-pen copy, also the one sent over WhatsApp
  "markedCopyLayout.ts",       // what the red pen writes on the page
  "parentCopy.ts",             // the WhatsApp message and the parent PDF link
  "reportSummary.ts",          // the figures and the "Topics to focus on" card
  "leaderboardPoster.ts",      // the leaderboard picture teachers share with the class and parents
];



/** Every string and template literal in the source, with `${...}` holes blanked and comments skipped.
 *
 *  One pass rather than a regex, because the two shortcuts both give wrong answers here: stripping
 *  comments first truncates any string containing "//", and matching literals first reads the comments
 *  as code. A comment has to be skipped — this very file's comments name the banned words, and a rule
 *  that fails on its own explanation is no rule.
 */
function literals(src: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  let i = 0, line = 1;
  const quotes = "\"'`";
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") { line++; i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") line++; i++; }
      i += 2;
      continue;
    }
    if (quotes.includes(c)) {
      const start = line;
      let text = "";
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === "\n") line++;
        if (c === "`" && src[i] === "$" && src[i + 1] === "{") {   // blank the hole, keep its newlines
          let depth = 1;
          i += 2;
          while (i < src.length && depth) {
            if (src[i] === "{") depth++;
            else if (src[i] === "}") depth--;
            else if (src[i] === "\n") line++;
            i++;
          }
          text += " ";
          continue;
        }
        text += src[i];
        i++;
      }
      i++;
      out.push({ line: start, text });
      continue;
    }
    i++;
  }
  return out;
}

const hits = (text: string, words: string[]) =>
  words.filter(w => new RegExp(`\\b${w}\\b`, "i").test(text));

describe("report language", () => {
  it.each(REPORT_FACING)("%s prints no machinery word", file => {
    const src = readFileSync(join(DIR, file), "utf8");
    const bad = literals(src)
      .map(l => ({ ...l, found: hits(l.text, BANNED) }))
      .filter(l => l.found.length);
    expect(bad.map(b => `${file}:${b.line} ${b.found.join(",")} → ${b.text.slice(0, 90)}`)).toEqual([]);
  });

  it.each(REPORT_FACING)("%s prints no hedge", file => {
    const src = readFileSync(join(DIR, file), "utf8");
    const bad = literals(src)
      // "May" on its own is the month in a date label (checkedDateLabel), not a hedge.
      .filter(l => l.text !== "May")
      .map(l => ({ ...l, found: hits(l.text, HEDGING) }))
      .filter(l => l.found.length);
    expect(bad.map(b => `${file}:${b.line} ${b.found.join(",")} → ${b.text.slice(0, 90)}`)).toEqual([]);
  });

  // The checker's doubts are the teacher's working. "Needs review", "AI unsure", a confidence level: none is
  // printed on what a student or parent reads — the teacher sees them in the checker view instead.
  const LABELS = ["review", "unsure", "confidence", "confident", "flagged"];

  it.each(REPORT_FACING)("%s prints no review or confidence label", file => {
    const src = readFileSync(join(DIR, file), "utf8");
    const bad = literals(src)
      .map(l => ({ ...l, found: hits(l.text, LABELS) }))
      .filter(l => l.found.length);
    expect(bad.map(b => `${file}:${b.line} ${b.found.join(",")} → ${b.text.slice(0, 90)}`)).toEqual([]);
  });

  // Phase 3: whatever key was used, nothing a parent reads may say it was not the teacher's.
  const KEY_WORDS = ["generated", "answer key", "estimated", "provenance", "teacher_check"];

  it.each(REPORT_FACING)("%s prints no sign the key was not the teacher's", file => {
    const src = readFileSync(join(DIR, file), "utf8");
    const bad = literals(src)
      .map(l => ({ ...l, found: hits(l.text, KEY_WORDS) }))
      .filter(l => l.found.length);
    expect(bad.map(b => `${file}:${b.line} ${b.found.join(",")} → ${b.text.slice(0, 90)}`)).toEqual([]);
  });

  it("drops model text that gives the key away, keeps ordinary subject prose", () => {
    expect(isClean("No answer key was uploaded, so this is estimated.")).toBe(false);
    expect(isClean("Marked against the AI-generated scheme.")).toBe(false);
    expect(isClean("Confidence: low")).toBe(false);
    expect(isClean("The heat generated in the wire is I²Rt.")).toBe(true);
    expect(safeText("Generated key says 9,630", "fallback")).toBe("fallback");
  });

  it("would catch a review label if one came back", () => {
    const src = ['ctx.fillText("Needs review", P, y);', 'const s = "✗ Review";', 'label("AI unsure on 3");'].join("\n");
    expect(literals(src).flatMap(l => hits(l.text, LABELS)).sort()).toEqual(["review", "review", "unsure"]);
  });

  it("would catch a word if one came back", () => {
    // Guards the scanner itself: a test that can only pass is worth nothing. These are the exact lines
    // this change removed from the report.
    const src = [
      'f.label("How reliable is this marking");',
      'f.text("A second AI examiner re-marked it");',
      'const t = "(* grace marks)";',
      'f.text("the student seems to have misread it");',
    ].join("\n");
    const found = literals(src).flatMap(l => hits(l.text, [...BANNED, ...HEDGING]));
    expect(found.sort()).toEqual(["AI", "grace", "reliable", "seems"]);
  });

  it("does not fire on a word that merely contains one", () => {
    // "ai" inside said/detail/explain, "may" inside Maybe, "grace" inside disgrace.
    const src = 'const s = "Maybe said in detail, explain the main idea";';
    expect(literals(src).flatMap(l => hits(l.text, [...BANNED, ...HEDGING]))).toEqual([]);
  });

  it("reads what is printed, not the code around it", () => {
    // graceOf(sheet) is a function in a template hole; the // and /* */ lines never reach a page.
    const src = [
      "// a comment about grace marks and how reliable this is",
      "/* block: the AI might say it seems wrong */",
      "const t = `${graceOf(sheet)} / ${max}`;",
    ].join("\n");
    expect(literals(src).flatMap(l => hits(l.text, [...BANNED, ...HEDGING]))).toEqual([]);
  });
});
