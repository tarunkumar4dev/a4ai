// Static scan: any banned word in a rendered UI string on the teacher-facing copy-checking
// dashboard fails this test. Hardcoded source strings slip past the backend runtime guard
// (answer_checker/report_language.py), which only touches model-generated free text — this
// catches them in CI instead of waiting for a founder screenshot.
//
// Approach: deny-list.
// Scan the entire `src/` tree for banned-word patterns, then exclude ONLY the files or
// directories that are intentionally AI-branded (marketing surfaces, the AI Sarthi
// chatbot, the test-generator feature, etc.). This keeps the regression guard honest:
// any NEW file added anywhere under src/ is scanned by default, and only the explicit
// exceptions listed below are allowed to use AI-tell wording.
//
// Known limitation (backlog, not fixed here):
// The per-line scanner handles same-line JSX text and "pure text" continuation lines
// but can miss a sentence that spans a JSX {expression} across lines, e.g.
//   <p>foo
//     {bar}
//     baz
//   </p>
// where "baz" sits on a line following a code expression. A proper fix would parse
// TSX with the TypeScript compiler API for 100% accurate JSX text extraction. Pick
// that up if more multi-line regressions are found — overkill for now at ~99%
// coverage of realistic rendered strings.

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Whole-word matches, case-insensitive. "AI" must not fire inside "said", "air", "detail".
// "grace marks?" is NOT in this list — it's the teacher's own control, kept on the dashboard
// by founder decision; the backend report_language.py still drops it from any parent/student
// report text at save time.
const BANNED = ["AI", "A\\.I\\.", "artificial intelligence", "unsure", "not sure",
  "confidence", "reliable", "reliability", "unreliable", "disputed", "dispute"];
const BANNED_RE = new RegExp(`\\b(${BANNED.join("|")})\\b`, "i");

// Everything under src/, with a few top-level directories excluded wholesale.
const ROOT = "src";

// Deny-list — paths (relative to the repo root, forward slashes) that may contain
// banned words legitimately. Each entry is either an exact file path, or a directory
// prefix ending in "/" that excludes everything under it.
//
// This list is reviewable, specific, and narrow: a whole top-level directory is only
// excluded when EVERY file in it is intentionally AI-branded (landing, chat).
const EXEMPT: string[] = [
  // ─── The regression guard itself + the banlist it defines ───
  "src/components/checker/dashboardLanguage.test.ts",   // this file
  "src/components/checker/reportLanguage.ts",            // defines BANNED / HEDGING

  // ─── Marketing / public pages (AI-branded by design) ───
  "src/components/FAQ.tsx",
  // Footer.tsx: global "AI Paper Checker" link in the site footer — product/feature
  // naming (what the checker is called as a product), not a checking-output
  // uncertainty signal. Same category as the landing-page marketing and the "AI
  // Generator" test-gen tab, not the same as "AI was unsure about this answer".
  // Founder call 19-Dec-2026: keep.
  "src/components/Footer.tsx",
  "src/components/Navbar.tsx",
  "src/components/LandingFeatures.tsx",
  "src/components/landing/",                             // all landing slides / cards
  "src/pages/LandingPage.tsx",
  "src/pages/FeaturesPage.tsx",
  "src/pages/product/PricingPage.tsx",
  "src/components/pricing/",                             // custom plan builder on /pricing
  "src/lib/pricing/",
  "src/pages/company/",                                  // careers, privacy
  "src/pages/legal/",                                    // terms
  "src/pages/Rules.tsx",
  "src/pages/Resource.tsx",

  // ─── AI Sarthi chatbot (an openly-branded AI assistant surface) ───
  "src/components/chat/",

  // ─── DashboardSidebar — the "AI" nav badge is intentional branding ───
  "src/components/DashboardSidebar.tsx",

  // ─── Test generator feature (different product area; founder scope is copy-checking) ───
  "src/components/TestGeneratorForm.tsx",
  "src/components/GeneratedTestView.tsx",
  "src/components/AddManualQuestionModal.tsx",
  "src/components/ErrorMessage.tsx",
  "src/components/ModuleCreator.tsx",
  "src/components/teacher/MyTestsView.tsx",
  "src/components/teacher/WorksheetGenerator.tsx",
  // QuestionAnalysis.tsx: "AI-checked copies" / "checked with AI" (lines 49, 70) —
  // data-provenance wording in the teacher analytics page that names where those
  // numbers came from (copies that went through the checker). Not an uncertainty
  // admission inside the checking output. Founder call 19-Dec-2026: keep.
  "src/components/teacher/analytics/QuestionAnalysis.tsx",
  "src/components/voice/",                               // voice agent, different feature
  "src/pages/TestGeneratorPage.tsx",
  // TeacherDashboardPage.tsx: dashboard discovery tiles use "AI Paper Checker" /
  // "AI Teaching Tools" / "AI SUPERPOWERS" branding on the teacher's landing
  // screen. That is product / feature naming, not a checking-output uncertainty
  // signal. Same category as the landing-page marketing, "AI Sarthi" chatbot,
  // DashboardSidebar "AI" nav chip and the test-generator "AI Generator" tab —
  // NOT the same as "AI was unsure about this answer", which is what this
  // regression guard exists for. Founder call 19-Dec-2026: keep.
  "src/pages/TeacherDashboardPage.tsx",
  "src/pages/DashboardPage.tsx",
  "src/pages/ModulesPage.tsx",
  "src/pages/StudentPortalPage.tsx",
  "src/pages/admin/",
  "src/pages/payment/",
  "src/pages/practice/",
  "src/pages/teacher/CommunityQuizCreatePage.tsx",

  // ─── Hooks / libs / services that belong to the test-generator and other surfaces ───
  "src/hooks/useTestGenerator.ts",
  "src/lib/api.ts",
  "src/lib/assignments.ts",
  "src/lib/contestImportApi.ts",
  "src/lib/formErrors.ts",
  "src/lib/myTestsApi.ts",
  "src/lib/pdfCompress.ts",
  "src/lib/schema.ts",
  "src/lib/submissionFiles.ts",
  "src/lib/teacherAnalytics.ts",
  "src/lib/teacherNav.ts",
  "src/lib/testGenDraft.ts",
  "src/lib/uploadLink/teacher.ts",
  "src/lib/agent/",                                      // agent / voice contract
  // dailyQuotes.ts: the founder's teacher / student quote lists, kept word for word (24-Dec-2026 brief: "exactly as
  // written") — "confidence for life", "Confidence follows", "unsure of the basics" are encouragement, not a
  // checking-output uncertainty signal.
  "src/lib/dailyQuotes.ts",

  // ─── Attendance / HOD (different feature, has "AI & ML Lab" as a room name) ───
  "src/components/attendance/HODAttendanceDashboard.tsx",

  // ─── Resources / Blog (marketing content, not dashboard) ───
  "src/pages/Resources/",

  // ─── Answer-key import (admin-only; "Confidence" appears in validator error text
  //      for a field in the imported JSON schema — used only by AnswerKeyImportPanel) ───
  "src/lib/answerKeyImport.ts",

  // ─── NCERT flashcard content — physics/chemistry domain terms like "reliable
  //      digits" in a measurement context; nothing to do with marking confidence ───
  "src/data/",
];

// Walk `src/` recursively and collect .ts / .tsx files, using forward slashes.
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
  walk(root);
  return out.map(p => p.replace(/\\/g, "/"));
}

// Whether a relative path is exempt (either listed outright or under a listed prefix).
const isExempt = (rel: string): boolean =>
  EXEMPT.some(e => e.endsWith("/") ? rel.startsWith(e) : rel === e);

// Test files render nothing. Fixtures hold sample text, not shipped UI.
const isTestOrFixture = (p: string) => /\.test\.ts$/.test(p) || /__tests__\//.test(p) || /\/fixtures\//.test(p);

// Strip source comments so a comment explaining the banlist doesn't fail the test.
// Newlines inside block comments are preserved so line numbers stay accurate.
function stripComments(src: string): string {
  let out = "", i = 0;
  while (i < src.length) {
    const c = src[i], next = src[i + 1];
    if (c === "/" && next === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && next === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    if (c === "'") { out += c; i++; while (i < src.length && src[i] !== "'") { if (src[i] === "\\") out += src[i++]; out += src[i++]; } out += src[i++] ?? ""; continue; }
    if (c === '"') { out += c; i++; while (i < src.length && src[i] !== '"') { if (src[i] === "\\") out += src[i++]; out += src[i++]; } out += src[i++] ?? ""; continue; }
    if (c === "`") { out += c; i++; while (i < src.length && src[i] !== "`") { if (src[i] === "\\") out += src[i++]; out += src[i++]; } out += src[i++] ?? ""; continue; }
    out += c; i++;
  }
  return out;
}

// A short string of program-internal tokens (enum values, status strings, config keys)
// passed to the compiler, not rendered. "ai" as a status enum, no spaces.
const isIdentifierLikeString = (s: string): boolean => {
  const body = s.slice(1, -1);
  return body.length <= 32 && /^[a-z][a-z0-9_-]*$/.test(body);
};

// Line-by-line scanner. Each line's rendered text comes from three sources, and we scan each
// kind separately so a code identifier like `q.reliability` on a line of JSX attributes does
// not trip the check for "reliability" in a JSX child text.
//
// Kinds:
//   1. String literal  ("…" / '…')  — unless it's a program-internal token like "ai".
//   2. Template literal (`…`) — its ${…} expressions are code; the surrounding text is rendered.
//   3. JSX text on the SAME line — content between `>` and `<`, with no `<`, `>`, `{`, `}` inside.
//   4. A continuation line of JSX child text — a line with NO code punctuation at all, just
//      words, spaces and punctuation marks. This catches the multi-line case
//      `<p>\n  Some AI text here.\n</p>` where kind (3) stops at the newline.
function scanFile(path: string): { line: number; text: string; word: string }[] {
  const src = readFileSync(path, "utf-8");
  const stripped = stripComments(src);
  const originalLines = src.split(/\r?\n/);
  const strippedLines = stripped.split(/\r?\n/);
  const out: { line: number; text: string; word: string }[] = [];
  for (let i = 0; i < strippedLines.length; i++) {
    const line = strippedLines[i];
    const pieces: string[] = [];

    for (const m of line.match(/"([^"\\]|\\.)*"|'([^'\\]|\\.)*'/g) || []) {
      if (!isIdentifierLikeString(m)) pieces.push(m);
    }
    for (const m of line.match(/`([^`\\]|\\.)*`/g) || []) {
      pieces.push(m.replace(/\$\{[^}]*\}/g, ""));
    }
    for (const m of line.match(/>[^<>{}]*</g) || []) {
      const before = line.slice(0, line.indexOf(m));
      if (!/[A-Za-z/]\s*$/.test(before)) continue;
      if (!/[A-Za-z]/.test(m)) continue;
      pieces.push(m);
    }

    // Kind 4 — a continuation line of JSX child text. No code punctuation, enough letters
    // to look like a sentence. "Pure text" lines in well-formatted TSX:
    //   - Contain no < > { } " ' ` = ; ( ) [ ] (JSX siblings and code all use these)
    //   - Have at least one word of 3+ letters to avoid bare punctuation/decoration lines
    const bare = line.trim();
    if (bare && !/[<>{}"'`=;()[\]]/.test(bare) && /[A-Za-z]{3,}/.test(bare)) {
      pieces.push(bare);
    }

    for (const piece of pieces) {
      const hit = BANNED_RE.exec(piece);
      if (hit) out.push({ line: i + 1, text: originalLines[i].trim(), word: hit[0] });
    }
  }
  return out;
}

// The set of files actually scanned.
const scannedFiles = (): string[] => {
  const all = tsFilesUnder(ROOT);
  return all
    .map(f => relative(".", f).replace(/\\/g, "/"))
    .filter(f => !isTestOrFixture(f))
    .filter(f => !isExempt(f))
    .sort();
};

describe("teacher-facing surfaces — no AI-tell language", () => {
  it("scans a broad set of files and still covers the copy-checking dashboard", () => {
    const files = scannedFiles();
    // Deny-list: many more files than the earlier allow-list scanned.
    expect(files.length).toBeGreaterThan(50);
    // Core copy-checking surface is in-scope.
    expect(files.some(f => f.includes("CheckSessionView"))).toBe(true);
    expect(files.some(f => f.includes("CheckLeaderboard"))).toBe(true);
    expect(files.some(f => f.includes("CopyChecker.tsx"))).toBe(true);
    expect(files.some(f => f.includes("AiGradeBreakdown"))).toBe(true);
    expect(files.some(f => f.includes("CopySubmissionsTab"))).toBe(true);
    // All the files this fix edited outside src/components/checker — these were the
    // "blind spot" the deny-list approach closes:
    expect(files.some(f => f.endsWith("src/lib/uploadLink/status.ts"))).toBe(true);
    expect(files.some(f => f.endsWith("src/lib/contestImportMock.ts"))).toBe(true);
  });

  it("explicitly intentionally-branded files are excluded (deny-list is in effect)", () => {
    const files = scannedFiles();
    // Sanity: the known AI-branded files must NOT appear in the scanned set.
    const mustBeExempt = [
      "src/components/chat/StaticSarthi.tsx",
      "src/components/DashboardSidebar.tsx",
      "src/components/Footer.tsx",
      "src/components/Navbar.tsx",
      "src/components/TestGeneratorForm.tsx",
      "src/components/GeneratedTestView.tsx",
      "src/components/ModuleCreator.tsx",
      "src/pages/LandingPage.tsx",
      "src/pages/TestGeneratorPage.tsx",
    ];
    for (const f of mustBeExempt) expect(files).not.toContain(f);
  });

  it("no banned word appears in any rendered string or JSX text", () => {
    const violations: { file: string; line: number; text: string; word: string }[] = [];
    for (const file of scannedFiles()) {
      for (const hit of scanFile(file)) violations.push({ file, ...hit });
    }
    if (violations.length) {
      const lines = violations.map(v => `  ${v.file}:${v.line}  (${v.word})  ${v.text}`);
      throw new Error(`Banned word on a teacher-facing surface (${violations.length}):\n${lines.join("\n")}`);
    }
  });
});
