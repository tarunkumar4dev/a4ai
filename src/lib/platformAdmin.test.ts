import { describe, it, expect } from "vitest";
import { isPlatformAdmin } from "./platformAdmin";
import { getTeacherSidebarNavItems } from "./teacherNav";

const u = (app_metadata: Record<string, unknown> | null | undefined) =>
  ({ app_metadata } as Parameters<typeof isPlatformAdmin>[0]);

describe("isPlatformAdmin", () => {
  it("accepts the flag the backend writes with the service key", () => {
    expect(isPlatformAdmin(u({ platform_admin: true, provider: "email" }))).toBe(true);
  });

  it("accepts app_metadata.role = admin, the backend's other app_metadata path", () => {
    expect(isPlatformAdmin(u({ role: "admin" }))).toBe(true);
  });

  it("refuses an ordinary teacher", () => {
    expect(isPlatformAdmin(u({ provider: "email", providers: ["email"] }))).toBe(false);
    expect(isPlatformAdmin(u({ role: "teacher" }))).toBe(false);
  });

  it("refuses a signed-out visitor and a user with no metadata", () => {
    expect(isPlatformAdmin(null)).toBe(false);
    expect(isPlatformAdmin(undefined)).toBe(false);
    expect(isPlatformAdmin(u(undefined))).toBe(false);
    expect(isPlatformAdmin(u(null))).toBe(false);
  });

  // The whole point of reading app_metadata rather than user_metadata: the user can write user_metadata.
  it("refuses truthy look-alikes, so only the real boolean counts", () => {
    expect(isPlatformAdmin(u({ platform_admin: "true" }))).toBe(false);
    expect(isPlatformAdmin(u({ platform_admin: 1 }))).toBe(false);
    expect(isPlatformAdmin(u({ platform_admin: "yes" }))).toBe(false);
    expect(isPlatformAdmin(u({ platform_admin: false }))).toBe(false);
    expect(isPlatformAdmin(u({ role: "Admin" }))).toBe(false);
    expect(isPlatformAdmin(u({ role: "institute" }))).toBe(false);
  });
});

describe("teacher sidebar: the Cost item", () => {
  const base = { isProctor: false, proctorUiEnabled: false, hasAgentAccess: false };
  const ids = (opts: Parameters<typeof getTeacherSidebarNavItems>[0]) =>
    getTeacherSidebarNavItems(opts).map((i) => i.id);

  it("is absent for a teacher", () => {
    expect(ids(base)).not.toContain("costs");
    expect(ids({ ...base, isPlatformAdmin: false })).not.toContain("costs");
  });

  it("appears for a platform admin, labelled Cost", () => {
    const items = getTeacherSidebarNavItems({ ...base, isPlatformAdmin: true });
    const cost = items.find((i) => i.id === "costs");
    expect(cost).toBeDefined();
    expect(cost!.label).toBe("Cost");
  });

  it("is last, so it never pushes a teacher's own items down", () => {
    const items = getTeacherSidebarNavItems({
      ...base, hasAgentAccess: true, hasFees: true, isProctor: true, proctorUiEnabled: true, isPlatformAdmin: true,
    });
    expect(items[items.length - 1].id).toBe("costs");
  });

  it("changes nothing else about the sidebar", () => {
    const opts = { ...base, hasAgentAccess: true, hasFees: true };
    const without = ids(opts);
    const with_ = ids({ ...opts, isPlatformAdmin: true });
    expect(with_.filter((id) => id !== "costs")).toEqual(without);
  });
});
