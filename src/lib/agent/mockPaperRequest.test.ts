// The mock agent's paper request reader (mockPaperRequest.ts): English, Hindi (Devanagari) and Hinglish sentences give the
// class, subject, chapter number, question count and difficulty; the mock adapter turns them into the blueprint card.
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "./events";
import { blueprintFor, isPaperRequest, parsePaperRequest, sectionsFor, type PaperRequest } from "./mockPaperRequest";

const THREE_FOUR_TWENTY: PaperRequest = { classGrade: 10, subject: "Mathematics", chapter: 3, count: 20, difficulty: "medium" };

const EN = "Make a Class 10 Maths paper, Chapter 3, 20 questions, medium difficulty";
const HI = "दसवीं कक्षा गणित अध्याय तीन, बीस प्रश्न, मध्यम कठिनाई का पेपर बनाओ";
const HINGLISH = "class 10 maths ka teesra chapter, 20 question ka medium paper bana do";

describe("parsePaperRequest: the three languages", () => {
  it.each([["English", EN], ["Hindi", HI], ["Hinglish", HINGLISH]])("%s: class 10, Mathematics, chapter 3, 20 questions, medium", (_l, text) => {
    expect(parsePaperRequest(text)).toEqual(THREE_FOUR_TWENTY);
    expect(isPaperRequest(text)).toBe(true);
  });

  it("the plain English line without a verb is a paper request too (chapter + count)", () => {
    const text = "Class 10 Maths, Chapter 3, 20 questions, medium difficulty";
    expect(parsePaperRequest(text)).toEqual(THREE_FOUR_TWENTY);
    expect(isPaperRequest(text)).toBe(true);
  });

  it("Hindi typed with Latin digits and the Devanagari ordinal ending", () => {
    expect(parsePaperRequest("10वीं कक्षा गणित अध्याय 3, 20 प्रश्न, मध्यम कठिनाई, पेपर बनाइए")).toEqual(THREE_FOUR_TWENTY);
    expect(parsePaperRequest("१०वीं कक्षा गणित अध्याय ३, २० प्रश्न, मध्यम, पेपर बनाइए")).toEqual(THREE_FOUR_TWENTY); // Devanagari digits
  });
});

describe("parsePaperRequest: chapter number as a digit, a word or an ordinal", () => {
  it.each([
    ["chapter 3", 3], ["Chapter number 3", 3], ["chapter no. 3", 3], ["ch 3", 3], ["ch-3", 3], ["chapter three", 3], ["chapter teen", 3],
    ["3rd chapter", 3], ["third chapter", 3], ["teesra chapter", 3], ["teesre chapter", 3], ["tisra chapter", 3],
    ["अध्याय 3", 3], ["अध्याय तीन", 3], ["अध्याय संख्या 3", 3], ["तीसरा अध्याय", 3], ["तीसरे अध्याय", 3], ["पाठ 3", 3], ["अध्याय ३", 3],
    ["chapter 1", 1], ["pehla chapter", 1], ["पहला अध्याय", 1], ["doosra chapter", 2], ["chautha chapter", 4], ["4th chapter", 4],
    ["paanchva chapter", 5], ["5th chapter", 5], ["chhatha chapter", 6], ["छठा अध्याय", 6], ["saatva chapter", 7], ["आठवां अध्याय", 8],
    ["chapter 14", 14], ["chaudahva chapter", 14], ["चौदहवां अध्याय", 14], ["fourteenth chapter", 14], ["adhyay das", 10], ["tenth chapter", 10],
  ])("%s -> chapter %i", (text, n) => {
    expect(parsePaperRequest(text).chapter).toBe(n);
  });

  it("no chapter word, or no number next to it, is null", () => {
    expect(parsePaperRequest("class 10 maths 20 questions").chapter).toBeNull();
    expect(parsePaperRequest("chapter wise paper").chapter).toBeNull();
    expect(parsePaperRequest("chapter 0").chapter).toBeNull();
  });

  it("the number after 'chapter' that belongs to the next phrase is not the chapter", () => {
    const r = parsePaperRequest("class 10 maths ka chapter, 20 question ka paper");
    expect(r.chapter).toBeNull();
    expect(r.count).toBe(20);
  });

  it("a chapter number and a count side by side, with or without the comma", () => {
    expect(parsePaperRequest("chapter 3 20 questions")).toMatchObject({ chapter: 3, count: 20 });
    expect(parsePaperRequest("chapter 3, 20 questions")).toMatchObject({ chapter: 3, count: 20 });
    expect(parsePaperRequest("20 questions from chapter 3")).toMatchObject({ chapter: 3, count: 20 });
    expect(parsePaperRequest("20 प्रश्न अध्याय 3 से")).toMatchObject({ chapter: 3, count: 20 });
  });
});

describe("parsePaperRequest: class", () => {
  it.each([
    ["class 10", 10], ["Class-9", 9], ["class ten", 10], ["grade 8", 8], ["std 12", 12], ["10th class", 10], ["10th", 10], ["9th maths", 9],
    ["tenth class", 10], ["dasvi class", 10], ["dasvin kaksha", 10], ["nauvi kaksha", 9], ["kaksha 10", 10], ["klas 11", 11],
    ["कक्षा 10", 10], ["कक्षा दस", 10], ["दसवीं कक्षा", 10], ["दसवीं गणित", 10], ["10वीं", 10], ["नौवीं कक्षा", 9], ["ग्यारहवीं कक्षा", 11],
    ["बारहवीं", 12], ["सातवीं कक्षा", 7], ["आठवीं कक्षा", 8], ["क्लास 10", 10], ["12वीं कक्षा", 12],
  ])("%s -> class %i", (text, n) => {
    expect(parsePaperRequest(text).classGrade).toBe(n);
  });

  it("an ordinal next to 'chapter' is the chapter, not the class", () => {
    expect(parsePaperRequest("teesra chapter ka paper")).toMatchObject({ chapter: 3, classGrade: null });
    expect(parsePaperRequest("3rd chapter ka paper")).toMatchObject({ chapter: 3, classGrade: null });
    expect(parsePaperRequest("class 9 teesra chapter")).toMatchObject({ chapter: 3, classGrade: 9 });
  });

  it("a number that is not a class (a count, a mark total) is not the class", () => {
    expect(parsePaperRequest("20 questions, 40 marks").classGrade).toBeNull();
    expect(parsePaperRequest("class 20 questions").classGrade).toBeNull();
  });
});

describe("parsePaperRequest: number of questions", () => {
  it.each([
    ["20 questions", 20], ["20 question", 20], ["20questions", 20], ["20 qs", 20], ["20 ques", 20], ["twenty questions", 20],
    ["twenty five questions", 25], ["twenty-five questions", 25], ["thirty questions", 30], ["25 सवाल", 25], ["बीस प्रश्न", 20], ["20 प्रश्नों का पेपर", 20],
    ["bees sawal", 20], ["20 sawaal", 20], ["pachchis sawal", 25], ["पच्चीस सवाल", 25], ["10 question ka paper", 10], ["पंद्रह प्रश्न", 15],
    ["5 questions", 5], ["do sawal", 2],
  ])("%s -> %i", (text, n) => {
    expect(parsePaperRequest(text).count).toBe(n);
  });

  it("one number answers one field: 'class 10 questions' is class 10, not 10 questions", () => {
    expect(parsePaperRequest("class 10 questions")).toMatchObject({ classGrade: 10, count: null });
    expect(parsePaperRequest("10th class questions")).toMatchObject({ classGrade: 10, count: null });
  });

  it("marks are not questions", () => {
    expect(parsePaperRequest("Class 10 trigonometry test banao, 40 marks").count).toBeNull();
    expect(parsePaperRequest("40 अंक का पेपर").count).toBeNull();
  });
});

describe("parsePaperRequest: difficulty", () => {
  it.each([
    ["medium difficulty", "medium"], ["medium level", "medium"], ["मध्यम कठिनाई", "medium"], ["madhyam", "medium"], ["moderate", "medium"],
    ["hard", "hard"], ["difficult paper", "hard"], ["kathin", "hard"], ["कठिन", "hard"], ["mushkil sawal", "hard"],
    ["easy", "easy"], ["simple", "easy"], ["aasan", "easy"], ["आसान", "easy"], ["saral", "easy"],
    ["mixed", "mixed"], ["मिश्रित", "mixed"], ["easy aur hard", "mixed"], ["आसान और कठिन", "mixed"],
  ])("%s -> %s", (text, d) => {
    expect(parsePaperRequest(text).difficulty).toBe(d);
  });

  it("'difficulty' and 'कठिनाई' alone do not mean hard", () => {
    expect(parsePaperRequest("difficulty").difficulty).toBeNull();
    expect(parsePaperRequest("कठिनाई").difficulty).toBeNull();
    expect(parsePaperRequest("paper banao").difficulty).toBeNull();
  });
});

describe("parsePaperRequest: subject", () => {
  it.each([
    ["maths", "Mathematics"], ["Math paper", "Mathematics"], ["Mathematics", "Mathematics"], ["ganit", "Mathematics"], ["गणित", "Mathematics"],
    ["science", "Science"], ["vigyan", "Science"], ["विज्ञान", "Science"], ["social science", "Social Science"], ["सामाजिक विज्ञान", "Social Science"],
    ["sst", "Social Science"], ["samajik vigyan", "Social Science"], ["English paper", "English"], ["हिंदी का पेपर", "Hindi"], ["हिन्दी", "Hindi"],
  ])("%s -> %s", (text, s) => {
    expect(parsePaperRequest(text).subject).toBe(s);
  });

  it("'in English' / 'hindi mein' name the language of the paper, not the subject", () => {
    expect(parsePaperRequest("maths paper in english").subject).toBe("Mathematics");
    expect(parsePaperRequest("hindi mein science ka paper").subject).toBe("Science");
    expect(parsePaperRequest("paper in hindi").subject).toBeNull();
    expect(parsePaperRequest("हिंदी में गणित का पेपर").subject).toBe("Mathematics");
  });

  it("nothing found is all null", () => {
    expect(parsePaperRequest("attendance kaisi hai")).toEqual({ classGrade: null, subject: null, chapter: null, count: null, difficulty: null });
    expect(parsePaperRequest("")).toEqual({ classGrade: null, subject: null, chapter: null, count: null, difficulty: null });
  });
});

describe("isPaperRequest", () => {
  it.each([
    "test banao", "paper banao", "10th maths ka paper banao", "Class 10 trigonometry test banao, 40 marks", "paper generate karo",
    "make a paper", "create a quiz", "generate a test for class 9", "पेपर बनाओ", "कक्षा 9 विज्ञान का पेपर चाहिए", "प्रश्नपत्र तैयार करो",
    "class 9 science paper chahiye", "class 9 science chapter 2 ka paper", "bees sawal ka paper", "paper bana do", "exam banaiye class 10",
    "class 10 maths chapter 3 20 questions",
  ])("%s: yes", (text) => {
    expect(isPaperRequest(text)).toBe(true);
  });

  it.each([
    "Meri classes ki is mahine ki attendance", "Mere tests ke marks summary", "Teachers ne kitne tests banaye", "75% se kam attendance wale students",
    "ECE 1 ki attendance", "Department ka section-wise comparison", "Q5 (q5) replace karo", "Q3 (q3) easier karo", "Q2 (q2) ke marks change karo: ",
    "slow explain karo", "Pichhle 4 hafte ka attendance trend", "how many papers did I make", "मेरी कक्षाओं की उपस्थिति कितनी है", "class 10 attendance",
    "Rahul Kumar ECE-2 ki attendance kitni hai zara batao", "hello", "",
  ])("%s: no", (text) => {
    expect(isPaperRequest(text)).toBe(false);
  });

  it("a request that mentions sections or detail is still a paper request", () => {
    expect(isPaperRequest("class 10 maths ka paper banao, 3 sections, detail me")).toBe(true);
  });
});

describe("sectionsFor / blueprintFor", () => {
  const total = (s: { count: number; marks_each: number }[]) => s.reduce((n, x) => n + x.count * x.marks_each, 0);

  it("no count (or 8) is the original 4 + 2 + 2 = 20 marks layout", () => {
    expect(sectionsFor(null)).toEqual([
      { section: "A", qtype: "mcq", count: 4, marks_each: 1 },
      { section: "B", qtype: "short_answer", count: 2, marks_each: 3 },
      { section: "C", qtype: "long_answer", count: 2, marks_each: 5 },
    ]);
    expect(sectionsFor(8)).toEqual(sectionsFor(null));
  });

  it("20 questions: 10 MCQs, 5 short, 5 long = 50 marks; every count adds up and sections stay A, B, C in order", () => {
    expect(sectionsFor(20).map((s) => s.count)).toEqual([10, 5, 5]);
    for (let n = 1; n <= 99; n++) {
      const s = sectionsFor(n);
      expect(s.reduce((x, y) => x + y.count, 0)).toBe(n);
      expect(s.map((x) => x.section)).toEqual(["A", "B", "C"].slice(0, s.length));
      expect(s.every((x) => x.count > 0)).toBe(true);
    }
  });

  it("the request's fields are in the blueprint and the total is the sum of the sections (Confirm stays enabled)", () => {
    const bp = blueprintFor(THREE_FOUR_TWENTY);
    expect(bp).toMatchObject({
      class_grade: 10, subject: "Mathematics", chapters: ["Pair of Linear Equations in Two Variables"], chapter_number: 3,
      question_count: 20, difficulty: "medium", total_marks: 50, duration_min: 115,
    });
    expect(bp.total_marks).toBe(total(bp.sections));
  });

  it("nothing named: the original blueprint (Class 10 Maths, Chapter 8, medium, 8 questions, 20 marks, 45 min)", () => {
    expect(blueprintFor(parsePaperRequest("paper banao"))).toEqual({
      class_grade: 10, subject: "Mathematics", chapters: ["Introduction to Trigonometry"], chapter_number: 8, difficulty: "medium",
      question_count: 8, total_marks: 20, duration_min: 45, sections: sectionsFor(null),
    });
    expect(blueprintFor(parsePaperRequest("Class 10 trigonometry test banao, 40 marks"))).toMatchObject({ question_count: 8, total_marks: 20, chapter_number: 8 });
  });

  it("another class or subject has no chapter 8 by default; a named chapter outside Class 10 Maths is 'Chapter N'", () => {
    expect(blueprintFor(parsePaperRequest("class 9 science ka paper banao"))).toMatchObject({ class_grade: 9, subject: "Science", chapters: [], chapter_number: null });
    expect(blueprintFor(parsePaperRequest("class 9 science chapter 2 paper banao"))).toMatchObject({ chapters: ["Chapter 2"], chapter_number: 2 });
    expect(blueprintFor(parsePaperRequest("class 10 maths chapter 20 paper banao"))).toMatchObject({ chapters: ["Chapter 20"], chapter_number: 20 });
  });

  it("each of the 14 Class 10 Maths chapters has its name", () => {
    expect(blueprintFor({ ...THREE_FOUR_TWENTY, chapter: 1 }).chapters).toEqual(["Real Numbers"]);
    expect(blueprintFor({ ...THREE_FOUR_TWENTY, chapter: 8 }).chapters).toEqual(["Introduction to Trigonometry"]);
    expect(blueprintFor({ ...THREE_FOUR_TWENTY, chapter: 14 }).chapters).toEqual(["Probability"]);
  });
});

describe("mock adapter: the blueprint follows the request", () => {
  beforeEach(async () => { (window as unknown as { __AGENT_MOCK_LATENCY__: number }).__AGENT_MOCK_LATENCY__ = 0; (await import("./mock")).resetMock(); });
  const ask = async (message: string) => {
    const { mockApi } = await import("./mock");
    const got: AgentEvent[] = [];
    await mockApi.chat({ body: { message }, onEvent: (e) => got.push(e) });
    return got;
  };

  it.each([["English", EN], ["Hindi", HI], ["Hinglish", HINGLISH]])("%s request: chapter 3, 20 questions, medium; nothing generated yet", async (_l, text) => {
    const got = await ask(text);
    const bp = got.find((e) => e.type === "blueprint");
    expect(bp).toMatchObject({
      class_grade: 10, subject: "Mathematics", chapters: ["Pair of Linear Equations in Two Variables"], chapter_number: 3,
      question_count: 20, difficulty: "medium", total_marks: 50, needs_confirmation: true,
    });
    expect(typeof (bp as Extract<AgentEvent, { type: "blueprint" }>).draft_id).toBe("string");
    expect(got.some((e) => e.type === "paper_preview")).toBe(false);
    expect(got.find((e) => e.type === "text_delta")).toMatchObject({ text: expect.stringContaining("20 sawaal, 50 marks, 115 min") });
  });

  it("the original phrases keep the original blueprint", async () => {
    for (const text of ["paper banao", "Class 10 trigonometry test banao, 40 marks", "10th maths ka paper banao"]) {
      const got = await ask(text);
      expect(got.find((e) => e.type === "blueprint")).toMatchObject({
        class_grade: 10, subject: "Mathematics", chapters: ["Introduction to Trigonometry"], chapter_number: 8, question_count: 8, total_marks: 20, duration_min: 45, difficulty: "medium",
      });
      expect(got.find((e) => e.type === "text_delta")).toMatchObject({ text: expect.stringContaining("8 sawaal, 20 marks, 45 min") });
    }
  });

  it("a paper request that also says 'sections' or 'detail' is a blueprint, not a comparison or a long answer", async () => {
    const got = await ask("class 10 maths ka paper banao, 3 sections, detail me");
    expect(got.some((e) => e.type === "blueprint")).toBe(true);
    expect(got.some((e) => e.type === "table" || e.type === "chart")).toBe(false);
  });

  it("other scenarios are unchanged", async () => {
    expect((await ask("Teachers ne kitne tests banaye")).some((e) => e.type === "blueprint")).toBe(false);
    expect((await ask("Sections ki attendance compare karo")).some((e) => e.type === "table")).toBe(true);
    expect((await ask("ECE-2 ki attendance")).some((e) => e.type === "stat_card")).toBe(true);
  });
});
