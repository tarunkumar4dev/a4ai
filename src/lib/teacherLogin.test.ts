// The teacher-list check before an OTP / link: one request per number, never a wrong "yes".
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
import { checkTeacherLogin, rememberLoginAs, takeLoginAs, teacherRefusal } from "./teacherLogin";

beforeEach(() => { rpc.mockReset(); vi.useRealTimers(); });

describe("checkTeacherLogin", () => {
  it("typing ahead + the button = one request; asked again after 30 s", async () => {
    vi.useFakeTimers();
    rpc.mockResolvedValue({ data: "not_listed", error: null });
    const [a, b] = await Promise.all([checkTeacherLogin({ phone: "9800000001" }), checkTeacherLogin({ phone: "9800000001" })]);
    expect([a, b]).toEqual(["not_listed", "not_listed"]);
    expect(rpc).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31_000);
    rpc.mockResolvedValue({ data: "ok", error: null });
    expect(await checkTeacherLogin({ phone: "9800000001" })).toBe("ok");
  });
  it("no answer (offline, migration missing) is 'unknown', never 'ok', and isn't remembered", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } });
    expect(await checkTeacherLogin({ email: "A@b.in" })).toBe("unknown");
    rpc.mockRejectedValueOnce(new Error("offline"));
    expect(await checkTeacherLogin({ email: "a@b.in" })).toBe("unknown");
    rpc.mockResolvedValueOnce({ data: "ok", error: null });
    expect(await checkTeacherLogin({ email: " a@b.in " })).toBe("ok");
    expect(rpc).toHaveBeenLastCalledWith("a4_teacher_login_check", { p_email: "a@b.in" });
  });
});

describe("login choice", () => {
  it("is read once", () => {
    rememberLoginAs("teacher");
    expect(takeLoginAs()).toBe("teacher");
    expect(takeLoginAs()).toBeNull();
  });
  it("ignores anything else in storage", () => {
    sessionStorage.setItem("a4ai_login_as", "admin");
    expect(takeLoginAs()).toBeNull();
  });
});

it("every refusal says what to do next", () => {
  expect(teacherRefusal("none", "x@y.in")).toContain("x@y.in is not on the a4ai teacher list");
  for (const r of ["verify", "use_email", "use_phone", "other_login"]) expect(teacherRefusal(r)).toMatch(/sign in|use/i);
});
