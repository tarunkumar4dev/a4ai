import { describe, expect, it, vi } from "vitest";
import {
  BANK_LINK_COLUMN,
  bankLinkField,
  savedBankLinkField,
  bankQuestionId,
  insertWithBankLink,
  isMissingBankColumn,
  withoutBankLink,
} from "./bankLink";

const missingCol = {
  code: "PGRST204",
  message: "Could not find the 'bank_question_id' column of 'questions' in the schema cache",
};

describe("bankQuestionId", () => {
  it("is the bank row id of a library question", () => {
    expect(bankQuestionId({ id: 48213 })).toBe(48213);
  });

  it("is the English row's id for an English + Hindi pair", () => {
    expect(bankQuestionId({ id: 7002, en: { id: 7001 } })).toBe(7001);
    // the pair item's own id is the English row too, but the block is what the backend promises
    expect(bankQuestionId({ id: 7001, en: { id: 7001 } })).toBe(7001);
  });

  it("is the item's own id when there is no English block (a single Hindi row)", () => {
    expect(bankQuestionId({ id: 7002, en: null })).toBe(7002);
  });

  it("is null for anything that is not a positive integer id", () => {
    for (const id of [0, -3, 1.5, NaN, 1e30, 2 ** 63, "915", null, undefined, true, {}]) {
      expect(bankQuestionId({ id })).toBeNull();
    }
    expect(bankQuestionId(null)).toBeNull();
    expect(bankQuestionId(undefined)).toBeNull();
    expect(bankQuestionId({ id: "uuid-like", en: {} })).toBeNull();
  });
});

describe("bankLinkField", () => {
  it("spreads into a row as one key, or nothing", () => {
    expect({ text: "q", ...bankLinkField({ id: 5 }) }).toEqual({ text: "q", bank_question_id: 5 });
    expect({ text: "q", ...bankLinkField({ id: "x" }) }).toEqual({ text: "q" });
    expect(Object.keys({ text: "q", ...bankLinkField({ id: "x" }) })).toEqual(["text"]);
  });
});

describe("savedBankLinkField", () => {
  it("carries a saved row's link, and nothing for anything unsafe", () => {
    expect(savedBankLinkField({ bank_question_id: 48213 })).toEqual({ bank_question_id: 48213 });
    for (const v of [null, undefined, 0, -2, 1.5, "7", 1e30, 2 ** 63]) expect(savedBankLinkField({ bank_question_id: v })).toEqual({});
    expect(savedBankLinkField(null)).toEqual({});
  });
});

describe("isMissingBankColumn", () => {
  it("recognises the PostgREST schema-cache error and the Postgres one", () => {
    expect(isMissingBankColumn(missingCol)).toBe(true);
    expect(isMissingBankColumn({ code: "42703", message: 'column "bank_question_id" of relation "questions" does not exist' })).toBe(true);
  });

  it("ignores every other error, including another missing column", () => {
    expect(isMissingBankColumn(null)).toBe(false);
    expect(isMissingBankColumn({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe(false);
    expect(isMissingBankColumn({ code: "PGRST204", message: "Could not find the 'topic' column of 'questions' in the schema cache" })).toBe(false);
    expect(isMissingBankColumn({ code: "42501", message: "new row violates row-level security policy" })).toBe(false);
  });
});

describe("withoutBankLink", () => {
  it("removes only the link", () => {
    expect(withoutBankLink([{ text: "a", bank_question_id: 1 }, { text: "b" }])).toEqual([{ text: "a" }, { text: "b" }]);
  });
});

describe("insertWithBankLink", () => {
  const rows = [{ text: "a", [BANK_LINK_COLUMN]: 1 }, { text: "b", [BANK_LINK_COLUMN]: 2 }];

  it("inserts once when the column exists", async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    const out = await insertWithBankLink(insert, rows);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(rows);
    expect(out).toEqual({ error: null, retriedWithoutLink: false });
  });

  it("retries exactly once without the field when the column does not exist", async () => {
    const insert = vi.fn().mockResolvedValueOnce({ error: missingCol }).mockResolvedValueOnce({ error: null });
    const out = await insertWithBankLink(insert, rows);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(insert.mock.calls[1][0]).toEqual([{ text: "a" }, { text: "b" }]);
    expect(out).toEqual({ error: null, retriedWithoutLink: true });
  });

  it("does not retry a second time when the retry fails too", async () => {
    const other = { code: "42501", message: "permission denied" };
    const insert = vi.fn().mockResolvedValueOnce({ error: missingCol }).mockResolvedValueOnce({ error: other });
    const out = await insertWithBankLink(insert, rows);
    expect(insert).toHaveBeenCalledTimes(2);
    expect(out.error).toEqual(other);
  });

  it("does not retry an unrelated error", async () => {
    const other = { code: "23503", message: "foreign key violation" };
    const insert = vi.fn().mockResolvedValue({ error: other });
    const out = await insertWithBankLink(insert, rows);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(out).toEqual({ error: other, retriedWithoutLink: false });
  });

  it("does not retry when no row carried the link (nothing to drop)", async () => {
    const insert = vi.fn().mockResolvedValue({ error: missingCol });
    const out = await insertWithBankLink(insert, [{ text: "generated" }]);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(out.retriedWithoutLink).toBe(false);
  });
});
