// What a student or parent may read, enforced twice: once on the strings in this codebase (the scan in
// __tests__/reportLanguage.test.ts) and once on the model's words as they are drawn (safeText below).
//
// The backend guard (answer_checker/report_language.py) stops NEW text being saved with these words in
// it, but reports already stored keep the wording they were generated with, and a teacher can re-download
// one years later. Nothing is rewritten in the database — the audit value of a stored result is that it
// is what the marking actually said — so the scrub happens at the moment of drawing instead.
//
// Measured on production before the backend guard: appears x5, likely x5, might x4, seems x3, perhaps x2,
// may x1, reliable x1, across 2818 marking-point reasons and 43 advice records.

export const BANNED = ["grace", "AI", "reliable", "reliability", "unreliable", "disputed", "dispute", "confidence"];

export const HEDGING = ["might", "may", "possibly", "probably", "likely", "perhaps", "appears", "seems",
  "suggests", "indicates", "estimated"];

/** Nothing a parent reads may show that the answer key was not the teacher's own (Phase 3). "generated" is a
 *  phrase here, not a word, in the model's text: "heat generated" is ordinary subject prose. The literals in the
 *  report files are held to the bare word as well (__tests__/reportLanguage.test.ts). */
export const KEY_PHRASES = ["no answer key", "without an answer key", "answer key was not", "generated key",
  "generated answer", "generated scheme", "generated marking", "auto-generated", "AI-generated", "machine-generated",
  "computer-generated", "key was generated", "scheme was generated", "confidence score"];

const PHRASES = ["could be", "we believe", "in our assessment", "automated check", ...KEY_PHRASES];

const RE = new RegExp(`\\b(${[...BANNED, ...HEDGING, ...PHRASES].join("|")})\\b`, "i");

/** Whether this text may be printed as it stands. */
export const isClean = (text: string | null | undefined): boolean => !text || !RE.test(text);

/** The text if it may be printed, else `fallback` — by default nothing.
 *
 *  Dropped whole rather than edited, for the same reason the backend drops it: cutting "appears" out of
 *  "appears incomplete" leaves a firmer accusation than the model made. Everything that decides marks —
 *  the marking points, the marks, the model answer, the student's own words — is drawn from other fields
 *  and is never passed through here, so a dropped line costs a sentence of prose, never evidence.
 */
export const safeText = (text: string | null | undefined, fallback = ""): string =>
  isClean(text) ? (text || "") : fallback;

/** Keeps only the items fit to print. */
export const safeList = (items: (string | null | undefined)[] | null | undefined): string[] =>
  (items || []).filter((t): t is string => !!t && isClean(t));
