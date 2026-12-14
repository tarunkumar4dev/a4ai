/**
 * "Both" (English + Hindi) PYQ questions in the Test Builder paper.
 *
 * GET /ncert-questions?language=all (RAG-BACKEND app/services/pyq_bilingual.py) returns one item per QUESTION: the
 * usual row fields (English row, or the Hindi one when there is no English) plus `en` / `hi` blocks. A paper item
 * with BOTH blocks is printed by the backend as one number: English, then Hindi below (/export, /export-answer-key).
 * An item with one block is a normal single-language question and is handled exactly as before.
 *
 * Everything here is pure (no React, no fetch) so it can be unit tested.
 */
import { parseOptions } from "./optionLabel";
import type { LanguageBlock, PyqRowFields } from "./builderQuery";

export type Lang = "en" | "hi";

/** Both language blocks present → printed as one bilingual question. */
export function isBilingualItem(q: PyqRowFields): boolean {
  return !!q.en && !!q.hi;
}

/** The row ids of a paper / library item: both versions for a bilingual item, else its own id. */
export function itemRowIds(q: PyqRowFields & { id: number }): number[] {
  const ids = new Set<number>([q.id]);
  for (const b of [q.en, q.hi]) if (b && Number.isInteger(b.id)) ids.add(b.id);
  return [...ids];
}

/**
 * True when `candidate` is already on the paper as `p`. An item with pair_key: same pair_key, or any shared row id
 * (the English row added in English mode, then the pair in Both mode). Otherwise: the existing id rule.
 */
export function isSamePaperQuestion(
  p: PyqRowFields & { id: number },
  candidate: PyqRowFields & { id: number }
): boolean {
  if (candidate.pair_key) {
    if (p.pair_key && p.pair_key === candidate.pair_key) return true;
    const ids = new Set(itemRowIds(candidate));
    return itemRowIds(p).some((id) => ids.has(id));
  }
  if (p.pair_key) return itemRowIds(p).includes(candidate.id);
  return p.id === candidate.id;
}

/** One block as a normal row of that language (for rendering with the existing question component). */
export function blockAsRow<T extends PyqRowFields & { id: number }>(q: T, lang: Lang): T {
  const b = q[lang];
  if (!b) return q;
  return {
    ...q,
    id: b.id,
    question_text: b.question_text ?? "",
    options: parseOptions(b.options),
    answer: b.answer ?? null,
    question_table: b.question_table ?? null,
    image_url: b.image_url ?? null,
    figure_missing: b.figure_missing,
    // Accountancy segments belong to one language; the other block has its own (or none: rebuilt from its text)
    structured_segments: b.structured_segments ?? null,
    content_hash: b.content_hash ?? null,
    language: lang,
    en: null,
    hi: null,
  };
}

export interface ExportBlock {
  text: string;
  options: string[];
  answer: string;
}

/** `en` / `hi` for /export and /export-answer-key (answers only for the answer key, like correctAnswer today). */
export function exportBlocks(q: PyqRowFields, includeAnswers: boolean): { en: ExportBlock; hi: ExportBlock } | null {
  if (!q.en || !q.hi) return null;
  const block = (b: LanguageBlock): ExportBlock => ({
    text: b.question_text ?? "",
    options: parseOptions(b.options),
    answer: includeAnswers ? b.answer || "" : "",
  });
  return { en: block(q.en), hi: block(q.hi) };
}

/** A paper question as the builder sends it to /export and /export-answer-key. */
export interface PaperPayloadSource extends PyqRowFields {
  id: number;
  question_text: string;
  options: string[];
  answer: string | null;
  marks: number;
  difficulty: string;
  chapter: string;
  section: string | null;
  image_url?: string | null;
  question_table?: unknown;
}

/**
 * One question of the export payload. Every non-bilingual item gives exactly the object the builder always sent
 * (same keys, same order); a bilingual item adds `en` and `hi` at the end.
 */
export function paperQuestionPayload(q: PaperPayloadSource, includeAnswers: boolean) {
  // legacy fields some rows carry (sent as before)
  const extra = q as any;
  const base = {
    id: String(q.id),
    text: q.question_text,
    options: q.options || [],
    correctAnswer: includeAnswers ? q.answer || "" : "",
    explanation: "",
    marks: q.marks,
    difficulty: q.difficulty,
    chapter: q.chapter,
    format: extra.format || extra.question_type || (q.options && q.options.length > 0 ? "mcq" : "short_answer"),
    section: q.section,
    subParts: extra.subParts || extra.sub_parts || undefined,
    image_url: q.image_url || undefined,
    imageUrl: q.image_url || undefined,
    question_table: q.question_table || undefined,
    isManual: false,
    validationStatus: "valid",
  };
  const blocks = exportBlocks(q, includeAnswers);
  return blocks ? { ...base, ...blocks } : base;
}

// ── Test History (questions table) ───────────────────────────────

const OPTION_LETTERS = "ABCDEF";
// same rules as the backend's pyq_bilingual._ANSWER_LETTER / _OPTION_PREFIX
const ANSWER_LETTER = /^\s*(?:option\s+)?\(?\s*([A-Fa-f])\s*(?:[).:]|$)/i;
const OPTION_PREFIX = /^\s*\(?[A-Fa-f]\s*[).:]\s*/;

function stripLabel(opt: string): string {
  return String(opt).replace(OPTION_PREFIX, "").trim();
}

/**
 * One answer for a bilingual question, in the backend answer key's style: MCQ "(B) ampere / ऐम्पियर" (+ any working
 * after the letter on the next line); a text answer: English, then Hindi when it differs.
 */
export function bilingualAnswer(en: { options: string[]; answer: string }, hi: { options: string[]; answer: string }): string {
  const blocks = [en, hi];
  const answers = blocks.map((b) => (b.answer || "").trim());
  const first = answers.find(Boolean) || "";
  const m = ANSWER_LETTER.exec(first);
  const idx = m ? m[1].toUpperCase().charCodeAt(0) - 65 : -1;
  if (m && blocks.every((b) => idx < b.options.length)) {
    const texts: string[] = [];
    for (const b of blocks) {
      const t = stripLabel(b.options[idx]);
      if (t && !texts.includes(t)) texts.push(t);
    }
    const rest = first.slice(m[0].length).trim().replace(/^[\s:.-]+|[\s:.-]+$/g, "");
    const line = `(${OPTION_LETTERS[idx]}) ${texts.join(" / ")}`;
    return rest ? `${line}\n${rest}` : line;
  }
  const out: string[] = [];
  for (const a of answers) if (a && !out.includes(a)) out.push(a);
  return out.join("\n");
}

/**
 * Text / options / answer saved to Test History (and so the Checking Link) for a bilingual item: the Hindi is kept.
 * text = English + "\n" + Hindi; options by index "<en> / <hi>" (once when equal); answer as the backend key. null = not bilingual.
 */
export function bilingualHistoryFields(
  q: PyqRowFields
): { text: string; options: string[]; correct_answer: string } | null {
  if (!q.en || !q.hi) return null;
  const en = { text: q.en.question_text ?? "", options: parseOptions(q.en.options), answer: q.en.answer || "" };
  const hi = { text: q.hi.question_text ?? "", options: parseOptions(q.hi.options), answer: q.hi.answer || "" };
  const n = Math.max(en.options.length, hi.options.length);
  const options: string[] = [];
  for (let i = 0; i < n; i++) {
    const parts = [en.options[i], hi.options[i]].map((o) => (o == null ? "" : stripLabel(o))).filter(Boolean);
    if (parts.length === 2 && parts[0] === parts[1]) parts.pop(); // "34", not "34 / 34"
    options.push(parts.join(" / "));
  }
  return { text: `${en.text}\n${hi.text}`, options, correct_answer: bilingualAnswer(en, hi) };
}

// ── Saved paper (this device) ────────────────────────────────────

export interface SavedSelectionItem {
  /** the English row (a bilingual item) or the question's own row; older saves have only this */
  id: number;
  content_hash?: string;
  /** the teacher can edit marks on the paper — kept so a reload does not reset them */
  marks?: number;
  /** bilingual item: [English id, Hindi id] */
  ids?: number[];
  pair_key?: string;
}

/** What is stored for one paper item. A non-bilingual item: exactly the fields stored before. */
export function savedSelectionItem(q: PyqRowFields & { id: number; content_hash?: string | null; marks?: number }): SavedSelectionItem {
  const item: SavedSelectionItem = { id: q.id, content_hash: q.content_hash ?? undefined, marks: q.marks };
  if (q.en && q.hi && q.pair_key) {
    item.id = q.en.id;
    item.ids = [q.en.id, q.hi.id];
    item.pair_key = q.pair_key;
  }
  return item;
}

/** Keeps the valid entries of a parsed saved selection (old single-id saves included). */
export function sanitizeSavedSelection(parsed: unknown, max: number): SavedSelectionItem[] {
  if (!Array.isArray(parsed)) return [];
  const out: SavedSelectionItem[] = [];
  for (const s of parsed) {
    if (!s || !Number.isInteger(s.id)) continue;
    const item: SavedSelectionItem = { ...s };
    if (s.ids !== undefined) {
      const ids = Array.isArray(s.ids) ? s.ids.filter((i: unknown) => Number.isInteger(i)) : [];
      if (ids.length === 2 && typeof s.pair_key === "string" && s.pair_key) item.ids = ids;
      else {
        delete item.ids;
        delete item.pair_key;
      }
    }
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

/** Every row id to ask /by-ids for. */
export function savedSelectionIds(saved: SavedSelectionItem[]): number[] {
  const ids: number[] = [];
  for (const s of saved) for (const id of s.ids ?? [s.id]) if (!ids.includes(id)) ids.push(id);
  return ids;
}

type Row = PyqRowFields & { id: number };

function toBlock(row: Row & Partial<Record<keyof LanguageBlock, unknown>>): LanguageBlock {
  const r = row as unknown as Record<string, unknown>;
  const block: LanguageBlock = {
    id: row.id,
    question_text: (r.question_text as string) ?? "",
    options: (r.options as string[] | string) ?? [],
    answer: (r.answer as string | null) ?? null,
  };
  for (const k of ["question_table", "image_url", "figure_missing", "structured_segments", "content_hash"] as const) {
    if (k in r) (block as unknown as Record<string, unknown>)[k] = r[k];
  }
  return block;
}

/**
 * /by-ids rows (one per language) → the saved paper's items, in saved order. A bilingual save whose two rows come
 * back with the same pair_id becomes ONE item with `en` / `hi` blocks (top-level fields = the English row); if only
 * one of them comes back, that row alone (a normal single-language question). An old save (one id) → its row.
 * `gone` = saved questions none of whose rows came back.
 */
export function regroupSavedRows<T extends Row>(
  saved: SavedSelectionItem[],
  rows: T[]
): { items: { saved: SavedSelectionItem; row: T }[]; gone: number } {
  const byId = new Map<number, T>();
  for (const r of rows) if (r && Number.isInteger(r.id)) byId.set(r.id, r);
  const items: { saved: SavedSelectionItem; row: T }[] = [];
  let gone = 0;
  for (const s of saved) {
    const found = (s.ids ?? [s.id]).map((id) => byId.get(id)).filter((r): r is T => !!r);
    if (!found.length) {
      gone++;
      continue;
    }
    const en = found.find((r) => r.language !== "hi");
    const hi = found.find((r) => r.language === "hi");
    const samePair = !!en && !!hi && (!en.pair_id || !hi.pair_id || en.pair_id === hi.pair_id);
    if (s.ids && samePair && en && hi) {
      items.push({
        saved: s,
        row: {
          ...en,
          pair_key: s.pair_key || en.pair_id || undefined,
          en: toBlock(en),
          hi: toBlock(hi),
          languages: ["en", "hi"],
          single_language: null,
        },
      });
    } else {
      items.push({ saved: s, row: found[0] });
    }
  }
  return { items, gone };
}
