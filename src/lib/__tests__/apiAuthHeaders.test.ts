import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
vi.mock("@/lib/supabaseClient", () => ({
  supabase: { auth: { getSession: (...a: unknown[]) => getSession(...a) } },
}));

import { api, authJsonHeaders } from "../api";

describe("authJsonHeaders (export endpoints need the Bearer token)", () => {
  beforeEach(() => {
    getSession.mockReset();
    vi.restoreAllMocks();
  });

  it("adds the access token from the app session", async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: "tok123" } } });
    expect(await authJsonHeaders()).toEqual({
      "Content-Type": "application/json",
      Authorization: "Bearer tok123",
    });
  });

  it("sends no Authorization header when signed out", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    expect(await authJsonHeaders()).toEqual({ "Content-Type": "application/json" });
  });

  it("attaches Bearer token on exportTest and exportAnswerKey", async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: "tokExport" } } });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(new Response(new Blob(["pdf"]), { status: 200 }))
    );
    const payload = {
      examTitle: "Unit Test",
      board: "CBSE",
      classGrade: "10",
      subject: "Science",
      questions: [],
      includeAnswers: false,
      includeExplanations: false,
      format: "pdf" as const,
    };

    await api.exportTest(payload);
    await api.exportAnswerKey(payload);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tokExport");
    }
  });
});
