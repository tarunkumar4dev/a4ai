import {
  checkShortAnswerClient,
  cleanAnswerText,
  decodeOptions,
  matchOptionIndex,
  matchOptionIndices,
  type PracticeAnswerMode,
} from "@/lib/practiceOptions";

export interface ParsedNumericQuantity {
  ok: boolean;
  value?: number;
  unitRaw?: string;
  unitCanon?: string;
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  "\u2070": "0",
  "\u00b9": "1",
  "\u00b2": "2",
  "\u00b3": "3",
  "\u2074": "4",
  "\u2075": "5",
  "\u2076": "6",
  "\u2077": "7",
  "\u2078": "8",
  "\u2079": "9",
  "\u207b": "-",
};

/** Normalizes Unicode minus/dashes/times/divide/superscripts into ASCII-friendly math form. */
export function normalizeMathText(txt: string | null | undefined): string {
  const s = String(txt ?? "");
  let out = s
    .replace(/\u2212|\u2013|\u2014/g, "-")
    .replace(/\u00d7/g, "*")
    .replace(/\u00f7/g, "/");
  out = out.replace(/[\u2070\u00b9\u00b2\u00b3\u2074-\u2079\u207b]/g, (ch) => SUPERSCRIPT_MAP[ch] ?? ch);
  return out.replace(/\s+/g, " ").trim();
}

/** Maps physics & math unit variations into canonical keys for comparison/conversion. */
export function parseCanonicalUnit(rawUnit: string | null | undefined): string {
  let u = normalizeMathText(rawUnit).toLowerCase();
  if (!u) return "";
  u = u.replace(/[.,;]+$/g, "").replace(/\s+/g, " ").trim();

  if (["cm", "centimetre", "centimeter", "centimetres", "centimeters"].includes(u)) return "cm";
  if (["m", "metre", "meter", "metres", "meters"].includes(u)) return "m";
  if (["mm", "millimetre", "millimeter", "millimetres", "millimeters"].includes(u)) return "mm";
  if (["km", "kilometre", "kilometer", "kilometres", "kilometers"].includes(u)) return "km";
  if (["d", "dioptre", "diopter", "dioptres", "diopters", "m^-1", "m-1", "1/m"].includes(u)) return "d";
  if ([
    "m/s",
    "m s^-1",
    "m s-1",
    "ms^-1",
    "ms-1",
    "metre/second",
    "meter/second",
    "metres per second",
    "meters per second",
    "m per s",
  ].includes(u)) return "m/s";
  if (["km/h", "kmph", "km h^-1", "km h-1"].includes(u)) return "km/h";
  if (["deg", "degree", "degrees", "\u00b0"].includes(u)) return "deg";
  if (["%", "percent", "percentage"].includes(u)) return "%";
  if (["kg", "kilogram", "kilograms"].includes(u)) return "kg";
  if (["g", "gm", "gram", "grams"].includes(u)) return "g";
  if (["s", "sec", "second", "seconds"].includes(u)) return "s";

  return u.replace(/\s+/g, "");
}

const LENGTH_FACTORS: Record<string, number> = { mm: 0.001, cm: 0.01, m: 1, km: 1000 };
const MASS_FACTORS: Record<string, number> = { g: 1, kg: 1000 };

/** Linear unit multiplier (fromUnit -> toUnit), or null if incompatible dimensions. */
export function convertUnitFactor(fromUnit: string | null | undefined, toUnit: string | null | undefined): number | null {
  const f = parseCanonicalUnit(fromUnit);
  const t = parseCanonicalUnit(toUnit);
  if (!f || !t || f === t) return 1;
  if (f in LENGTH_FACTORS && t in LENGTH_FACTORS) return LENGTH_FACTORS[f] / LENGTH_FACTORS[t];
  if (f in MASS_FACTORS && t in MASS_FACTORS) return MASS_FACTORS[f] / MASS_FACTORS[t];
  return null;
}

const PROSE_TAIL_RE = /\b(in|of|at|on|from|behind|beyond|front|image|object|virtual|real|lens|mirror|concave|convex)\b/i;

/** Parses integers, decimals, scientific notation (2 x 10^8 / 2e8), fractions (1/3), and unit suffix. */
export function parseNumericQuantity(input: string | null | undefined): ParsedNumericQuantity {
  let s = normalizeMathText(input);
  if (!s || s.length > 120) return { ok: false };

  s = s.replace(/^\s*(ans(wer)?\s*[:=-]\s*)/i, "");
  if (/^[A-Za-z][A-Za-z0-9_'′]{0,6}\s*=\s*.+$/.test(s) && !s.includes(";")) {
    s = s.replace(/^[A-Za-z][A-Za-z0-9_'′]{0,6}\s*=\s*/, "").trim();
  }

  if (s.includes(";") || /,\s*[A-Za-z]/.test(s) || /[A-Za-z]\s*,/.test(s)) {
    return { ok: false };
  }

  // 1. Scientific notation: "2 * 10^8 m s^-1" / "2.0 x 10^-3 cm"
  const sci = s.match(/^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)\s*\*\s*10\s*\^\s*\(?([+-]?\d{1,3})\)?(?:\s*(.*))?$/);
  if (sci) {
    const mant = Number(sci[1].replace(/,/g, ""));
    const exp = Number.parseInt(sci[2], 10);
    if (Number.isFinite(mant) && Number.isFinite(exp) && Math.abs(exp) <= 30) {
      const val = mant * Math.pow(10, exp);
      if (Number.isFinite(val)) {
        const unitRaw = (sci[3] ?? "").trim();
        return { ok: true, value: val, unitRaw, unitCanon: parseCanonicalUnit(unitRaw) };
      }
    }
  }

  // 2. Shorthand E notation: "2e8 m/s"
  const eNot = s.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+)[eE][+-]?\d{1,3})(?:\s*(.*))?$/);
  if (eNot) {
    const val = Number(eNot[1]);
    if (Number.isFinite(val)) {
      const unitRaw = (eNot[2] ?? "").trim();
      return { ok: true, value: val, unitRaw, unitCanon: parseCanonicalUnit(unitRaw) };
    }
  }

  // 3. Fraction: "+1/3", "-60/7 cm"
  const frac = s.match(/^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)(?:\s*([A-Za-z%\u00b0].*))?$/);
  if (frac) {
    const num = Number(frac[1]);
    const den = Number(frac[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      const unitRaw = (frac[3] ?? "").trim();
      return { ok: true, value: num / den, unitRaw, unitCanon: parseCanonicalUnit(unitRaw) };
    }
  }

  // 4. Plain decimal/integer with optional clean unit: "10 cm", "-0.5 D", "+16"
  const std = s.match(/^([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))(?:\s*(.*))?$/);
  if (std) {
    const val = Number(std[1].replace(/,/g, ""));
    const unitRaw = (std[2] ?? "").trim();
    if (Number.isFinite(val) && (!unitRaw || !PROSE_TAIL_RE.test(unitRaw))) {
      return { ok: true, value: val, unitRaw, unitCanon: parseCanonicalUnit(unitRaw) };
    }
  }

  return { ok: false };
}

/** True when a numerical answer key expresses a clean single scalar rather than multi-part prose. */
export function isSingleScalarNumerical(
  correctAnswer: string | null | undefined,
  acceptedAnswers: string[] = [],
): boolean {
  const ca = cleanAnswerText(correctAnswer);
  if (!ca) return false;
  if (parseNumericQuantity(ca).ok) return true;
  if (ca.length <= 40) {
    return acceptedAnswers.some((v) => parseNumericQuantity(v).ok);
  }
  return false;
}

export function canonicalizeEquation(raw: string): string {
  return normalizeMathText(raw)
    .replace(/\s*(->|=>|\u2192)\s*/g, " -> ")
    .replace(/\s*([+=])\s*/g, " $1 ")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/, "")
    .trim();
}

export function checkTextAnswerVariants(
  submitted: string,
  correctAnswer: string | null | undefined,
  acceptedAnswers: string[] = [],
  preserveCase = false,
): boolean {
  const sub = String(submitted || "").trim();
  if (!sub) return false;
  const candidates = [correctAnswer, ...acceptedAnswers].filter((x): x is string => Boolean(cleanAnswerText(x)));
  if (candidates.length === 0) return false;

  if (preserveCase) {
    const normSub = canonicalizeEquation(sub);
    return Boolean(normSub) && candidates.some((c) => canonicalizeEquation(c) === normSub);
  }
  return candidates.some((c) => checkShortAnswerClient(sub, c));
}

export function checkNumericalAnswer(
  submitted: string,
  correctAnswer: string | null | undefined,
  acceptedAnswers: string[] = [],
  unit?: string | null,
  tolerance?: number | null,
): boolean {
  const sub = String(submitted || "").trim();
  if (!sub) return false;
  const tol = Math.max(tolerance ?? 0, 1e-6);
  const expUnit = parseCanonicalUnit(unit);
  const parsedSub = parseNumericQuantity(sub);

  if (parsedSub.ok && typeof parsedSub.value === "number") {
    const subUnit = parsedSub.unitCanon || "";
    const candidates = [correctAnswer, ...acceptedAnswers].filter((x): x is string => Boolean(cleanAnswerText(x)));
    for (const cand of candidates) {
      const tgt = parseNumericQuantity(cand);
      if (!tgt.ok || typeof tgt.value !== "number") continue;
      const tgtUnit = tgt.unitCanon || expUnit;
      if (!subUnit || !tgtUnit) {
        if (Math.abs(parsedSub.value - tgt.value) <= tol) return true;
      } else {
        const factor = convertUnitFactor(subUnit, tgtUnit);
        if (factor !== null && Math.abs(parsedSub.value * factor - tgt.value) <= tol) return true;
      }
    }
  }

  return checkTextAnswerVariants(sub, correctAnswer, acceptedAnswers, false);
}

export interface ClientGradeInput {
  mode: PracticeAnswerMode;
  sourceAnswerType?: string | null;
  options: string[];
  selectedOptions?: number[];
  submittedText?: string;
  correctAnswer?: string | null;
  correctOption?: string | null;
  correctOptions?: string[];
  correctIndices?: number[];
  acceptedAnswers?: string[];
  unit?: string | null;
  tolerance?: number | null;
  reviewRequired?: boolean;
  verificationStatus?: string | null;
}

export interface ClientGradeOutput {
  isGradable: boolean;
  isCorrect: boolean | null;
  verificationStatus: "correct" | "incorrect" | "unverified" | "review_required";
}

/** Deterministic offline/retry grading mirror (coins are ALWAYS minted strictly server-side). */
export function gradePracticeAnswerClient(input: ClientGradeInput): ClientGradeOutput {
  if (input.reviewRequired || input.verificationStatus === "review_required" || input.verificationStatus === "rejected") {
    return { isGradable: false, isCorrect: null, verificationStatus: "review_required" };
  }
  if (input.verificationStatus === "unverified") {
    return { isGradable: false, isCorrect: null, verificationStatus: "unverified" };
  }

  const picked = [...(input.selectedOptions ?? [])].sort((a, b) => a - b);

  if (input.mode === "mcq" || input.mode === "true_false") {
    const resolved = input.correctIndices?.length
      ? input.correctIndices
      : matchOptionIndices(input.correctOption ?? input.correctAnswer, decodeOptions(input.options));
    if (resolved.length === 0) {
      return { isGradable: false, isCorrect: null, verificationStatus: "unverified" };
    }
    const ok = picked.length === 1 && picked[0] === resolved[0];
    return { isGradable: true, isCorrect: ok, verificationStatus: ok ? "correct" : "incorrect" };
  }

  if (input.mode === "mcq_multi") {
    let resolved = input.correctIndices ?? [];
    if (resolved.length === 0 && input.correctOptions?.length) {
      resolved = input.correctOptions
        .map((c) => matchOptionIndex(c, input.options))
        .filter((x): x is number => x !== null)
        .sort((a, b) => a - b);
    }
    if (resolved.length === 0) {
      resolved = matchOptionIndices(input.correctAnswer, input.options);
    }
    if (resolved.length === 0) {
      return { isGradable: false, isCorrect: null, verificationStatus: "unverified" };
    }
    const sortedExpected = [...new Set(resolved)].sort((a, b) => a - b);
    const ok = picked.length === sortedExpected.length && picked.every((v, i) => v === sortedExpected[i]);
    return { isGradable: true, isCorrect: ok, verificationStatus: ok ? "correct" : "incorrect" };
  }

  if (input.mode === "numerical") {
    const ok = checkNumericalAnswer(
      input.submittedText ?? "",
      input.correctAnswer,
      input.acceptedAnswers ?? [],
      input.unit,
      input.tolerance,
    );
    return { isGradable: true, isCorrect: ok, verificationStatus: ok ? "correct" : "incorrect" };
  }

  if (input.mode === "short") {
    const ok = checkTextAnswerVariants(
      input.submittedText ?? "",
      input.correctAnswer,
      input.acceptedAnswers ?? [],
      input.sourceAnswerType === "equation",
    );
    return { isGradable: true, isCorrect: ok, verificationStatus: ok ? "correct" : "incorrect" };
  }

  return { isGradable: false, isCorrect: null, verificationStatus: "unverified" };
}
