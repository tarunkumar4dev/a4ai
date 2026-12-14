// NCERT practice data: odd backend rows, missing answer keys, duplicate ids, MCQ answer matching.
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { supabase } from "@/lib/supabaseClient";
import {
  checkShortAnswerClient,
  fetchChapterStats,
  fetchQuestionPage,
  hasQuestions,
  inferAnswerMode,
  matchOption,
  normalizePracticeLanguage,
  parseBookmarkLanguage,
  parseOptions,
  parseQuestions,
  parseStats,
  practiceKeys,
  practiceSessionHref,
  questionsFromDb,
  resetPracticeApiCaches,
  startOrResumePracticeSession,
  statsFromDb,
  SUBJECTS_BY_CLASS,
} from "./practiceApi";

describe("parseStats", () => {
  it("keeps chapters with questions, sorted by chapter number", () => {
    const s = parseStats({ chapters: [
      { chapter: "Statistics", total: 90, chapter_no: 13, types: [{ name: "exercise", count: 60 }, { name: "x", count: 0 }] },
      { chapter: "Real Numbers", total: 40, chapter_no: 1, types: [] },
      { chapter: "", total: 5 }, { chapter: "Empty", total: 0 },
    ] });
    expect(s.map((c) => c.chapter)).toEqual(["Real Numbers", "Statistics"]);
    expect(s[1].types).toEqual([{ name: "exercise", count: 60 }]);
  });
  it("garbage → empty list", () => {
    for (const d of [null, {}, { chapters: "x" }, 7]) expect(parseStats(d)).toEqual([]);
  });
});

describe("parseQuestions", () => {
  it("normalises answers ('None' / empty = no key), options (JSON string or array) and drops duplicates", () => {
    const p = parseQuestions({ total: 3, hasMore: true, questions: [
      { id: 1, question_text: "Q1", answer: "None", options: "[\"a1\",\"a2\"]", difficulty: "easy" },
      { id: 2, question_text: "Q2", answer: "  (b) ", options: [{ text: "x" }, "y"], figure_missing: true },
      { id: 1, question_text: "Q1 again" },
      { id: 3, question_text: "" },
      { id: 4, question_text: "Q4", question_table: [["h1", "h2"], [1, null]] },
    ] });
    expect(p.questions.map((q) => q.id)).toEqual(["1", "2", "4"]);
    expect(p.questions[0]).toMatchObject({ answer: null, options: ["a1", "a2"], difficulty: "easy" });
    expect(p.questions[1]).toMatchObject({ answer: "(b)", options: ["x", "y"], figureMissing: true });
    expect(p.questions[2].table).toEqual([["h1", "h2"], ["1", ""]]);
    expect(p).toMatchObject({ total: 3, hasMore: true });
  });
  it("broken options string → no options (never throws)", () => {
    expect(parseQuestions({ questions: [{ id: 9, question_text: "Q", options: "['py list']" }] }).questions[0].options).toEqual([]);
  });
});

describe("matchOption", () => {
  const opts = ["is zero.", "decreases towards its end.", "increases towards its end.", "is the same at all points."];
  it("letters with a delimiter", () => {
    expect(matchOption("(d)", opts)).toBe(3);
    expect(matchOption("b)", opts)).toBe(1);
    expect(matchOption("C.", opts)).toBe(2);
    expect(matchOption("a", opts)).toBe(0);
    expect(matchOption("Option (b)", opts)).toBe(1);
  });
  it("the option's own text", () => {
    expect(matchOption("Is the same at all points", opts)).toBe(3);
  });
  it("never reads the word 'a' as option a, and gives up instead of guessing", () => {
    expect(matchOption("a magnet attracts iron", opts)).toBeNull();
    expect(matchOption("(f)", opts)).toBeNull();
    expect(matchOption(null, opts)).toBeNull();
    expect(matchOption("(a)", [])).toBeNull();
  });
});

describe("catalogue + links", () => {
  it("class 8 has no subjects; others do", () => {
    expect(hasQuestions("8")).toBe(false);
    expect(hasQuestions("10")).toBe(true);
    expect(SUBJECTS_BY_CLASS["7"]).toEqual(["Mathematics"]);
  });
  it("session links keep only what is set", () => {
    expect(practiceSessionHref({ c: "10", s: "Mathematics", ch: "Real Numbers" })).toBe("/practice/session?class=10&subject=Mathematics&chapter=Real+Numbers");
    expect(practiceSessionHref({ c: "10", s: "Science", ch: "Light", type: "mcq", page: 2, q: 3 })).toContain("type=mcq&page=2&q=3");
    expect(practiceSessionHref({ c: "10", s: "Science", ch: "Light", diff: "hard", sessionId: "s-1", bookmarked: true })).toContain("diff=hard&session=s-1&bookmarked=1");
  });
});

describe("parseOptions, answerMode & short answer verification", () => {
  it("normalizes repeated prefixes, strips own option letters, and unwraps object wrappers", () => {
    expect(parseOptions('["(A) (A) 2", "B) 4", "C. 6", "(D) 8"]')).toEqual(["2", "4", "6", "8"]);
    expect(parseOptions({ options: ["Option one", "Option two"] })).toEqual(["Option one", "Option two"]);
    expect(parseOptions({ A: "10", B: "20" })).toEqual(["10", "20"]);
  });

  it("infers mcq, short, self_study, and none accurately", () => {
    expect(inferAnswerMode(["2", "4"], "A", "mcq")).toBe("mcq");
    expect(inferAnswerMode([], "0.5", "short_answer")).toBe("short");
    expect(inferAnswerMode([], "Prove that triangle ABC is congruent to triangle DEF.", "long_answer")).toBe("self_study");
    expect(inferAnswerMode([], "None", "exercise")).toBe("none");
  });

  it("validates short objective answers cleanly", () => {
    expect(checkShortAnswerClient("0.5", ".50")).toBe(true);
    expect(checkShortAnswerClient(" Answer: 42 ", "42.")).toBe(true);
    expect(checkShortAnswerClient("Newton", "newton")).toBe(true);
    expect(checkShortAnswerClient("41", "42")).toBe(false);
  });

  it("parses server chapter stats and attempt metadata when returned by RPC", () => {
    const s = parseStats({
      chapters: [{ chapter: "Real Numbers", chapter_no: 1, total: 10, solved_count: 3, bookmarked_count: 2, types: [], difficulties: [{ name: "easy", count: 5 }] }],
    });
    expect(s[0]).toMatchObject({ solvedCount: 3, bookmarkedCount: 2, difficulties: [{ name: "easy", count: 5 }] });

    const q = parseQuestions({
      total: 1,
      hasMore: false,
      questions: [{
        id: 12,
        question_text: "LCM of 6 and 20",
        options: ["12", "60"],
        answer: "60",
        answer_mode: "mcq",
        correct_index: 1,
        already_rewarded: true,
        is_bookmarked: true,
        attempt: { id: "att-1", status: "answered", selected_option: 1, submitted_answer: null, is_correct: true, is_revealed: false, coins_awarded: 1 },
      }],
    });
    expect(q.questions[0]).toMatchObject({
      answerMode: "mcq",
      correctIndex: 1,
      alreadyRewarded: true,
      isBookmarked: true,
    });
    expect(q.questions[0].attempt?.coinsAwarded).toBe(1);
  });
});

describe("bilingual PYQ language filter, URL serialization, cache keys & backend safety", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    resetPracticeApiCaches();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = realFetch;
  });

  it("normalizes language variants safely and includes lang=hi only for Hindi links", () => {
    expect(normalizePracticeLanguage(undefined)).toBe("en");
    expect(normalizePracticeLanguage(null)).toBe("en");
    expect(normalizePracticeLanguage("")).toBe("en");
    expect(normalizePracticeLanguage("  ")).toBe("en");
    expect(normalizePracticeLanguage("EN")).toBe("en");
    expect(normalizePracticeLanguage("English")).toBe("en");
    expect(normalizePracticeLanguage("fr")).toBe("en");
    expect(normalizePracticeLanguage("hi")).toBe("hi");
    expect(normalizePracticeLanguage("HI")).toBe("hi");
    expect(normalizePracticeLanguage(" Hindi ")).toBe("hi");
    expect(normalizePracticeLanguage("hi-IN")).toBe("hi");

    expect(practiceSessionHref({ c: "12", s: "Accountancy", ch: "Partnership Basic Concepts" })).not.toContain("lang=");
    expect(practiceSessionHref({ c: "12", s: "Accountancy", ch: "Partnership Basic Concepts", lang: "en" })).not.toContain("lang=");
    expect(practiceSessionHref({ c: "12", s: "Accountancy", ch: "Partnership Basic Concepts", lang: "hi" })).toContain("lang=hi");
  });

  it("classifies bookmark languages explicitly without silently mapping unknown tags to English", () => {
    expect(parseBookmarkLanguage(null)).toBe("legacy");
    expect(parseBookmarkLanguage(undefined)).toBe("legacy");
    expect(parseBookmarkLanguage("")).toBe("legacy");
    expect(parseBookmarkLanguage("   ")).toBe("legacy");
    expect(parseBookmarkLanguage("en")).toBe("en");
    expect(parseBookmarkLanguage("EN")).toBe("en");
    expect(parseBookmarkLanguage("English")).toBe("en");
    expect(parseBookmarkLanguage("hi")).toBe("hi");
    expect(parseBookmarkLanguage("HI")).toBe("hi");
    expect(parseBookmarkLanguage("Hindi")).toBe("hi");
    expect(parseBookmarkLanguage("hi-IN")).toBe("hi");
    expect(parseBookmarkLanguage("fr")).toBe("unknown");
    expect(parseBookmarkLanguage(42)).toBe("unknown");
  });

  it("treats empty zero-question RPC session payloads as null without throwing", async () => {
    vi.spyOn(supabase, "rpc").mockResolvedValueOnce({
      data: { empty: true, id: null, language: "hi", total_questions: 0 },
      error: null,
    } as never);
    const res = await startOrResumePracticeSession({
      cls: "10",
      subject: "Mathematics",
      chapter: "Triangles",
      language: "hi",
    });
    expect(res).toBeNull();
  });

  it("includes normalized language in stats and page React Query keys (Gate 6)", () => {
    expect(practiceKeys.stats("12", "Accountancy")).toEqual(["practice", "stats", "12", "Accountancy", "en"]);
    expect(practiceKeys.stats("12", "Accountancy", "HI")).toEqual(["practice", "stats", "12", "Accountancy", "hi"]);

    const enKey = practiceKeys.page("12", "Accountancy", "Partnership Basic Concepts", null, null, "s-1", false, 0, "en");
    const hiKey = practiceKeys.page("12", "Accountancy", "Partnership Basic Concepts", null, null, "s-1", false, 0, "hi");
    expect(enKey).not.toEqual(hiKey);
    expect(enKey[enKey.length - 1]).toBe("en");
    expect(hiKey[hiKey.length - 1]).toBe("hi");
  });

  it("serializes repeated .or() filters as independent PostgREST ANDed or=() query params (Gate 1)", async () => {
    const capturedUrls: string[] = [];
    const client = createClient("https://unit-test.supabase.co", "anon-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input) => {
          capturedUrls.push(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json", "Content-Range": "0-0/0" },
          });
        },
      },
    });

    vi.spyOn(supabase, "from").mockImplementation(((table: string) => client.from(table)) as typeof supabase.from);

    await statsFromDb("10", "Mathematics", undefined, "en");
    await questionsFromDb({ cls: "10", subject: "Mathematics", chapter: "Quadratic Equations", language: "en", page: 0 });
    await questionsFromDb({ cls: "10", subject: "Mathematics", chapter: "Quadratic Equations", language: "hi", page: 0 });

    expect(capturedUrls).toHaveLength(3);

    const enStatsUrl = new URL(capturedUrls[0]);
    expect(enStatsUrl.searchParams.getAll("or")).toEqual([
      "(quality_status.is.null,quality_status.not.in.(duplicate,junk))",
      "(language.is.null,language.ilike.en)",
    ]);

    const enPageUrl = new URL(capturedUrls[1]);
    expect(enPageUrl.searchParams.getAll("or")).toEqual([
      "(quality_status.is.null,quality_status.not.in.(duplicate,junk))",
      "(language.is.null,language.ilike.en)",
    ]);

    const hiPageUrl = new URL(capturedUrls[2]);
    expect(hiPageUrl.searchParams.getAll("or")).toEqual([
      "(quality_status.is.null,quality_status.not.in.(duplicate,junk))",
    ]);
    expect(hiPageUrl.searchParams.get("language")).toBe("ilike.hi");
  });

  it("passes p_language to RPCs, skips external backend for Hindi, and rejects unverified external EN responses (Gate 5)", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("ncert-question-stats")) {
        // Legacy external backend missing language_filtered: true -> must be rejected
        return new Response(JSON.stringify({ chapters: [{ chapter: "Mixed", total: 99, types: [] }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("ncert-questions")) {
        // External backend falsely claiming filtered or containing 'hi' leak -> must be rejected
        return new Response(
          JSON.stringify({
            language_filtered: true,
            total: 2,
            questions: [
              { id: 10, question_text: "EN Q", language: "en" },
              { id: 11, question_text: "HI Leak", language: "hi" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    globalThis.fetch = fetchSpy as typeof fetch;

    const mockClient = createClient("https://unit-test.supabase.co", "anon-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (url.includes("/rpc/get_practice_chapter_stats") || url.includes("/rpc/get_practice_questions")) {
            return new Response(JSON.stringify({ code: "PGRST202", message: "missing" }), {
              status: 404,
              headers: { "Content-Type": "application/json" },
            });
          }
          if (url.includes("/rpc/start_or_resume_practice_session")) {
            const rawBody = typeof init?.body === "string" ? init.body : "{}";
            const args = JSON.parse(rawBody) as Record<string, unknown>;
            return new Response(
              JSON.stringify({
                id: "sess-hi",
                class_grade: args.p_class,
                subject: args.p_subject,
                chapter: args.p_chapter,
                language: args.p_language,
                total_questions: 3,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } },
            );
          }
          if (url.includes("select=chapter%2Cquestion_type")) {
            return new Response(JSON.stringify([{ chapter: "Partnership Basic Concepts", question_type: "mcq" }]), {
              status: 200,
              headers: { "Content-Type": "application/json", "Content-Range": "0-0/1" },
            });
          }
          return new Response(
            JSON.stringify([{ id: 91907, question_text: "Verified EN PYQ", question_type: "mcq", language: "en", pair_id: "pyq-1" }]),
            { status: 200, headers: { "Content-Type": "application/json", "Content-Range": "0-0/1" } },
          );
        },
      },
    });
    const rpcSpy = vi.spyOn(supabase, "rpc").mockImplementation(
      ((fn: string, args?: Record<string, unknown>) => mockClient.rpc(fn, args)) as typeof supabase.rpc,
    );
    vi.spyOn(supabase, "from").mockImplementation(((table: string) => mockClient.from(table)) as typeof supabase.from);

    // Hindi skips external RAG backend completely and goes straight to DB
    const hiStats = await fetchChapterStats("12", "Accountancy", undefined, "hi");
    expect(hiStats[0]?.total).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    const hiPage = await fetchQuestionPage({ cls: "12", subject: "Accountancy", chapter: "Partnership Basic Concepts", language: "hi", page: 0 });
    expect(hiPage.questions[0]?.pairId).toBe("pyq-1");
    expect(fetchSpy).not.toHaveBeenCalled();

    // EN hits external backend, rejects unverified response / HI leakage, and falls back to DB
    const enStats = await fetchChapterStats("12", "Accountancy", undefined, "en");
    expect(enStats[0]?.chapter).toBe("Partnership Basic Concepts");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    resetPracticeApiCaches();
    const enPage = await fetchQuestionPage({ cls: "12", subject: "Accountancy", chapter: "Partnership Basic Concepts", language: "en", page: 0 });
    expect(enPage.questions.map((q) => q.id)).toEqual(["91907"]);
    expect(enPage.questions[0]?.language).toBe("en");
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const sess = await startOrResumePracticeSession({
      cls: "12",
      subject: "Accountancy",
      chapter: "Partnership Basic Concepts",
      language: "hi",
    });
    expect(sess?.language).toBe("hi");
    expect(rpcSpy).toHaveBeenCalledWith("start_or_resume_practice_session", expect.objectContaining({ p_language: "hi" }));
  });
});
