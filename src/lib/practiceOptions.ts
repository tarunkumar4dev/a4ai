export type AnswerMode = "mcq" | "mcq_multi" | "true_false" | "short" | "self_study" | "none";
export type PracticeAnswerMode = AnswerMode | "numerical";

export interface AssertionReasonParts {
  bodyPrompt?: string;
  assertion: string;
  reason: string;
}

const SLASH_FRACTION_RE = /^\s*-?\d+(?:\.\d+)?\s*\/\s*-?\d+(?:\.\d+)?\s*$/;
const TRUE_FALSE_PAIR_RE = /^\s*(yes\s*\/\s*no|true\s*\/\s*false)\s*$/i;
const URL_RE = /https?:\/\//i;
const MULTI_LETTER_RE = /^\s*(?:both\s+)?\(?[A-Ha-h]\)?(?:\s*(?:,|&|and)\s*\(?[A-Ha-h]\)?)+\s*$/i;

export function cleanAnswerText(ans: string | null | undefined): string | null {
  if (ans == null) return null;
  const trimmed = String(ans).trim();
  if (!trimmed || /^(none|null|n\/a|-|undefined)$/i.test(trimmed)) return null;
  return trimmed;
}

export function normalizeAnswerText(s: string): string {
  return String(s || "")
    .trim()
    .replace(/^\s*(ans(wer)?\s*[:=-]\s*)/i, "")
    .toLowerCase()
    .replace(/\u2212/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[.,;:]+$/g, "")
    .trim();
}

function stripOptionLetterPrefix(items: string[]): string[] {
  return items.map((item, idx) => {
    let text = String(item || "").trim();
    // Collapse accidental duplicate prefixes like "(A) (A) 45"
    text = text.replace(/^\s*\(\s*([A-Za-z]|\d{1,2})\s*\)(?:\s*\(\s*\1\s*\)){1,3}\s*/i, "($1) ");
    const match = text.match(/^\s*(?:\(\s*([A-Fa-f])\s*\)|([A-Fa-f])\s*[.)])\s*(.*)$/);
    if (match) {
      const letter = (match[1] || match[2] || "").toUpperCase();
      const rest = (match[3] || "").trim();
      if (letter === String.fromCharCode(65 + idx) && rest) {
        text = rest;
      }
    }
    return text.trim();
  });
}

function splitSlashChoices(single: string): string[] | null {
  const s = single.trim();
  if (!s || URL_RE.test(s) || SLASH_FRACTION_RE.test(s)) return null;
  const slashCount = (s.match(/\//g) || []).length;
  if (slashCount >= 2 || TRUE_FALSE_PAIR_RE.test(s)) {
    const parts = s
      .split(/\s*\/\s*/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (parts.length >= 2) return parts;
  }
  return null;
}

function extractInlineMcqOptions(questionText?: string | null, questionType?: string | null): string[] {
  const raw = String(questionText || "").trim();
  if (!raw) return [];
  const low = raw.toLowerCase();
  const isMcqPrompt = (questionType || "").toLowerCase() === "mcq" || /choose the correct/i.test(low);

  if (
    isMcqPrompt &&
    /\(\s*a\s*\).*\(\s*b\s*\)/is.test(raw) &&
    !/\(\s*i\s*\).*\(\s*ii\s*\)/is.test(raw)
  ) {
    const bodyMatch = raw.match(/(?:\n|:|\?|—)\s*(\(\s*[Aa]\s*\).*)$/s);
    const body = bodyMatch?.[1] || "";
    if (body) {
      const parts = body
        .split(/\s*(?=\(\s*[A-Fa-f]\s*\))/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length >= 2 && parts.length <= 6) {
        return parts;
      }
    }
  }

  if (
    /^(say|state(?:\s+whether)?|write)\s+true\s*(?:or|\/)\s*false/i.test(low) &&
    !/\(\s*(ii|b)\s*\)/i.test(raw)
  ) {
    return ["True", "False"];
  }

  return [];
}

/**
 * Decodes NCERT options reliably across strings, JSON objects, keyed maps,
 * slash-separated 1-element arrays, inline (a)-(d) MCQs, and True/False prompts.
 */
export function decodeOptions(
  raw: unknown,
  questionText?: string | null,
  questionType?: string | null,
): string[] {
  let out: string[] = [];

  if (raw != null && raw !== "") {
    let val: unknown = raw;
    for (let i = 0; i < 3 && typeof val === "string"; i++) {
      try {
        val = JSON.parse(val);
      } catch {
        // Not valid JSON; check if raw string itself contains slash-separated choices
        if (i === 0 && typeof val === "string") {
          const slashSplit = splitSlashChoices(val);
          if (slashSplit) out = slashSplit;
        }
        val = null;
        break;
      }
    }

    if (val && typeof val === "object" && !Array.isArray(val)) {
      const obj = val as Record<string, unknown>;
      if (Array.isArray(obj.options)) val = obj.options;
      else if (Array.isArray(obj.choices)) val = obj.choices;
      else {
        val = Object.keys(obj)
          .sort()
          .map((k) => obj[k]);
      }
    }

    if (Array.isArray(val)) {
      out = val
        .map((x) => {
          if (typeof x === "string") return x.trim();
          if (x && typeof x === "object") {
            const rec = x as Record<string, unknown>;
            return String(rec.text ?? rec.label ?? "").trim();
          }
          return "";
        })
        .filter(Boolean);
    }
  }

  if (out.length === 1) {
    const slashSplit = splitSlashChoices(out[0]);
    if (slashSplit) out = slashSplit;
  }

  if (out.length === 0) {
    out = extractInlineMcqOptions(questionText, questionType);
  }

  return stripOptionLetterPrefix(out);
}

/**
 * Strips inline `(a) ... (b) ...` option tail from prompt text when options
 * were extracted out of `question_text`, so options aren't shown twice.
 */
export function getCleanQuestionPrompt(
  questionText: string,
  options: string[],
  rawOptions: unknown,
): string {
  const raw = String(questionText || "").trim();
  const hasExplicitRaw = Array.isArray(rawOptions)
    ? rawOptions.length >= 2
    : typeof rawOptions === "string" && rawOptions.trim().length > 2 && rawOptions.trim() !== "[]";
  if (!hasExplicitRaw && options.length >= 2 && /\(\s*a\s*\).*\(\s*b\s*\)/is.test(raw)) {
    const bodyMatch =
      raw.match(/^([\s\S]*?(?::|\?|—)?)\s*\n\s*\(\s*[Aa]\s*\).*$/s) ??
      raw.match(/^([\s\S]*?)(?::|\?|—)\s*\(\s*[Aa]\s*\).*$/s);
    if (bodyMatch && bodyMatch[1] && bodyMatch[1].trim().length >= 8) {
      return bodyMatch[1].trim();
    }
  }
  return raw;
}

/** Parses Assertion (A) / Reason (R) NCERT format for structured presentation. */
export function parseAssertionReason(questionText: string): AssertionReasonParts | null {
  const raw = String(questionText || "").trim();
  const aMatch = raw.match(/Assertion\s*(?:\(\s*A\s*\))?\s*[:\-–]\s*/i);
  const rMatch = raw.match(/Reason\s*(?:\(\s*R\s*\))?\s*[:\-–]\s*/i);
  if (!aMatch || !rMatch || aMatch.index == null || rMatch.index == null || rMatch.index <= aMatch.index) {
    return null;
  }
  const bodyPrompt = raw.slice(0, aMatch.index).trim() || undefined;
  const assertionStart = aMatch.index + aMatch[0].length;
  const assertion = raw.slice(assertionStart, rMatch.index).trim();
  const reason = raw.slice(rMatch.index + rMatch[0].length).trim();
  if (!assertion || !reason) return null;
  return { bodyPrompt, assertion, reason };
}

export function matchOptionIndex(answer: string | null | undefined, options: string[]): number | null {
  const ans = cleanAnswerText(answer);
  if (!ans || options.length === 0) return null;

  if (
    options.length === 2 &&
    options[0].toLowerCase() === "true" &&
    options[1].toLowerCase() === "false"
  ) {
    const low = ans.toLowerCase();
    if (low === "true" || low === "t") return 0;
    if (low === "false" || low === "f") return 1;
  }

  if (ans.length <= 40 && !MULTI_LETTER_RE.test(ans)) {
    const explicitLetter =
      ans.match(/^\(\s*([A-Ha-h])\s*\)(?:\s|$)/)?.[1] ||
      ans.match(/^\(\s*([A-Ha-h])\s*\)[^&,]/)?.[1] ||
      ans.match(/^([A-Ha-h])\s*[).:](?:\s|$)/)?.[1] ||
      ans.match(/^option\s*\(?([A-Ha-h])\)?(?:\s|$|[.:])/i)?.[1];
    if (explicitLetter) {
      const idx = explicitLetter.toLowerCase().charCodeAt(0) - 97;
      if (idx >= 0 && idx < options.length) return idx;
    }
  }

  const normAns = normalizeAnswerText(ans);
  if (normAns) {
    const textIdx = options.findIndex((o) => normalizeAnswerText(o) === normAns);
    if (textIdx >= 0) return textIdx;
  }

  const bareLetter = ans.match(/^\s*([A-Ha-h])\s*$/)?.[1];
  if (bareLetter) {
    const idx = bareLetter.toLowerCase().charCodeAt(0) - 97;
    if (idx >= 0 && idx < options.length) return idx;
  }

  return null;
}

export function matchOptionIndices(answer: string | null | undefined, options: string[]): number[] {
  const ans = cleanAnswerText(answer);
  if (!ans || options.length === 0) return [];

  const single = matchOptionIndex(ans, options);
  if (single !== null) return [single];

  if (ans.length <= 40 && MULTI_LETTER_RE.test(ans)) {
    const out = new Set<number>();
    const matches = ans.matchAll(/\b([A-Ha-h])\b/g);
    for (const m of matches) {
      const idx = m[1].toLowerCase().charCodeAt(0) - 97;
      if (idx >= 0 && idx < options.length) out.add(idx);
    }
    return Array.from(out).sort((a, b) => a - b);
  }

  return [];
}

export function inferAnswerMode(
  optionsRaw: unknown,
  answer: string | null | undefined,
  questionType?: string | null,
  questionText?: string | null,
): AnswerMode {
  const opts = decodeOptions(optionsRaw, questionText, questionType);
  const ans = cleanAnswerText(answer);

  // CRITICAL FIX: MCQs ALWAYS stay interactive even when answer key is NULL/missing!
  if (opts.length >= 2) {
    if (ans) {
      const indices = matchOptionIndices(ans, opts);
      if (indices.length >= 2) return "mcq_multi";
    }
    if (opts.length === 2 && opts[0].toLowerCase() === "true" && opts[1].toLowerCase() === "false") {
      return "true_false";
    }
    return "mcq";
  }

  if (
    ans &&
    ans.length <= 50 &&
    !/[\r\n]/.test(ans) &&
    !/(prove|show that|explain|because|therefore|hence|assume|let |figure|diagram|\(i\)|\(ii\))/i.test(ans) &&
    (["fillblank", "mcq", "short_answer", "numerical", "integer", "decimal"].includes(
      (questionType || "").toLowerCase(),
    ) ||
      /^-?[0-9,]+([./][0-9]+)?(\s*[A-Za-z°%²³]+)?$/.test(ans))
  ) {
    return "short";
  }

  return ans ? "self_study" : "none";
}

export function isQuestionVerifiable(
  optionsRaw: unknown,
  answer: string | null | undefined,
  questionType?: string | null,
  questionText?: string | null,
): boolean {
  const ans = cleanAnswerText(answer);
  if (!ans) return false;
  const opts = decodeOptions(optionsRaw, questionText, questionType);
  const mode = inferAnswerMode(optionsRaw, answer, questionType, questionText);
  if (mode === "mcq" || mode === "true_false") {
    return matchOptionIndex(ans, opts) !== null;
  }
  if (mode === "mcq_multi") {
    return matchOptionIndices(ans, opts).length >= 2;
  }
  return mode === "short";
}

function parseNumericOrFraction(raw: string): number | null {
  const compact = raw.replace(/,/g, "").replace(/\u2212/g, "-").trim();
  if (/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(compact)) {
    const n = Number(compact);
    return Number.isFinite(n) ? n : null;
  }
  const frac = compact.match(/^(-?(?:\d+(?:\.\d+)?|\.\d+))\s*\/\s*(-?(?:\d+(?:\.\d+)?|\.\d+))$/);
  if (frac) {
    const den = Number(frac[2]);
    if (den !== 0) return Number(frac[1]) / den;
  }
  return null;
}

export function checkShortAnswerClient(submitted: string, expected: string): boolean {
  const n1 = normalizeAnswerText(submitted);
  const n2 = normalizeAnswerText(expected);
  if (!n1 || !n2) return false;
  if (n1 === n2) return true;

  const num1 = parseNumericOrFraction(n1);
  const num2 = parseNumericOrFraction(n2);
  if (num1 !== null && num2 !== null && Math.abs(num1 - num2) <= 1e-6) {
    return true;
  }

  const compact1 = n1.replace(/\s+/g, "");
  const compact2 = n2.replace(/\s+/g, "");
  return compact1 === compact2 && /\d/.test(compact1) && /\d/.test(compact2);
}
