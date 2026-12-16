// src/components/checker/leaderboardRanks.ts
// The logic behind the Check Copies leaderboard, kept free of React so it can be tested on its own:
//   - rankSheets      checked copies ranked by score (AI marks + grace marks); equal scores share a rank: 1, 2, 2, 4
//   - assignBatches   which of the teacher's classes (batches) each copy belongs to
//   - buildBoards     one ranking per class, plus the combined one
//   - podiumOf        the top places shown as medals

import { percentOf } from "./CheckSessionAnalytics";
import { isPublishable, sheetTotal } from "./checkerExport";
import type { CheckSheet } from "./copyCheckerApi";

const round1 = (n: number) => Math.round(n * 10) / 10;
/** same ordering as the old `a.localeCompare(b, undefined, { numeric: true })`: "Student 2" before "Student 10" */
const collator = new Intl.Collator(undefined, { numeric: true });

export interface RankedRow {
  s: CheckSheet;
  total: number;
  pct: number | null;
  /** the paper's maximum marks */
  max: number | null;
  rank: number;
  /** someone else has the same rank */
  tied: boolean;
}

/** Checked copies ranked by percentage, then marks, then name. */
export function rankSheets(
  sheets: CheckSheet[], paperMax: number | null, nameOf: (s: CheckSheet) => string,
): RankedRow[] {
  const rows: RankedRow[] = [];
  for (const s of sheets) {
    // A copy the check held back has no score to rank yet, and this ranking is also what the shared
    // poster is built from (migration 55).
    if (!isPublishable(s)) continue;
    const total = sheetTotal(s);
    if (total == null) continue;
    rows.push({
      s, total, pct: percentOf(s, paperMax), rank: 0, tied: false,
      max: paperMax ?? (Number(s.max_marks ?? s.ai_result?.max_marks ?? 0) || null),
    });
  }
  rows.sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1) || b.total - a.total || collator.compare(nameOf(a.s), nameOf(b.s)));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && prev.pct === r.pct && prev.total === r.total ? prev.rank : i + 1;
  });
  rows.forEach((r, i) => { r.tied = rows[i - 1]?.rank === r.rank || rows[i + 1]?.rank === r.rank; });
  return rows;
}

/** Average percentage of the ranked copies, one decimal; null when none has a percentage. */
export function averagePct(rows: RankedRow[]): number | null {
  const pcts = rows.map(r => r.pct).filter((p): p is number => p != null);
  return pcts.length ? round1(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null;
}

export type Place = 1 | 2 | 3;
export const placeOf = (rank: number): Place | null => (rank === 1 || rank === 2 || rank === 3 ? rank : null);
export const medalName = (place: Place) => `${["Gold", "Silver", "Bronze"][place - 1]} medal`;
export const placeLabel = (rank: number) => (rank === 1 ? "1st" : rank === 2 ? "2nd" : rank === 3 ? "3rd" : `${rank}th`);

/** The copies on the podium: everyone ranked 1-3, when that is at most three students. With more (many tied for
 *  the top places) a podium would only be a wall of medals, so null: the list shows small medals instead. */
export function podiumOf(rows: RankedRow[]): RankedRow[] | null {
  const top = rows.filter(r => r.rank <= 3);
  return top.length >= 1 && top.length <= 3 ? top : null;
}

/* ── The shareable picture ───────────────────────────────────────────────────────── */

export type ShareScope = "top3" | "top10" | "all";

/** The sizes of picture worth offering for `count` ranked students ("Top 3" of three would just be everyone). */
export function shareScopes(count: number): { id: ShareScope; label: string }[] {
  const out: { id: ShareScope; label: string }[] = [];
  if (count > 3) out.push({ id: "top3", label: "Top 3" });
  if (count > 10) out.push({ id: "top10", label: "Top 10" });
  out.push({ id: "all", label: count > 3 ? `Everyone · ${count}` : "Everyone" });
  return out;
}

/** Ten is the default for a big class: a picture of the whole class would be long, and shows everyone's marks. */
export const defaultScope = (count: number): ShareScope => (count > 10 ? "top10" : "all");

/** The students a picture of this size shows. Students tied with the last place stay in, so nobody is left out. */
export function pickRows(rows: RankedRow[], scope: ShareScope): RankedRow[] {
  const n = scope === "top3" ? 3 : scope === "top10" ? 10 : Infinity;
  if (rows.length <= n) return rows;
  const cut = rows[n - 1].rank;
  return rows.filter(r => r.rank <= cut);
}

/** "scaled 50596dcb…" + "10-A" → "scaled_50596dcb_10-A_leaderboard.png" (letters of any script are kept) */
export function posterFileName(...parts: (string | null | undefined)[]): string {
  // \p{M}: the vowel signs of Hindi and other scripts are marks, not letters
  const base = parts.filter(Boolean).join(" ").replace(/[^\p{L}\p{M}\p{N}-]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  return `${base || "leaderboard"}_leaderboard.png`;
}

/* ── Which class (batch) is a copy from? ─────────────────────────────────────────── */

export interface BatchRef { id: string; name: string }

/**
 * Copy id → the teacher's batch it is shown under (null: none of the teacher's batches).
 *
 * `memberships` maps a student to every batch they are in; only the teacher's own batches count. A student can be
 * in several of those (a class and a lab group that spans classes, two subject groups), so the batches are taken
 * one at a time: the batch that holds the most of THIS check's remaining students claims them all, then the next
 * one claims what is left, and so on. A check taken by two classes therefore gives each class its own students (a
 * lab group spanning both never splits them), and a check taken by one lab group stays together. Ties go to the
 * check's own class, then alphabetically, so the answer is the same on every visit.
 */
export function assignBatches(
  sheets: CheckSheet[],
  memberships: ReadonlyMap<string, readonly string[]>,
  scope: readonly BatchRef[],
  checkBatchId?: string | null,
): Map<string, string | null> {
  const known = new Map(scope.map(b => [b.id, b]));
  const candidates = new Map<string, Set<string>>();     // copy id → its batches (only those of the teacher)
  for (const s of sheets) {
    const mine = s.student_id ? (memberships.get(s.student_id) ?? []).filter(id => known.has(id)) : [];
    if (mine.length) candidates.set(s.id, new Set(mine));
  }

  const out = new Map<string, string | null>(sheets.map(s => [s.id, null]));
  let left = [...candidates.keys()];
  while (left.length) {
    const count = new Map<string, number>();
    for (const id of left) for (const b of candidates.get(id)!) count.set(b, (count.get(b) ?? 0) + 1);
    const [best] = [...count.keys()].sort((a, b) =>
      (count.get(b)! - count.get(a)!)
      || (Number(b === checkBatchId) - Number(a === checkBatchId))
      || collator.compare(known.get(a)!.name, known.get(b)!.name)
      || (a < b ? -1 : 1));
    left = left.filter(id => {
      if (!candidates.get(id)!.has(best)) return true;
      out.set(id, best);
      return false;
    });
  }
  return out;
}

/* ── One ranking per class ───────────────────────────────────────────────────────── */

export const OVERALL = "__overall";
export const NO_CLASS = "__none";

export interface Board {
  /** batch id, NO_CLASS or OVERALL */
  key: string;
  label: string;
  rows: RankedRow[];
}

/**
 * The rankings to show: the combined one, and one per batch that has a checked copy (alphabetical, "Other
 * students" last). The page shows tabs when there are two or more batches.
 */
export function buildBoards(
  sheets: CheckSheet[],
  paperMax: number | null,
  nameOf: (s: CheckSheet) => string,
  batchOf: ReadonlyMap<string, string | null>,
  scope: readonly BatchRef[],
): { overall: Board; classes: Board[] } {
  const overall: Board = { key: OVERALL, label: "Overall", rows: rankSheets(sheets, paperMax, nameOf) };

  const byBatch = new Map<string, CheckSheet[]>();
  for (const s of sheets) {
    const key = batchOf.get(s.id) ?? NO_CLASS;
    byBatch.set(key, [...(byBatch.get(key) ?? []), s]);
  }
  const names = new Map(scope.map(b => [b.id, b.name]));
  const classes: Board[] = [...byBatch]
    .map(([key, list]): Board => ({
      key, label: key === NO_CLASS ? "Other students" : names.get(key) ?? "Class", rows: rankSheets(list, paperMax, nameOf),
    }))
    .filter(b => b.rows.length > 0)
    .sort((a, b) => Number(a.key === NO_CLASS) - Number(b.key === NO_CLASS) || collator.compare(a.label, b.label));
  return { overall, classes };
}
