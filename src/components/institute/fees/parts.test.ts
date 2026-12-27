import { describe, expect, it } from "vitest";
import { FEES_SCOPED_CSS } from "./parts";
import { feesEnabledFor } from "@/config/features";

describe("Fees outside /institute", () => {
  it("carries the theme's buttons / fields scoped under .a4-fees, never a dark-mode or page rule", () => {
    expect(FEES_SCOPED_CSS).toContain(".a4-fees .btn-orange {");
    expect(FEES_SCOPED_CSS).toContain(".a4-fees .btn-orange:hover");
    expect(FEES_SCOPED_CSS).toContain(".a4-fees .field {");
    expect(FEES_SCOPED_CSS).toContain(".a4-fees .card-shadow");
    expect(FEES_SCOPED_CSS).not.toMatch(/dark-mode|dashboard-root|@import/);
    expect(FEES_SCOPED_CSS.split("\n").every(l => l.startsWith(".a4-fees "))).toBe(true);
  });
  it("feature flag: off unless the institute is listed (or *)", () => {
    expect(feesEnabledFor("inst-1", undefined)).toBe(false);
    expect(feesEnabledFor("inst-1", "")).toBe(false);
    expect(feesEnabledFor("inst-1", "inst-2, INST-1")).toBe(true);
    expect(feesEnabledFor("inst-3", "inst-2,inst-1")).toBe(false);
    expect(feesEnabledFor("inst-9", "*")).toBe(true);
    expect(feesEnabledFor(null, "*")).toBe(false);
  });
});
