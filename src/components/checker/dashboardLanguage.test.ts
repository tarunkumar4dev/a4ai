// Static scan: any banned word in a rendered UI string on the teacher-facing copy-checking
// dashboard fails this test. Hardcoded source strings slip past the backend runtime guard
// (answer_checker/report_language.py), which only touches model-generated free text — this
// catches them in CI instead of waiting for a founder screenshot.
//
// Scope — the teacher-facing copy-checking surface (CopyChecker, CheckSessionView and the
// components it renders, plus the Copy Submissions tab that reuses the same labels):
//   src/components/checker/**            (all files under here are part of the surface)
//   src/components/teacher/copySubmissions/**
//   src/lib/uploadLink/status.ts         (REVIEW_LABEL, rendered in the above)
//   src/lib/contestImportMock.ts         (the Upload PDF → Contest mock job's messages)
//
// What this test does NOT cover (today):
//   - Marketing / public pages (landing, FAQ, Footer, Nav), where "AI" is deliberate branding
//     and a separate founder decision.
//   - AI Sarthi chatbot (an openly-branded AI assistant surface).
//   - The test generator form, worksheets and other product areas — separate scope.
// Each is listed as a follow-up in the fix inventory, not addressed here.

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Whole-word matches, case-insensitive. "AI" must not fire inside "said", "air", "detail";
// "may" (a different banned list, handled by reportLanguage) is not here.
const BANNED = ["AI", "A\\.I\\.", "artificial intelligence", "unsure", "not sure",
  "confidence", "reliable", "reliability", "unreliable", "disputed", "dispute",
  "grace marks?"];
const BANNED_RE = new RegExp(`\\b(${BANNED.join("|")})\\b`, "i");

// The dashboard surface.
const ROOTS = [
  "src/components/checker",
  "src/components/teacher/copySubmissions",
];
// Single files that render into the above surface.
const FILES = [
  "src/lib/uploadLink/status.ts",
  "src/lib/contestImportMock.ts",
];

// Files that legitimately define or test the banlist itself and are exempt:
//   - reportLanguage.ts exports the BANNED / HEDGING constants.
//   - *.test.ts files test the dashboard, not render in it.
//   - dashboardLanguage.test.ts is this file.
//   - markedCopy* layout tests / fixtures contain sample rendered text.
const EXEMPT_FILENAMES = new Set([
  "reportLanguage.ts",            // defines the banlist
  "dashboardLanguage.test.ts",    // this file
]);
const isTestFile = (p: string) => /\.test\.ts$/.test(p) || /__tests__\//.test(p) || /\/fixtures\//.test(p);

// Walk a directory recursively and collect .ts / .tsx files.
function tsFilesUnder(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(name)) out.push(full);
    }
  };
  try { walk(root); } catch { /* missing root: let the test report an empty surface explicitly */ }
  return out;
}

// Strip source comments so a comment that explains the banlist does not fail the test.
// Newlines INSIDE block comments are kept so line numbers in violations match the real
// source. Strings and template literals are kept intact — those are what we scan.
function stripComments(src: string): string {
  let out = "", i = 0;
  while (i < src.length) {
    const c = src[i], next = src[i + 1];
    // line comment: skip to the newline (but keep the newline itself)
    if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    // block comment: drop everything except newlines
    if (c === "/" && next === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    // single-quoted string
    if (c === "'") { out += c; i++; while (i < src.length && src[i] !== "'") { if (src[i] === "\\") out += src[i++]; out += src[i++]; } out += src[i++] ?? ""; continue; }
    // double-quoted string
    if (c === '"') { out += c; i++; while (i < src.length && src[i] !== '"') { if (src[i] === "\\") out += src[i++]; out += src[i++]; } out += src[i++] ?? ""; continue; }
    // template literal (kept whole, including ${expr}; the scanner strips ${expr} later)
    if (c === "`") { out += c; i++; while (i < src.length && src[i] !== "`") { if (src[i] === "\\") out += src[i++]; out += src[i++]; } out += src[i++] ?? ""; continue; }
    out += c; i++;
  }
  return out;
}

// A short string of program-internal tokens (enum values, status strings, config keys)
// passed to the compiler, not rendered. "ai" as a status enum, "grace_marks" as a
// column name, etc. One lowercase word, or words joined by -_, with no spaces.
const isIdentifierLikeString = (s: string): boolean => {
  const body = s.slice(1, -1);                   // strip quotes
  return body.length <= 32 && /^[a-z][a-z0-9_-]*$/.test(body);
};

// Scan one file for banned words anywhere inside RENDERED text — a string literal
// (double-quoted or single-quoted) that is not program-internal (see above), a
// template literal's TEXT parts (with ${expressions} removed, so an identifier
// inside an expression does not fire), or JSX text content between a > and a <.
function scanFile(path: string): { line: number; text: string; word: string }[] {
  const src = readFileSync(path, "utf-8");
  const stripped = stripComments(src);
  const originalLines = src.split(/\r?\n/);
  const strippedLines = stripped.split(/\r?\n/);
  const out: { line: number; text: string; word: string }[] = [];
  for (let i = 0; i < strippedLines.length; i++) {
    const line = strippedLines[i];
    const pieces: string[] = [];

    // Single-quoted and double-quoted string literals: skip the enum/key ones.
    for (const m of line.match(/"([^"\\]|\\.)*"|'([^'\\]|\\.)*'/g) || []) {
      if (!isIdentifierLikeString(m)) pieces.push(m);
    }

    // Template literals: strip every ${...} expression (an identifier there is
    // code, not rendered text), keep the surrounding text.
    for (const m of line.match(/`([^`\\]|\\.)*`/g) || []) {
      pieces.push(m.replace(/\$\{[^}]*\}/g, ""));
    }

    // JSX text content between > and <, with no further < > { } inside — avoids
    // catching a `for (...)` line that happens to have > and < on it.
    for (const m of line.match(/>[^<>{}]*</g) || []) {
      // Needs at least one letter to be real text, and the > must look like
      // the close of a JSX open tag — a preceding letter or /.
      const before = line.slice(0, line.indexOf(m));
      if (!/[A-Za-z/]\s*$/.test(before)) continue;
      if (!/[A-Za-z]/.test(m)) continue;
      pieces.push(m);
    }

    for (const piece of pieces) {
      const hit = BANNED_RE.exec(piece);
      if (hit) out.push({ line: i + 1, text: originalLines[i].trim(), word: hit[0] });
    }
  }
  return out;
}

const allTargetFiles = (): string[] => {
  const files = new Set<string>();
  for (const r of ROOTS) for (const f of tsFilesUnder(r)) files.add(f);
  for (const f of FILES) files.add(f);
  const final: string[] = [];
  for (const f of files) {
    const rel = relative(".", f).replace(/\\/g, "/");
    const name = rel.split("/").pop() ?? "";
    if (EXEMPT_FILENAMES.has(name)) continue;
    if (isTestFile(rel)) continue;
    final.push(rel);
  }
  return final.sort();
};

describe("teacher-facing dashboard — no AI-tell language", () => {
  it("scans a non-empty set of dashboard files", () => {
    const files = allTargetFiles();
    // Sanity: we must have found at least the main components, or the roots moved.
    expect(files.length).toBeGreaterThan(5);
    expect(files.some(f => f.includes("CheckSessionView"))).toBe(true);
    expect(files.some(f => f.includes("CheckLeaderboard"))).toBe(true);
    expect(files.some(f => f.includes("CopyChecker"))).toBe(true);
  });

  it("no banned word appears in any rendered string or JSX text", () => {
    const violations: { file: string; line: number; text: string; word: string }[] = [];
    for (const file of allTargetFiles()) {
      for (const hit of scanFile(file)) violations.push({ file, ...hit });
    }
    if (violations.length) {
      // Print a clean table so the failure reads like a code-review comment.
      const lines = violations.map(v => `  ${v.file}:${v.line}  (${v.word})  ${v.text}`);
      throw new Error(`Banned word on the teacher-facing dashboard (${violations.length}):\n${lines.join("\n")}`);
    }
  });
});
