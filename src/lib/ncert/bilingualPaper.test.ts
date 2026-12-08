import { describe, expect, it } from "vitest";
import {
  bilingualAnswer,
  bilingualHistoryFields,
  blockAsRow,
  exportBlocks,
  isBilingualItem,
  isSamePaperQuestion,
  paperQuestionPayload,
  regroupSavedRows,
  sanitizeSavedSelection,
  savedSelectionIds,
  savedSelectionItem,
} from "./bilingualPaper";
import { listHasMore, paperMixesLanguages, type PyqRowFields } from "./builderQuery";

type SavedRow = PyqRowFields & { id: number; question_text?: string; marks?: number };

const en = { id: 10, question_text: "The SI unit of current is", options: ["volt", "ampere", "ohm", "watt"], answer: "B" };
const hi = { id: 11, question_text: "विद्युत धारा का SI मात्रक है", options: ["वोल्ट", "ऐम्पियर", "ओम", "वाट"], answer: "B" };

/** A "Both" list item as the backend sends it (top level = the English row). */
const pairItem = (over: Record<string, unknown> = {}) => ({
  ...en,
  source: "pyq" as const,
  language: "en" as const,
  pair_id: "p-1",
  pair_key: "p-1",
  number: 1,
  languages: ["en", "hi"] as ("en" | "hi")[],
  single_language: null,
  en: { ...en, question_table: null, image_url: null, figure_missing: false },
  hi: { ...hi, question_table: null, image_url: null, figure_missing: false },
  ...over,
});

describe("isBilingualItem", () => {
  it("needs both blocks", () => {
    expect(isBilingualItem(pairItem())).toBe(true);
    expect(isBilingualItem(pairItem({ hi: null, languages: ["en"], single_language: "en" }))).toBe(false);
    expect(isBilingualItem({ language: "hi" })).toBe(false);
  });
});

describe("isSamePaperQuestion (addToTest de-dupe)", () => {
  it("same pair_key is a duplicate even with another top-level id", () => {
    expect(isSamePaperQuestion(pairItem(), pairItem({ id: 99, en: null, hi: { ...hi } }))).toBe(true);
  });
  it("the English row added in English mode blocks the pair (shared row id)", () => {
    expect(isSamePaperQuestion({ id: 10, language: "en", pair_id: "p-1" }, pairItem())).toBe(true);
    expect(isSamePaperQuestion({ id: 11, language: "hi", pair_id: "p-1" }, pairItem({ id: 10 }))).toBe(true);
  });
  it("a single row candidate is blocked by a pair that holds it", () => {
    expect(isSamePaperQuestion(pairItem(), { id: 11, language: "hi" })).toBe(true);
    expect(isSamePaperQuestion(pairItem(), { id: 12, language: "hi" })).toBe(false);
  });
  it("different pairs are different questions", () => {
    const other = pairItem({ id: 20, pair_key: "p-2", en: { ...en, id: 20 }, hi: { ...hi, id: 21 } });
    expect(isSamePaperQuestion(pairItem(), other)).toBe(false);
  });
  it("without pair_key: the old id rule", () => {
    expect(isSamePaperQuestion({ id: 5 }, { id: 5 })).toBe(true);
    expect(isSamePaperQuestion({ id: 5 }, { id: 6 })).toBe(false);
  });
});

describe("blockAsRow", () => {
  it("renders one language as a normal row of that language", () => {
    const row = blockAsRow(pairItem(), "hi");
    expect(row.id).toBe(11);
    expect(row.question_text).toBe(hi.question_text);
    expect(row.options).toEqual(hi.options);
    expect(row.language).toBe("hi");
    expect(row.en).toBeNull();
    expect(row.hi).toBeNull();
  });
});

describe("exportBlocks", () => {
  it("both blocks, answers only for the key", () => {
    expect(exportBlocks(pairItem(), false)).toEqual({
      en: { text: en.question_text, options: en.options, answer: "" },
      hi: { text: hi.question_text, options: hi.options, answer: "" },
    });
    expect(exportBlocks(pairItem(), true)?.hi.answer).toBe("B");
  });
  it("null for a single-language or plain item", () => {
    expect(exportBlocks(pairItem({ hi: null }), true)).toBeNull();
    expect(exportBlocks({ language: "en" }, true)).toBeNull();
  });
});

/** buildQuestionsPayload's mapping as it was before bilingual items (TestBuilderPage, origin/main 00a5041). */
const legacyPayload = (q: any, includeAnswers: boolean) => ({
  id: String(q.id),
  text: q.question_text,
  options: q.options || [],
  correctAnswer: includeAnswers ? q.answer || "" : "",
  explanation: "",
  marks: q.marks,
  difficulty: q.difficulty,
  chapter: q.chapter,
  format: q.options && q.options.length > 0 ? "mcq" : "short_answer",
  section: q.section,
  subParts: q.subParts || q.sub_parts || undefined,
  image_url: q.image_url || undefined,
  imageUrl: q.image_url || undefined,
  question_table: q.question_table || undefined,
  isManual: false,
  validationStatus: "valid",
});

describe("paperQuestionPayload (buildQuestionsPayload)", () => {
  const paper = { marks: 1, difficulty: "easy", chapter: "Electricity", section: "A", paperId: "paper-10-1" };
  const plain = { ...paper, id: 7, question_text: "Define power.", options: [], answer: "P = W/t", language: "en" as const };
  const singleHi = {
    ...pairItem({ language: "hi", en: null, languages: ["hi"], single_language: "hi", id: 11, question_text: hi.question_text }),
    ...paper,
    options: hi.options,
    answer: "B",
  };
  const bilingual = { ...pairItem(), ...paper, options: en.options, answer: "B" };

  it("non-bilingual and single-language items: byte-for-byte the old payload", () => {
    for (const q of [plain, singleHi]) {
      for (const inc of [false, true]) {
        expect(JSON.stringify(paperQuestionPayload(q, inc))).toBe(JSON.stringify(legacyPayload(q, inc)));
      }
    }
  });

  it("bilingual item: the old fields + en / hi blocks", () => {
    const p = paperQuestionPayload(bilingual, true);
    expect(JSON.stringify({ ...p, en: undefined, hi: undefined })).toBe(JSON.stringify(legacyPayload(bilingual, true)));
    expect(p).toMatchSnapshot();
    expect(paperQuestionPayload(bilingual, false)).toMatchSnapshot();
  });
});

describe("Test History text", () => {
  it("English + Hindi text, options by index, MCQ answer like the backend key", () => {
    expect(bilingualHistoryFields(pairItem())).toEqual({
      text: "The SI unit of current is\nविद्युत धारा का SI मात्रक है",
      options: ["volt / वोल्ट", "ampere / ऐम्पियर", "ohm / ओम", "watt / वाट"],
      correct_answer: "(B) ampere / ऐम्पियर",
    });
  });
  it("same option text in both languages is printed once (options and answer)", () => {
    const item = pairItem({
      en: { ...en, options: ["37", "40", "34", "43"], answer: "C: 34" },
      hi: { ...hi, options: ["37", "40", "34", "43"], answer: "C" },
    });
    const h = bilingualHistoryFields(item)!;
    expect(h.options[2]).toBe("34");
    expect(h.correct_answer).toBe("(C) 34\n34");
  });
  it("text answers: English, then Hindi when it differs", () => {
    expect(bilingualAnswer({ options: [], answer: "Ohm's law" }, { options: [], answer: "ओम का नियम" })).toBe(
      "Ohm's law\nओम का नियम"
    );
    expect(bilingualAnswer({ options: [], answer: "5 cm" }, { options: [], answer: "5 cm" })).toBe("5 cm");
  });
  it("single-language items are left alone", () => {
    expect(bilingualHistoryFields(pairItem({ hi: null }))).toBeNull();
    expect(bilingualHistoryFields({ language: "hi" })).toBeNull();
  });
});

describe("saved paper", () => {
  it("bilingual item stores both ids + pair_key; others exactly as before", () => {
    expect(savedSelectionItem({ ...pairItem(), content_hash: "h", marks: 2 })).toEqual({
      id: 10,
      content_hash: "h",
      marks: 2,
      ids: [10, 11],
      pair_key: "p-1",
    });
    expect(JSON.stringify(savedSelectionItem({ id: 7, content_hash: "x", marks: 3 }))).toBe(
      JSON.stringify({ id: 7, content_hash: "x", marks: 3 })
    );
    expect(JSON.stringify(savedSelectionItem({ id: 7, marks: 3 }))).toBe(JSON.stringify({ id: 7, marks: 3 }));
  });

  it("sanitize keeps old saves and drops broken pair data", () => {
    const s = sanitizeSavedSelection(
      [{ id: 1, marks: 2 }, { id: 2, ids: [2, 3], pair_key: "k" }, { id: 4, ids: [4, "x"], pair_key: "k2" }, { id: "5" }, null],
      200
    );
    expect(s).toEqual([{ id: 1, marks: 2 }, { id: 2, ids: [2, 3], pair_key: "k" }, { id: 4 }]);
    expect(sanitizeSavedSelection("nope", 200)).toEqual([]);
    expect(sanitizeSavedSelection([{ id: 1 }, { id: 2 }], 1)).toEqual([{ id: 1 }]);
    expect(savedSelectionIds(s)).toEqual([1, 2, 3, 4]);
  });

  const enRow = { ...en, language: "en" as const, pair_id: "p-1", source: "pyq" as const, marks: 1 };
  const hiRow = { ...hi, language: "hi" as const, pair_id: "p-1", source: "pyq" as const, marks: 1 };

  it("regroups the two /by-ids rows of a pair into one item", () => {
    const saved = [{ id: 10, ids: [10, 11], pair_key: "p-1", marks: 2 }];
    const { items, gone } = regroupSavedRows<SavedRow>(saved, [hiRow, enRow]);
    expect(gone).toBe(0);
    expect(items).toHaveLength(1);
    const row = items[0].row;
    expect(row.id).toBe(10);
    expect(row.pair_key).toBe("p-1");
    expect(row.en?.id).toBe(10);
    expect(row.hi?.id).toBe(11);
    expect(row.hi?.question_text).toBe(hi.question_text);
    expect(isBilingualItem(row)).toBe(true);
    expect(items[0].saved.marks).toBe(2);
  });

  it("a pair with one row left comes back as that single-language row", () => {
    const { items, gone } = regroupSavedRows<SavedRow>([{ id: 10, ids: [10, 11], pair_key: "p-1" }], [hiRow]);
    expect(gone).toBe(0);
    expect(items[0].row).toBe(hiRow);
    expect(isBilingualItem(items[0].row)).toBe(false);
  });

  it("old saves (single ids) load as before, in saved order; missing rows count as gone", () => {
    const a = { id: 1, language: null, question_text: "A" };
    const b = { id: 2, language: "hi" as const, question_text: "B" };
    const { items, gone } = regroupSavedRows([{ id: 2 }, { id: 3 }, { id: 1 }], [a, b]);
    expect(items.map((i) => i.row)).toEqual([b, a]);
    expect(gone).toBe(1);
  });
});

describe("paperMixesLanguages with bilingual pairs", () => {
  it("bilingual pairs alone never count as a mix", () => {
    expect(paperMixesLanguages([pairItem(), pairItem({ id: 20, pair_key: "p-2" })])).toBe(false);
    expect(paperMixesLanguages([pairItem(), { language: "en" }])).toBe(false);
    expect(paperMixesLanguages([pairItem(), { language: "hi" }])).toBe(false);
  });
  it("separate English and Hindi questions still do", () => {
    expect(paperMixesLanguages([pairItem(), { language: "en" }, { language: "hi" }])).toBe(true);
    expect(paperMixesLanguages([{ language: "en" }, { language: "hi" }])).toBe(true);
  });
  it("a single-language Both item counts as its language", () => {
    const onlyHi = pairItem({ language: "hi", en: null, languages: ["hi"], single_language: "hi" });
    expect(paperMixesLanguages([onlyHi, { language: "en" }])).toBe(true);
  });
});

describe("listHasMore (library pages)", () => {
  it("bilingual pages count pairs against total", () => {
    const questions = new Array(30).fill({});
    expect(listHasMore({ ok: true, questions, total: 61, bilingual: true, hasMore: false }, 30)).toBe(true);
    expect(listHasMore({ ok: true, questions, total: 60, bilingual: true, hasMore: true }, 30)).toBe(false);
  });
  it("other pages: the backend's hasMore as before", () => {
    expect(listHasMore({ ok: true, questions: [], total: 500, hasMore: true }, 0)).toBe(true);
    expect(listHasMore({ ok: true, questions: [{}], hasMore: false }, 0)).toBe(false);
  });
});
