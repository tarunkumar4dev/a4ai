// Making a heavy report fit: who gets shrunk, how far, and that it always fits.
//
// The page sizes in the last tests are the ones measured on the real builder: 90 pages / 17.4 MB for a
// detailed 14-page copy and 127 pages / 24.8 MB for a 20-page one, both over the 15 MB the bucket takes.

import { describe, expect, it, vi } from "vitest";
import { UPLOAD_LIMIT_BYTES, TARGET_BYTES } from "@/lib/pdfCompress";
import { EVIDENCE_FLOOR, STEPS, TEXT_FLOOR, fitPages, jpegBytes, type Step } from "./reportSize";
import type { ReportPage } from "./advancedReportExport";

const HEAD = "data:image/jpeg;base64,";
const jpeg = (kb: number, tag = "A") => HEAD + tag.repeat(Math.round((kb * 1024 * 4) / 3));
const page = (kb: number, evidence = false): ReportPage => ({ jpeg: jpeg(kb), evidence });

// how much smaller each step makes a page, close to what real JPEGs of these pages do
const SHRINK = [0.8, 0.64, 0.5, 0.38, 0.28, 0.17];
const encoder = () => {
  const used: { from: string; step: Step }[] = [];
  const fn = vi.fn(async (from: string, step: Step) => {
    used.push({ from, step });
    const i = STEPS.indexOf(step);
    return HEAD + "B".repeat(Math.round((from.length - HEAD.length) * SHRINK[i])) + `|${i}`;
  });
  return { fn, used };
};
const total = (out: string[]) => out.reduce((a, j) => a + jpegBytes(j) + 4096, 0);
const stepOf = (j: string) => (j.includes("|") ? Number(j.split("|")[1]) : -1);

describe("a report that fits", () => {
  it("is left exactly as it was, with nothing re-encoded", async () => {
    const pages = [page(200), page(150, true), page(300, true)];
    const e = encoder();
    expect(await fitPages(pages, e.fn)).toEqual(pages.map(p => p.jpeg));
    expect(e.fn).not.toHaveBeenCalled();
  });
});

describe("a report that does not fit", () => {
  const mixed = () => [...Array.from({ length: 60 }, () => page(250)), ...Array.from({ length: 30 }, () => page(40)),
                       ...Array.from({ length: 10 }, () => page(300, true))];

  it("comes in under the target", async () => {
    expect(total(await fitPages(mixed(), encoder().fn))).toBeLessThanOrEqual(TARGET_BYTES);
  });

  it("leaves the light pages alone: only the heavy ones pay", async () => {
    const pages = mixed();
    const out = await fitPages(pages, encoder().fn);
    pages.forEach((p, i) => { if (jpegBytes(p.jpeg) < 50 * 1024) expect(out[i]).toBe(p.jpeg); });
    expect(out.filter((j, i) => j !== pages[i].jpeg).length).toBeGreaterThan(0);
  });

  it("keeps pages with the student's writing at a readable size", async () => {
    const pages = mixed();
    const out = await fitPages(pages, encoder().fn);
    pages.forEach((p, i) => { if (p.evidence) expect(stepOf(out[i])).toBeLessThanOrEqual(EVIDENCE_FLOOR); });
    expect(STEPS[EVIDENCE_FLOOR].scale).toBeGreaterThanOrEqual(0.85);
    expect(EVIDENCE_FLOOR).toBeLessThan(TEXT_FLOOR);
  });

  it("lowers quality at full resolution before it touches resolution", () => {
    expect([STEPS[0].scale, STEPS[1].scale]).toEqual([1, 1]);
    for (let i = 1; i < STEPS.length; i++) {
      expect(STEPS[i].scale).toBeLessThanOrEqual(STEPS[i - 1].scale);
      expect(STEPS[i].quality).toBeLessThanOrEqual(STEPS[i - 1].quality);
    }
  });

  it("always re-encodes from the first encoding, so a page loses one generation at most", async () => {
    const pages = mixed();
    const originals = new Set(pages.map(p => p.jpeg));
    const e = encoder();
    await fitPages(pages, e.fn);
    expect(e.used.every(u => originals.has(u.from))).toBe(true);
  });

  it("goes past the floors rather than fail, when a report is very long", async () => {
    const pages = Array.from({ length: 260 }, (_, i) => page(230, i % 3 === 0));
    const out = await fitPages(pages, encoder().fn);
    expect(total(out)).toBeLessThanOrEqual(TARGET_BYTES);
  });
});

describe("the two copies that could not be downloaded", () => {
  const measured = (nPages: number, mb: number, evidencePages: number) => {
    const avg = (mb * 1024) / nPages;
    return Array.from({ length: nPages }, (_, i) => page(i % 2 ? avg * 1.3 : avg * 0.7, i < evidencePages));
  };

  for (const [name, n, mb, ev] of [["14 answer pages", 90, 17.4, 40], ["20 answer pages", 127, 24.8, 60],
                                   ["30 answer pages (the upload limit)", 190, 37, 90]] as const) {
    it(`fits for ${name}`, async () => {
      const out = await fitPages(measured(n, mb, ev), encoder().fn);
      expect(total(out)).toBeLessThanOrEqual(TARGET_BYTES);
      expect(total(out)).toBeLessThan(UPLOAD_LIMIT_BYTES);
    });
  }
});
