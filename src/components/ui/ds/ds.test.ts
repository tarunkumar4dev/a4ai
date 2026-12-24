// Design system guards: tokens and Tailwind can't drift, DS components use tokens only, token text colours pass
// WCAG AA, and the components' accessibility wiring (aria-busy, label ↔ control, "—" for unknown numbers).
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge, Button, DataTable, EmptyState, Field, Input, StatTile } from "./index";
import { cn } from "@/lib/utils";

const tokensCss = readFileSync("src/styles/tokens.css", "utf8");
const tailwind = readFileSync("tailwind.config.ts", "utf8");

function rootToken(name: string): string {
  const root = tokensCss.slice(tokensCss.indexOf(":root"), tokensCss.indexOf("}", tokensCss.indexOf(":root")));
  const m = root.match(new RegExp(`--${name}:\\s*([^;]+);`));
  if (!m) throw new Error(`--${name} missing in :root`);
  return m[1].trim();
}

describe("tokens ↔ Tailwind", () => {
  it("every var() Tailwind reads is defined in tokens.css", () => {
    // shadcn's own variables (hsl(var(--border)), var(--radius), Radix sizes) live in index.css, not in the tokens
    const used = [...new Set([...tailwind.matchAll(/(?<!hsl\()var\((--[a-z0-9-]+)\)/g)].map((m) => m[1]))]
      .filter((v) => v !== "--radius" && !v.startsWith("--radix") && !v.startsWith("--tw"));
    const missing = used.filter((v) => !new RegExp(`${v}:`).test(tokensCss));
    expect(missing).toEqual([]);
    expect(used.length).toBeGreaterThan(30);
  });

  it("spacing tokens equal Tailwind's 4px scale (--space-N == p-N)", () => {
    for (let n = 1; n <= 12; n++) expect(rootToken(`space-${n}`)).toBe(`${n * 0.25}rem`);
  });

  it("dark values are scoped to a dashboard, never a bare .dark (the landing page has no dark theme)", () => {
    expect(tokensCss).not.toMatch(/(^|[\s,}])\.dark\s*\{/m);
    expect(tokensCss).toMatch(/\.dashboard-root\.dark\s*\{/);
  });
});

describe("DS components use tokens only", () => {
  const dir = "src/components/ui/ds";
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".tsx"))) {
    it(`${f}: no hex / rgb colours, no arbitrary px font sizes`, () => {
      const src = readFileSync(join(dir, f), "utf8").replace(/^\s*\/\/.*$/gm, "");
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(src).not.toMatch(/rgba?\(/);
      expect(src).not.toMatch(/text-\[\d+px\]/);
    });
  }
});

describe("token colours pass WCAG AA", () => {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255]
      .map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
      .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const pairs: [string, string][] = [
    ["color-text", "color-surface"], ["color-text", "color-bg"], ["color-text", "color-accent-subtle"],
    ["color-text-secondary", "color-surface"], ["color-text-secondary", "color-bg"],
    ["color-text-muted", "color-surface"], ["color-text-muted", "color-bg"],
    ["color-on-primary", "color-primary"],
    ["color-success", "color-success-subtle"], ["color-warning", "color-warning-subtle"],
    ["color-danger", "color-danger-subtle"], ["color-info", "color-info-subtle"],
    ["color-text-inverse", "color-danger"],
  ];
  for (const [fg, bg] of pairs) {
    it(`${fg} on ${bg} ≥ 4.5:1`, () => expect(ratio(rootToken(fg), rootToken(bg))).toBeGreaterThanOrEqual(4.5));
  }
  it("focus ring ≥ 3:1 against the canvas (non-text contrast)", () =>
    expect(ratio(rootToken("color-focus"), rootToken("color-bg"))).toBeGreaterThanOrEqual(3));
});

describe("component wiring", () => {
  it("Button: loading disables it and sets aria-busy; default type is button", () => {
    const html = renderToStaticMarkup(h(Button, { loading: true }, "Save"));
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("disabled");
    expect(html).toContain('type="button"');
  });

  it("Field: label points at the control; error sets aria-invalid + aria-describedby", () => {
    const html = renderToStaticMarkup(h(Field, { label: "Name", error: "Required", children: h(Input, { id: "n1" }) }));
    expect(html).toContain('for="n1"');
    expect(html).toContain('id="n1"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="n1-error"');
    expect(html).toContain('role="alert"');
  });

  it("StatTile: an unknown value shows a dash, not a number", () => {
    expect(renderToStaticMarkup(h(StatTile, { label: "Tests", value: null }))).toContain("—");
  });

  it("DataTable: empty rows show the empty state; rows render a caption for screen readers", () => {
    const cols = [{ key: "a", header: "A", cell: (r: { a: string }) => r.a }];
    const empty = renderToStaticMarkup(h(DataTable, { columns: cols, rows: [], getRowId: () => "x", caption: "Tests", empty: h(EmptyState, { title: "No tests yet" }) }));
    expect(empty).toContain("No tests yet");
    const full = renderToStaticMarkup(h(DataTable, { columns: cols, rows: [{ a: "one" }], getRowId: (r: { a: string }) => r.a, caption: "Tests" }));
    expect(full).toContain('<caption class="sr-only">Tests</caption>');
  });

  it("Badge: accent tone uses ink text (coral text on peach fails AA)", () => {
    expect(renderToStaticMarkup(h(Badge, { tone: "accent" }, "New"))).toContain("text-ink");
  });

  it("cn keeps a token font size next to a colour (tailwind-merge would read text-ds-* as a colour)", () => {
    expect(cn("text-ds-xs", "text-status-success")).toBe("text-ds-xs text-status-success");
    expect(cn("rounded-ds-md shadow-ds-lg", "text-ink")).toBe("rounded-ds-md shadow-ds-lg text-ink");
    expect(cn("text-ds-sm", "text-ds-lg")).toBe("text-ds-lg"); // two sizes still merge
    expect(renderToStaticMarkup(h(Badge, { tone: "success" }, "Saved"))).toContain("text-ds-xs");
  });
});
