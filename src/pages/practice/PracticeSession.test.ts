import React, { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpcMock = vi.fn();

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpcMock(...args),
    from: () => ({}),
  },
}));

vi.mock("@/context/CoinContext", () => ({
  useCoins: () => ({ applyBalanceUpdate: vi.fn() }),
}));

vi.mock("@/components/student/Parts", () => ({
  useStudentShell: () => ({ uid: "student-1" }),
  StudentLayout: ({ children }: { children: React.ReactNode }) => React.createElement("div", null, children),
  SideCard: ({ title, children }: { title: string; children: React.ReactNode }) =>
    React.createElement("section", null, React.createElement("h2", null, title), children),
  DifficultyBadge: () => null,
  EmptyState: ({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) =>
    React.createElement(
      "div",
      { "data-testid": "empty-state" },
      React.createElement("h2", null, title),
      body ? React.createElement("p", null, body) : null,
      action ?? null,
    ),
  ErrorState: ({ message }: { message: string }) => React.createElement("div", null, message),
}));

vi.mock("@/components/MathText", () => ({
  default: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

vi.mock("@/components/student/AchievementBadge", () => ({
  BadgeUnlockBanner: () => null,
}));

vi.mock("@/components/student/GoldCoin", () => ({
  GoldCoin: () => null,
}));

vi.mock("@/components/student/subjectStyle", () => ({
  SubjectTile: () => null,
}));

import { resetPracticeApiCaches } from "@/lib/practiceApi";
import { getProgress } from "@/lib/practiceProgress";
import PracticeSession from "./PracticeSession";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let navTo: ((to: string) => void) | null = null;
let latestSearch = "";

function LocationTracker() {
  const loc = useLocation();
  const navigate = useNavigate();
  latestSearch = loc.search;
  navTo = navigate;
  return null;
}

async function waitFor(check: () => void, timeoutMs = 2000) {
  const start = Date.now();
  let lastErr: unknown;
  while (Date.now() - start < timeoutMs) {
    try {
      check();
      return;
    } catch (e) {
      lastErr = e;
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
    }
  }
  throw lastErr;
}

describe("PracticeSession Strict Mode, session switching & zero-question isolation", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    resetPracticeApiCaches();
    rpcMock.mockReset();
    navTo = null;
    latestSearch = "";
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  function renderAt(initialEntry: string) {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 } },
    });
    return act(async () => {
      root.render(
        React.createElement(
          StrictMode,
          null,
          React.createElement(
            QueryClientProvider,
            { client: qc },
            React.createElement(
              MemoryRouter,
              { initialEntries: [initialEntry] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: "/practice/session",
                  element: React.createElement(
                    React.Fragment,
                    null,
                    React.createElement(LocationTracker),
                    React.createElement(PracticeSession),
                  ),
                }),
              ),
            ),
          ),
        ),
      );
    });
  }

  it("initializes a fresh session strictly once under StrictMode and when URL sync adds ?session=", async () => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === "start_or_resume_practice_session") {
        return {
          data: {
            id: "sess-en-1",
            class_grade: args.p_class,
            subject: args.p_subject,
            chapter: args.p_chapter,
            language: "en",
            status: "in_progress",
            total_questions: 1,
            attempted_count: 0,
            correct_count: 0,
            incorrect_count: 0,
            skipped_count: 0,
            coins_earned: 0,
            current_page: 0,
            current_index: 0,
            started_at: "2026-12-01T00:00:00Z",
            last_activity_at: "2026-12-01T00:00:00Z",
          },
          error: null,
        };
      }
      if (fn === "get_practice_questions") {
        return {
          data: {
            total: 1,
            hasMore: false,
            questions: [
              {
                id: 91907,
                question_number: "P1",
                question_text: "EN question only",
                question_type: "mcq",
                difficulty: "easy",
                options: ["A", "B"],
                answer_mode: "mcq",
                is_verifiable: true,
                language: "en",
              },
            ],
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    await renderAt("/practice/session?class=12&subject=Accountancy&chapter=Partnership%20Basic%20Concepts");
    await waitFor(() => {
      expect(host.textContent).toContain("EN question only");
    });

    const startCalls = rpcMock.mock.calls.filter(([fn]) => fn === "start_or_resume_practice_session");
    expect(startCalls).toHaveLength(1);
    expect(latestSearch).toContain("session=sess-en-1");
    expect(getProgress("student-1").last).toMatchObject({ ch: "Partnership Basic Concepts", lang: "en" });
  });

  it("re-initializes cleanly when navigating between different session IDs", async () => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === "start_or_resume_practice_session") {
        const sid = args.p_session_id as string;
        return {
          data: {
            id: sid,
            class_grade: "12",
            subject: "Accountancy",
            chapter: "Partnership Basic Concepts",
            language: sid === "sess-hi-2" ? "hi" : "en",
            status: "in_progress",
            total_questions: 1,
            attempted_count: 0,
            correct_count: 0,
            incorrect_count: 0,
            skipped_count: 0,
            coins_earned: 0,
            current_page: 0,
            current_index: 0,
            started_at: "2026-12-01T00:00:00Z",
            last_activity_at: "2026-12-01T00:00:00Z",
          },
          error: null,
        };
      }
      if (fn === "get_practice_questions") {
        const lang = args.p_language;
        return {
          data: {
            total: 1,
            hasMore: false,
            questions: [
              {
                id: lang === "hi" ? 91908 : 91907,
                question_number: "P1",
                question_text: lang === "hi" ? "हिन्दी प्रश्न" : "English question",
                question_type: "mcq",
                difficulty: "easy",
                options: ["A", "B"],
                answer_mode: "mcq",
                is_verifiable: true,
                language: lang,
              },
            ],
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    await renderAt("/practice/session?class=12&subject=Accountancy&chapter=Partnership%20Basic%20Concepts&session=sess-en-1");
    await waitFor(() => {
      expect(host.textContent).toContain("English question");
    });

    await act(async () => {
      navTo?.("/practice/session?class=12&subject=Accountancy&chapter=Partnership%20Basic%20Concepts&session=sess-hi-2");
    });
    await waitFor(() => {
      expect(host.textContent).toContain("हिन्दी प्रश्न");
    });

    const startCalls = rpcMock.mock.calls.filter(([fn]) => fn === "start_or_resume_practice_session");
    expect(startCalls.map(([, args]) => (args as { p_session_id: string }).p_session_id)).toEqual(["sess-en-1", "sess-hi-2"]);
    expect(latestSearch).toContain("session=sess-hi-2");
    expect(latestSearch).toContain("lang=hi");
  });

  it("shows empty Hindi state with Switch to English and creates no local progress entry on 0-question chapters", async () => {
    rpcMock.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === "start_or_resume_practice_session") {
        if (args.p_language === "hi") {
          return { data: { empty: true, id: null, language: "hi", total_questions: 0 }, error: null };
        }
        return {
          data: {
            id: "sess-tri-en",
            class_grade: "10",
            subject: "Mathematics",
            chapter: "Triangles",
            language: "en",
            status: "in_progress",
            total_questions: 1,
            attempted_count: 0,
            correct_count: 0,
            incorrect_count: 0,
            skipped_count: 0,
            coins_earned: 0,
            current_page: 0,
            current_index: 0,
            started_at: "2026-12-01T00:00:00Z",
            last_activity_at: "2026-12-01T00:00:00Z",
          },
          error: null,
        };
      }
      if (fn === "get_practice_questions") {
        if (args.p_language === "hi") {
          return { data: { language: "hi", total: 0, hasMore: false, questions: [] }, error: null };
        }
        return {
          data: {
            language: "en",
            total: 1,
            hasMore: false,
            questions: [
              { id: 501, question_number: "1", question_text: "All circles are similar", question_type: "mcq", difficulty: "easy", options: ["Similar", "Congruent"], language: null },
            ],
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    await renderAt("/practice/session?class=10&subject=Mathematics&chapter=Triangles&lang=hi");
    await waitFor(() => {
      expect(host.textContent).toContain("No Hindi questions in this chapter");
    });

    expect(latestSearch).toContain("lang=hi");
    expect(latestSearch).not.toContain("session=");
    expect(getProgress("student-1").last).toBeNull();

    const switchBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes("Switch to English"));
    expect(switchBtn).toBeDefined();
    await act(async () => {
      switchBtn!.click();
    });
    await waitFor(() => {
      expect(host.textContent).toContain("All circles are similar");
    });

    expect(latestSearch).toContain("session=sess-tri-en");
    expect(latestSearch).not.toContain("lang=hi");
  });
});
