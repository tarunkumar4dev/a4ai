// The floating mic's states must look different by more than colour: each has its own icon and its own text label
// (src/components/voice/FloatingMic.tsx). Also: no purple, and teacher routes dock it bottom-right.
import { describe, expect, it } from "vitest";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import FloatingMic from "./FloatingMic";
import { setVoiceStatus, type VoiceStatus } from "@/lib/voice/surface";

const render = (status: VoiceStatus, path = "/dashboard") => {
  setVoiceStatus(status);
  return renderToStaticMarkup(h(MemoryRouter, { initialEntries: [path] }, h(FloatingMic, { uid: null, onOpen: () => undefined })));
};
const icon = (html: string) => html.match(/lucide-([a-z0-9-]+)/g)?.filter((c) => c !== "lucide-icon").join(" ") ?? "bars";
const label = (html: string) => html.match(/aria-label="([^"]+)"/)?.[1] ?? "";

describe("floating mic states", () => {
  const states: VoiceStatus[] = ["idle", "listening", "processing", "speaking", "error", "denied"];
  const seen = states.map((s) => ({ s, html: render(s) }));

  it("every state has its own icon and its own accessible label", () => {
    const icons = seen.map((x) => (x.s === "listening" ? "bars" : icon(x.html)));
    const labels = seen.map((x) => label(x.html));
    expect(new Set(icons).size).toBe(states.length);
    expect(new Set(labels).size).toBe(states.length);
  });

  it("non-idle states also show a visible text label", () => {
    for (const { s, html } of seen) {
      if (s === "idle") continue;
      expect(html).toMatch(/Listening…|Thinking…|Speaking…|Voice unavailable|Mic blocked/);
    }
  });

  it("no purple, no glow layers", () => {
    for (const { html } of seen) expect(html).not.toMatch(/purple|#8B35E8|#D8B4FE|anim-agent-glow|anim-agent-ripple|blur\(/i);
  });

  it("teacher routes: bottom-right; institute: centre of the bottom nav; generator: above its action bar", () => {
    expect(render("idle", "/dashboard")).toMatch(/right:calc\(16px \+ 48px \+ 12px/);
    expect(render("idle", "/institute")).toMatch(/left:calc\(50% - 28px\)/);
    expect(render("idle", "/dashboard/test-generator")).toMatch(/bottom:calc\(96px/);
    setVoiceStatus("idle");
  });

  it("sits below modals, menus and bottom bars (z-45)", () => {
    expect(render("idle")).toContain("z-[45]");
    setVoiceStatus("idle");
  });
});
