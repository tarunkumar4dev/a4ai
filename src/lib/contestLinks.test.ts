// The "Contest from PDF" tab was removed from the Test Generator (f9d8d87); no button may point at it again
// while the tab is not there.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const p = join(dir, name);
  return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(name) && !name.includes("ImportContestFromPdf") ? [p] : [];
});

it("no screen links to the removed contest-pdf tab", () => {
  const src = join(__dirname, "..");
  expect(files(src).filter(f => /tab=contest-pdf/.test(readFileSync(f, "utf8")))).toEqual([]);
});
