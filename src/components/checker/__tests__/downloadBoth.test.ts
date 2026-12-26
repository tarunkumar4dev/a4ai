import { describe, expect, it } from "vitest";
import { showBothActions, SEND_BOTH_TOOLTIP } from "../downloadBoth";

// The two extra ⋯ items ("Download both", "Send both to parents") are Advanced-only and build-flag gated.
// showBothActions(reportLevel, done, enabled) is the single rule; `enabled` is passed so the test does not
// depend on the VITE_DOWNLOAD_BOTH build value.
describe("showBothActions — Download both / Send both visibility", () => {
  it("hidden for a SIMPLE-mode check (even when the copy is checked)", () => {
    expect(showBothActions("simple", true, true)).toBe(false);
  });

  it("shown for an ADVANCED-mode check once the copy is checked", () => {
    expect(showBothActions("advanced", true, true)).toBe(true);
  });

  it("hidden in Advanced mode until the copy is checked (nothing to download yet)", () => {
    expect(showBothActions("advanced", false, true)).toBe(false);
  });

  it("hidden when the build flag is off, whatever the mode", () => {
    expect(showBothActions("advanced", true, false)).toBe(false);
    expect(showBothActions("simple", true, false)).toBe(false);
  });

  it("an upgraded check (simple → advanced) behaves like advanced — the flag is report_level", () => {
    // Simulate the flip handleUpgrade() makes: report_level goes "simple" → "advanced".
    expect(showBothActions("simple", true, true)).toBe(false);
    expect(showBothActions("advanced", true, true)).toBe(true);
  });

  it("treats missing / null report_level as not advanced", () => {
    expect(showBothActions(null, true, true)).toBe(false);
    expect(showBothActions(undefined, true, true)).toBe(false);
  });

  it("the disabled Send-both item carries a Coming soon tooltip", () => {
    expect(SEND_BOTH_TOOLTIP).toBe("Coming soon");
  });
});
