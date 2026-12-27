// src/components/checker/testUsability.ts
// Step 1 of "Check Copies" (source = "From my tests"): which saved tests have questions to build a marking scheme from.
// A test with no saved question rows can never be checked, so it is shown but disabled, with the reason.
// "unknown" = we could not tell (the lookup failed or came back empty); it is NEVER treated as "yes".

export type Usability = "yes" | "no" | "unknown";

export const NO_QUESTIONS_TEXT = 'No questions saved for this test — use "Photo of paper"';
export const UNKNOWN_QUESTIONS_TEXT = "Could not check whether this test has questions";

/** PostgREST returns at most this many rows per request. */
export const PAGE = 1000;

/**
 * @param testIds every test shown in the picker
 * @param rows    the `questions.test_id` rows found for them (null when the lookup failed)
 * @param failed  the lookup returned an error
 *
 *  - error, or no rows at all while tests exist → every test is "unknown" (RLS, a failed call, or every test empty:
 *    from here they cannot be told apart, so none is called usable)
 *  - some rows → a test with rows is "yes", one without is "no"
 */
export function computeUsability(testIds: string[], rows: { test_id: string }[] | null, failed: boolean): Map<string, Usability> {
  const out = new Map<string, Usability>();
  if (failed || !rows || (rows.length === 0 && testIds.length > 0)) {
    testIds.forEach(id => out.set(id, "unknown"));
    return out;
  }
  const withQs = new Set(rows.map(r => r.test_id));
  testIds.forEach(id => out.set(id, withQs.has(id) ? "yes" : "no"));
  return out;
}

/** Usable first, then unknown, then the ones with no questions; newest first inside each group (stable). */
export function sortByUsability<T extends { usability?: Usability }>(list: T[]): T[] {
  const rank = (t: T) => (t.usability === "no" ? 2 : t.usability === "unknown" ? 1 : 0);
  return list.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map(x => x.t);
}

/** One page of `questions.test_id` rows: rows from..to (inclusive). */
export type QuestionPager = (from: number, to: number) => PromiseLike<{ data: { test_id: string }[] | null; error: unknown }>;

/** Reads every page (a long test is hundreds of rows, so 40 tests pass 1000 and the cap would cut some off). */
export async function fetchQuestionRows(pager: QuestionPager, maxPages = 20): Promise<{ rows: { test_id: string }[] | null; failed: boolean }> {
  const rows: { test_id: string }[] = [];
  try {
    for (let p = 0; p < maxPages; p++) {
      const { data, error } = await pager(p * PAGE, p * PAGE + PAGE - 1);
      if (error || !data) return { rows: null, failed: true };
      rows.push(...data);
      if (data.length < PAGE) return { rows, failed: false };
    }
  } catch {
    return { rows: null, failed: true };
  }
  return { rows: null, failed: true };   // more than maxPages pages: do not claim to know
}
