import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resendNote } from "./parentResend";

const src = (f: string) => readFileSync(resolve(__dirname, f), "utf8");

describe("send again after a change (migration 70)", () => {
  it("says what changed once the parent's link was taken back", () => {
    expect(resendNote({ parent_link_revoked_at: "2026-12-24T10:00:00Z", parent_link_revoked_reason: "marks" })).toBe("Marks changed, send again");
    expect(resendNote({ parent_link_revoked_at: "2026-12-24T10:00:00Z", parent_link_revoked_reason: "student" })).toBe("Name changed, send again");
    // an unknown or missing reason reads as marks: never a false "only the name"
    expect(resendNote({ parent_link_revoked_at: "2026-12-24T10:00:00Z", parent_link_revoked_reason: null })).toBe("Marks changed, send again");
  });

  it("nothing to send again: never shared, sent again since, or a row from before 70", () => {
    expect(resendNote({ parent_link_revoked_at: null, parent_link_revoked_reason: null })).toBeNull();
    expect(resendNote({ parent_link_revoked_at: null, parent_link_revoked_reason: "marks" })).toBeNull();
    expect(resendNote({})).toBeNull();
  });

  it("the grace and name saves read the new columns with select(*), never by name (they must keep working before 70)", () => {
    const api = src("copyCheckerApi.ts");
    const grace = api.slice(api.indexOf("export async function setGraceMarks"), api.indexOf("/** Approve a copy"));
    expect(grace).toContain('.select("*")');
    const view = src("CheckSessionView.tsx");
    const nameSave = view.slice(view.indexOf("const fields = { student_name: v.name"), view.indexOf("async function recheckStudent"));
    expect(nameSave).toContain('.select("*")');
    for (const code of [api, view, src("ParentCopiesDialog.tsx"), src("parentCopy.ts")]) {
      expect(code).not.toMatch(/select\([^)]*parent_link_revoked/);
    }
  });

  it("the leaderboard gets the note without the PDF builder", () => {
    const board = src("CheckLeaderboard.tsx");
    expect(board).toContain('from "./parentResend"');
    expect(board).not.toContain('from "./parentCopy"');
    expect(src("parentResend.ts")).not.toMatch(/import (?!type)/);
  });
});
