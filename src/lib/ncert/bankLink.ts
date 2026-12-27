/**
 * The link from a saved paper question back to its question-bank row (questions.bank_question_id, migration 74).
 *
 * Why: real results (checked copies, contests, practice) can only say how hard a question is when they point at a stable
 * question. A paper saved from the Test Builder used to keep nothing of the bank row it came from.
 *
 * Library questions only: every question the builder holds is a bank row (integer id). For an English + Hindi pair the
 * link is the English row's id. The column may not exist yet (the SQL is run after the deploy): the insert is then
 * repeated ONCE without the field, so saving a paper never depends on the migration.
 *
 * Pure (no React, no fetch) so it can be unit tested.
 */

export const BANK_LINK_COLUMN = "bank_question_id";

interface BankLinkSource {
  id?: unknown;
  en?: { id?: unknown } | null;
}

function positiveInt(v: unknown): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null;
}

/** The ncert_questions id this paper question was copied from, or null (never guessed). English row of a pair. */
export function bankQuestionId(q: BankLinkSource | null | undefined): number | null {
  if (!q) return null;
  return positiveInt(q.en?.id) ?? positiveInt(q.id);
}

/** `{ bank_question_id: n }` for a library question, `{}` otherwise: spread it into the row so nothing else changes. */
export function bankLinkField(q: BankLinkSource | null | undefined): { bank_question_id?: number } {
  const id = bankQuestionId(q);
  return id === null ? {} : { [BANK_LINK_COLUMN]: id };
}

/** `{ bank_question_id: n }` from an already-saved questions row (copy, re-save): only a safe positive integer is carried. */
export function savedBankLinkField(row: { bank_question_id?: unknown } | null | undefined): { bank_question_id?: number } {
  const id = positiveInt(row?.bank_question_id);
  return id === null ? {} : { [BANK_LINK_COLUMN]: id };
}

export interface InsertError {
  message?: string | null;
  details?: string | null;
  code?: string | null;
}

/** PostgREST "Could not find the 'bank_question_id' column ... in the schema cache" (PGRST204) or Postgres 42703. */
export function isMissingBankColumn(error: InsertError | null | undefined): boolean {
  if (!error) return false;
  const text = `${error.message ?? ""} ${error.details ?? ""}`;
  if (!text.includes(BANK_LINK_COLUMN)) return false;
  return error.code === "PGRST204" || error.code === "42703" || /column|schema cache|does not exist/i.test(text);
}

export function withoutBankLink<T extends Record<string, unknown>>(rows: T[]): T[] {
  return rows.map((r) => {
    const { [BANK_LINK_COLUMN]: _dropped, ...rest } = r;
    return rest as T;
  });
}

/**
 * Inserts the rows; when the only problem is the missing bank-link column, inserts them once more without it.
 * Any other error is returned as it is (no retry), and a second failure is returned too.
 */
export async function insertWithBankLink<T extends Record<string, unknown>>(
  insert: (rows: T[]) => PromiseLike<{ error: InsertError | null }>,
  rows: T[]
): Promise<{ error: InsertError | null; retriedWithoutLink: boolean }> {
  const first = await insert(rows);
  if (!first.error || !isMissingBankColumn(first.error) || !rows.some((r) => BANK_LINK_COLUMN in r)) {
    return { error: first.error, retriedWithoutLink: false };
  }
  const second = await insert(withoutBankLink(rows));
  return { error: second.error, retriedWithoutLink: true };
}
