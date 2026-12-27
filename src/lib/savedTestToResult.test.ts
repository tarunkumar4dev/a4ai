import { describe, expect, it } from "vitest";
import { savedTestToResult } from "./savedTestToResult";

const TEST_ID = "c1000000-0000-0000-0000-000000000001";

// What GET /api/v1/test-generator/test/{id} returns: the tests row plus its questions rows (snake_case).
const payload = {
  id: TEST_ID,
  teacher_id: "t1",
  exam_title: "Chemical Reactions - Unit Test",
  board: "CBSE",
  class_grade: "10",
  subject: "Science",
  status: "draft",
  total_questions: 3,
  total_marks: 7,
  paper_date: "2026-12-20",
  cbse_pattern: true,
  request_payload: { document_type: "test" },
  questions: [
    {
      id: "q2", test_id: TEST_ID, position: 2, text: "Define corrosion.", options: [], correct_answer: "Slow eating of metal.",
      explanation: "", marks: 2, difficulty: "easy", chapter: "Chemical Reactions", topic: null, format: "short_answer",
      bloom_level: null, section: "B", is_manual: false, validation_status: "verified",
      marking_scheme: [{ step: "definition", marks: 2 }], model_answer: "Corrosion is ...", is_or: false,
    },
    {
      id: "q1", test_id: TEST_ID, position: 1, text: "Rust is", options: ["Fe2O3", "FeO", "Fe", "FeS"], correct_answer: "A",
      explanation: "Hydrated iron oxide.", marks: 1, difficulty: "medium", chapter: "Chemical Reactions", topic: "Rusting",
      format: "mcq", bloom_level: "remember", section: "A", is_manual: false, validation_status: "needs_review",
    },
    {
      id: "q3", test_id: TEST_ID, position: 3, text: "Case study ...", options: null, correct_answer: "See table",
      explanation: "x", marks: 4, difficulty: "hard", chapter: "Chemical Reactions", format: "case_study", section: "C",
      is_manual: true, image_url: "https://x/y.png", answer_table: { headers: ["a"], rows: [["1"]] }, is_or: true,
      sub_parts: [{ label: "(i)", text: "part", marks: 2 }],
    },
  ],
};

describe("savedTestToResult", () => {
  const r = savedTestToResult(payload);

  it("keeps the test id, title and counts", () => {
    expect(r.ok).toBe(true);
    expect(r.testId).toBe(TEST_ID);
    expect(r.examTitle).toBe("Chemical Reactions - Unit Test");
    expect(r.questions).toHaveLength(3);
    expect(r.totalQuestions).toBe(3);
    expect(r.totalMarks).toBe(7);
  });

  it("orders the questions by position", () => {
    expect(r.questions.map((q) => q.id)).toEqual(["q1", "q2", "q3"]);
  });

  it("maps options, answers, marks and section", () => {
    const q1 = r.questions[0];
    expect(q1.options).toEqual(["Fe2O3", "FeO", "Fe", "FeS"]);
    expect(q1.correctAnswer).toBe("A");
    expect(q1.marks).toBe(1);
    expect(q1.section).toBe("A");
    expect(q1.bloomLevel).toBe("remember");
    expect(q1.validationStatus).toBe("needs_review");
    expect(r.questions[1].section).toBe("B");
    expect(r.questions[1].correctAnswer).toBe("Slow eating of metal.");
    expect(r.questions[1].markingScheme).toEqual([{ step: "definition", marks: 2 }]);
    expect(r.questions[1].modelAnswer).toBe("Corrosion is ...");
  });

  it("maps a manual question with its image, table, OR flag and sub-parts; null options become []", () => {
    const q3 = r.questions[2];
    expect(q3.options).toEqual([]);
    expect(q3.isManual).toBe(true);
    expect(q3.imageUrl).toBe("https://x/y.png");
    expect(q3.answerTable).toEqual({ headers: ["a"], rows: [["1"]] });
    expect(q3._is_or).toBe(true);
    expect(q3.subParts?.[0].label).toBe("(i)");
  });

  it("carries the question-bank link through edit and re-save, only when it is a safe positive integer", () => {
    const withLink = (v: unknown) =>
      savedTestToResult({ ...payload, questions: [{ ...payload.questions[1], bank_question_id: v }] } as any).questions[0] as any;
    expect(withLink(48213).bankQuestionId).toBe(48213);
    for (const v of [null, 0, -1, 1.5, "7", 1e30, undefined]) expect(withLink(v).bankQuestionId).toBeUndefined();
  });

  it("fills the paper meta the view reads", () => {
    expect(r.meta.board).toBe("CBSE");
    expect(r.meta.classGrade).toBe("Class 10");
    expect(r.meta.subject).toBe("Science");
    expect(r.meta.paperDate).toBe("2026-12-20");
    expect(r.meta.cbsePattern).toBe(true);
    expect(r.meta.documentType).toBe("test");
  });

  it("survives a test with no questions and an assignment", () => {
    const empty = savedTestToResult({ id: TEST_ID, exam_title: "T", request_payload: { document_type: "assignment" } });
    expect(empty.questions).toEqual([]);
    expect(empty.totalMarks).toBe(0);
    expect(empty.meta.documentType).toBe("assignment");
  });
});
