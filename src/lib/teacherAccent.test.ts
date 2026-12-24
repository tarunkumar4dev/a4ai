import { describe, expect, it } from "vitest";
import { ACCENTS, DEFAULT_ACCENT, accentStorageKey, readAccent, saveAccent } from "./teacherAccent";
import { readFileSync } from "node:fs";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const blocked = {
  getItem: () => { throw new Error("SecurityError"); },
  setItem: () => { throw new Error("QuotaExceededError"); },
  removeItem: () => { throw new Error("SecurityError"); },
};

describe("teacher colour picker storage", () => {
  it("coral by default; nothing saved for the default", () => {
    const s = mem();
    expect(readAccent("u1", s)).toBe(DEFAULT_ACCENT);
    expect(saveAccent("u1", "coral", s)).toBe(true);
    expect(s.m.size).toBe(0);
  });
  it("each user keeps their own colour", () => {
    const s = mem();
    saveAccent("teacher-a", "teal", s);
    saveAccent("teacher-b", "darkPurple", s);
    expect(readAccent("teacher-a", s)).toBe("teal");
    expect(readAccent("teacher-b", s)).toBe("darkPurple");
    expect(readAccent("teacher-c", s)).toBe("coral");
    expect(accentStorageKey("teacher-a")).not.toBe(accentStorageKey("teacher-b"));
  });
  it("unknown or damaged values fall back to coral", () => {
    const s = mem();
    for (const bad of ["purple", "", "{}", "TEAL", "<script>"]) {
      s.setItem(accentStorageKey("u1"), bad);
      expect(readAccent("u1", s)).toBe("coral");
    }
  });
  it("blocked storage: reads coral, save says it wasn't kept, nothing throws", () => {
    expect(readAccent("u1", blocked)).toBe("coral");
    expect(saveAccent("u1", "teal", blocked)).toBe(false);
  });
  it("no user → coral, nothing saved", () => {
    const s = mem();
    expect(readAccent(null, s)).toBe("coral");
    expect(saveAccent(undefined, "teal", s)).toBe(false);
  });
  it("the before-first-paint script in index.html knows exactly the same colours", () => {
    const html = readFileSync("index.html", "utf8");
    const list = html.match(/\[('orange'[^\]]*)\]\.indexOf\(ac\)/)![1].split(",").map((x) => x.trim().replace(/'/g, ""));
    expect(list.sort()).toEqual(ACCENTS.map((a) => a.key).filter((k) => k !== "coral").sort());
    expect(html).toContain("'a4ai_teacher_accent:' + uid");
    expect(accentStorageKey("x")).toBe("a4ai_teacher_accent:x");
  });
  it("every picker colour has a palette in tokens.css", () => {
    const css = readFileSync("src/styles/tokens.css", "utf8");
    for (const a of ACCENTS) if (a.key !== "coral") expect(css).toContain(`[data-accent="${a.key}"]`);
  });
});
