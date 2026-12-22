import { describe, expect, it } from "vitest";
import { getAvatarInitials } from "@/components/UserAvatar";
import {
  hasProfileChanges,
  MAX_RAW_AVATAR_BYTES,
  normalizeProfileRow,
  validateAvatarFile,
  type EditableProfileFields,
} from "@/lib/profileApi";

const BASE: EditableProfileFields = {
  full_name: "Aarav Sharma",
  school_name: "MSIT Delhi",
  class_grade: "10",
  phone: "+91 98765 43210",
  bio: "Preparing for boards",
  language: "en-IN",
  timezone: "Asia/Kolkata",
};

describe("Profile & avatar validation", () => {
  it("accepts JPEG, PNG, and WebP and rejects SVG, GIF, PDF, empty, and oversized files", () => {
    expect(validateAvatarFile(new File([new Uint8Array([1, 2, 3])], "me.jpg", { type: "image/jpeg" }))).toBeNull();
    expect(validateAvatarFile(new File([new Uint8Array([1, 2, 3])], "me.png", { type: "image/png" }))).toBeNull();
    expect(validateAvatarFile(new File([new Uint8Array([1, 2, 3])], "me.webp", { type: "image/webp" }))).toBeNull();

    expect(validateAvatarFile(new File(["<svg/>"], "evil.svg", { type: "image/svg+xml" }))).toMatch(/SVG/i);
    expect(validateAvatarFile(new File(["<svg/>"], "evil.svgz", { type: "image/png" }))).toMatch(/SVG/i);
    expect(validateAvatarFile(new File(["GIF89a"], "anim.gif", { type: "image/gif" }))).toMatch(/JPEG, PNG, and WebP/i);
    expect(validateAvatarFile(new File(["%PDF"], "doc.pdf", { type: "application/pdf" }))).toMatch(/JPEG, PNG, and WebP/i);
    expect(validateAvatarFile(new File([], "empty.jpg", { type: "image/jpeg" }))).toMatch(/empty/i);
    expect(
      validateAvatarFile(new File([new Uint8Array(MAX_RAW_AVATAR_BYTES + 1)], "huge.jpg", { type: "image/jpeg" })),
    ).toMatch(/8 MB/i);
  });

  it("tracks dirty changes accurately while trimming whitespace", () => {
    expect(hasProfileChanges(BASE, { ...BASE })).toBe(false);
    expect(hasProfileChanges({ ...BASE, full_name: "  Aarav Sharma  " }, BASE)).toBe(false);
    expect(hasProfileChanges({ ...BASE, phone: "+91 99999 00000" }, BASE)).toBe(true);
    expect(hasProfileChanges({ ...BASE, bio: "Updated bio" }, BASE)).toBe(true);
  });

  it("computes initials fallback cleanly for all user formats", () => {
    expect(getAvatarInitials("Aarav Sharma", "a@example.com")).toBe("AS");
    expect(getAvatarInitials("Priya", "p@example.com")).toBe("P");
    expect(getAvatarInitials("", "rahul@example.com")).toBe("R");
    expect(getAvatarInitials("", "")).toBe("?");
  });

  it("normalizes partial server rows with safe defaults", () => {
    const row = normalizeProfileRow("u1", { full_name: "Test" });
    expect(row.id).toBe("u1");
    expect(row.full_name).toBe("Test");
    expect(row.language).toBe("en-IN");
    expect(row.timezone).toBe("Asia/Kolkata");
    expect(row.avatar_url).toBeNull();
  });
});
