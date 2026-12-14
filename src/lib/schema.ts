// src/lib/schema.ts

import { z } from "zod";

export const questionTypeEnum = z.enum(["MCQ", "Short", "Long", "Essay"]);
export const difficultyEnum = z.enum(["Easy", "Medium", "Hard", "Mixed"]);
export const bloomEnum = z.enum(["Remember", "Understand", "Apply", "Analyze", "Evaluate", "Create"]);

// Helper: today's date in YYYY-MM-DD format
const todayISO = () => {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

// 1. Simple Mode Row (matches TestRowEditor — kept as pure ZodObject so testGenDraft.ts can .extend() it)
export const simpleRowSchema = z.object({
  id: z.string(),
  topic: z.string().min(1, "Topic is required"),
  subtopic: z.string().optional(),
  quantity: z.number().min(1).max(50).default(5),
  marks: z.number().min(1).max(10).default(1),
  difficulty: difficultyEnum.default("Medium"),
  format: z.string().default("MCQ"),
});

// 2. Main Form Schema
const baseFormSchema = z.object({
  // Metadata
  examTitle: z.string().min(3, "Exam title is required"),
  board: z.string().min(1, "Board is required"),
  classGrade: z.string().min(1, "Class is required"),
  subject: z.string().min(1, "Subject is required"),
  logo: z.any().optional(),

  // Paper Date — ADDED (editable by teacher, defaults to today)
  paperDate: z.string().default(todayISO()),

  // Global Settings
  mode: z.string().default("Simple"),
  enableWatermark: z.boolean().default(true),
  shuffleQuestions: z.boolean().default(false),

  // CBSE Pattern & Maths syllabus profile/scope
  cbsePattern: z.boolean().default(false),
  course: z.enum(["041", "241"]).default("041"),
  includeFormative: z.boolean().default(false),

  // Data Arrays
  simpleData: z.array(simpleRowSchema),

  // NCERT FIELDS
  useNCERT: z.boolean().default(true),
  ncertClass: z.string().optional(),
  ncertSubject: z.string().optional(),
  ncertChapters: z.array(z.string()).default([]),
  qCount: z.number().min(1).max(100).default(10),

  // User ID (from Supabase auth)
  userId: z.string().optional(),
});

export const formSchema = baseFormSchema.superRefine((data, ctx) => {
  data.simpleData.forEach((row, idx) => {
    if (!row.topic.trim() && (row.subtopic || "").trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["simpleData", idx, "topic"],
        message: `Select a parent chapter for subtopic "${row.subtopic}".`,
      });
    }
  });
});

export type FormSchema = z.infer<typeof formSchema>;