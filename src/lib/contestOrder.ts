// Contest anti-cheat: show each student the questions (and MCQ options) in the order the server picked for them.
// The server sends question_order (question ids) and option_order ({qid: [original labels in display order]}).
// Display numbers and display letters are cosmetic. Every option keeps its ORIGINAL label, because that is the
// value that goes back to the server as the answer. Missing or partial order = identity (old backend).

export interface OrderableOption {
  label: string;
  text: string;
}

export interface OrderableQuestion {
  id: string;
  options?: OrderableOption[];
}

export type DisplayOption<O extends OrderableOption = OrderableOption> = O & {
  /** letter shown to the student (A, B, C...); `label` stays the original label to send back */
  letter: string;
};

export type DisplayQuestion<Q extends OrderableQuestion> = Omit<Q, "options"> & {
  /** 1..N position in the student's order */
  displayNumber: number;
  options: DisplayOption<NonNullable<Q["options"]>[number]>[];
};

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function displayLetter(index: number): string {
  return index >= 0 && index < LETTERS.length ? LETTERS[index] : String(index + 1);
}

/** Order `items` by `keys`: unknown/duplicate keys are dropped, items not mentioned are appended in their original order. */
function orderBy<T>(items: T[], keyOf: (item: T) => string, keys: unknown): T[] {
  if (!Array.isArray(keys) || keys.length === 0) return items;
  const byKey = new Map<string, T[]>();
  for (const item of items) {
    const k = keyOf(item);
    const bucket = byKey.get(k);
    if (bucket) bucket.push(item);
    else byKey.set(k, [item]);
  }
  const used = new Set<T>();
  const out: T[] = [];
  for (const k of keys) {
    if (typeof k !== "string") continue;
    const next = byKey.get(k)?.find((item) => !used.has(item));
    if (next !== undefined) {
      used.add(next);
      out.push(next);
    }
  }
  for (const item of items) if (!used.has(item)) out.push(item);
  return out;
}

export function applyOrder<Q extends OrderableQuestion>(
  questions: Q[],
  question_order?: string[] | null,
  option_order?: Record<string, string[]> | null,
): DisplayQuestion<Q>[] {
  const ordered = orderBy(questions, (q) => q.id, question_order);
  const optionOrders = option_order && typeof option_order === "object" ? option_order : {};
  return ordered.map((q, i) => {
    const number = i + 1;
    const options = orderBy(q.options ?? [], (o) => o.label, optionOrders[q.id]).map((o, j) => ({
      ...o,
      letter: displayLetter(j),
    }));
    const out: Record<string, unknown> = { ...(q as Record<string, unknown>), options, displayNumber: number };
    // keep whichever number field the caller's question shape already uses in step with the display order
    if ("questionNumber" in q) out.questionNumber = number;
    if ("question_number" in q) out.question_number = number;
    return out as DisplayQuestion<Q>;
  });
}
