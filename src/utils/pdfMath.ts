// src/utils/pdfMath.ts
// Plain-text maths and assignment marks helpers for the client-side jsPDF fallback (testPdfExporter.ts).
// Mirrors the backend export (app/services/export_service.py `_resolve_braced_latex`, assignment_export.py).

/** s[i] is "{": the text inside the matching "}" (nested braces counted) and the index after it, or null if unclosed. */
function braceArg(s: string, i: number): { inner: string; end: number } | null {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "{") depth++;
    else if (s[j] === "}") {
      depth--;
      if (depth === 0) return { inner: s.slice(i + 1, j), end: j + 1 };
    }
  }
  return null;
}

/** Replace every `head` followed by `nargs` balanced {..} groups. A [^}]* regex stops at the FIRST "}", so
 *  \sqrt{r^{2}+h^{2}} used to close early and leave a stray caret and a misplaced bracket. */
function subBraced(
  text: string,
  head: RegExp,
  nargs: number,
  build: (m: RegExpExecArray, ...args: string[]) => string,
): string {
  const re = new RegExp(head.source, "g");
  let out = "";
  let pos = 0;
  for (;;) {
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) return out + text.slice(pos);
    let j = m.index + m[0].length;
    const args: string[] = [];
    let ok = true;
    for (let k = 0; k < nargs; k++) {
      while (text[j] === " ") j++;
      const g = text[j] === "{" ? braceArg(text, j) : null;
      if (!g) { ok = false; break; }
      args.push(g.inner);
      j = g.end;
    }
    if (!ok) {
      out += text.slice(pos, m.index + m[0].length);
      pos = m.index + m[0].length;
      continue;
    }
    out += text.slice(pos, m.index) + build(m, ...args);
    pos = j;
  }
}

// Helvetica (WinAnsi) can draw only these superscripts; others stay as ^n
const SUPERSCRIPT: Record<string, string> = { "1": "¹", "2": "²", "3": "³" };

function resolveBraced(text: string): string {
  const r = resolveBraced;
  let t = subBraced(text, /\\sqrt(?:\[([^\]]*)\])?\s*(?=\{)/, 1, (m, a) => `${m[1] ?? ""}√(${r(a)})`);
  t = subBraced(t, /\\(?:dfrac|tfrac|frac)\s*(?=\{)/, 2, (_m, a, b) => `(${r(a)}/${r(b)})`);
  t = subBraced(t, /\\(?:text|mathrm|mathbf|textbf|textit|mathit|overline|underline|bar|hat|tilde|vec)\s*(?=\{)/, 1, (_m, a) => r(a));
  t = subBraced(t, /\^(?=\{)/, 1, (_m, a) => {
    const inner = r(a);
    return SUPERSCRIPT[inner] ?? (inner.length > 1 ? `^(${inner})` : `^${inner}`);
  });
  t = subBraced(t, /_(?=\{)/, 1, (_m, a) => {
    const inner = r(a);
    return inner.length > 1 ? `_(${inner})` : `_${inner}`;
  });
  return t;
}

/** Raw markdown / LaTeX from a generated question -> text a jsPDF standard font can print. */
export function latexToPdfText(str?: string): string {
  if (!str) return "";
  let t = str
    .replace(/\$\$(.*?)\$\$/gs, "$1")
    .replace(/\$(.*?)\$/g, "$1")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1");
  t = resolveBraced(t);
  return t
    .replace(/\\times/g, "×")
    .replace(/\\div/g, "÷")
    .replace(/\\pm/g, "±")
    .replace(/\\le(?:q)?(?![a-zA-Z])/g, "≤")
    .replace(/\\ge(?:q)?(?![a-zA-Z])/g, "≥")
    .replace(/\\approx/g, "≈")
    .replace(/\\neq/g, "≠")
    .replace(/\\infty/g, "∞")
    .replace(/\\circ/g, "°")
    .replace(/\\pi/g, "π")
    .replace(/\\sqrt\s*(\d+(?:\.\d+)?|[a-zA-Z])/g, "√$1")
    .replace(/\^([123])(?!\d)/g, (_m, d: string) => SUPERSCRIPT[d])
    .replace(/\\[a-zA-Z]+/g, "")
    .replace(/[{}]/g, "")
    .trim();
}

// ── Assignment marks and the one "Take π" instruction ──────────────────────────────────

interface MarkedQuestion {
  marks?: number | string | null;
  text?: string;
  question_text?: string;
  questionText?: string;
}

export function marksOf(q: MarkedQuestion): number | null {
  const v = Number(q?.marks);
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function marksLabel(v: number): string {
  return `${Number.isInteger(v) ? v : +v.toFixed(2)} ${v === 1 ? "Mark" : "Marks"}`;
}

/** Sum of the questions' marks; null when none carries any (then the paper prints no marks at all). */
export function assignmentTotalMarks(questions: MarkedQuestion[]): number | null {
  const vals = questions.map(marksOf).filter((v): v is number => v !== null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
}

/** "Multiple Choice Questions (4 × 1 = 4 Marks)" */
export function headingWithMarks(label: string, questions: MarkedQuestion[]): string {
  const vals = questions.map(marksOf);
  if (!vals.length || vals.some((v) => v === null)) return label;
  const nums = vals as number[];
  const total = nums.reduce((a, b) => a + b, 0);
  const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(+n.toFixed(2)));
  if (nums.length > 1 && new Set(nums).size === 1) return `${label} (${nums.length} × ${fmt(nums[0])} = ${fmt(total)} Marks)`;
  return `${label} (${marksLabel(total)})`;
}

const PI_NOTE =
  /\s*[([]?\s*(?:take|taking|use|using|assume|assuming)\s+\$?\s*(?:π|\\pi|pi)\s*=\s*(\\frac\s*\{\s*22\s*\}\s*\{\s*7\s*\}|22\s*\/\s*7|3\.14(?:16)?)\s*\$?\s*[)\]]?[ \t]*\.?/gi;

const piValue = (raw: string) => (raw.trim().startsWith("3.14") ? "3.14" : "22/7");

/** The value of π the questions ask for, when they all ask for the same one; otherwise null (notes stay). */
export function assignmentPiValue(questions: MarkedQuestion[]): string | null {
  const seen = new Set<string>();
  for (const q of questions) {
    const t = String(q.text || q.question_text || q.questionText || "");
    for (const m of t.matchAll(PI_NOTE)) seen.add(piValue(m[1]));
  }
  return seen.size === 1 ? [...seen][0] : null;
}

export function stripPiNote(text: string): string {
  return text.replace(PI_NOTE, " ").replace(/[ \t]{2,}/g, " ").replace(/ +([.,;:?])/g, "$1").trim();
}

/** Lines for the assignment's Instructions box: what the paper itself carries. */
export function assignmentInstructions(questions: MarkedQuestion[]): string[] {
  const lines: string[] = [];
  if (assignmentTotalMarks(questions) !== null) lines.push("Marks are shown against each question.");
  const pi = assignmentPiValue(questions);
  if (pi) lines.push(`Take π = ${pi} wherever required.`);
  return lines;
}
