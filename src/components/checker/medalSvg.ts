// src/components/checker/medalSvg.ts
// The medal drawing as SVG markup: one source for the medal on the leaderboard (Medal.tsx puts it inline) and for the
// medal on the shareable picture (leaderboardPoster.ts loads it as an image). Static gradients only — no filters.

import type { Place } from "./leaderboardRanks";

interface Metal {
  rim: [string, string, string];
  face: [string, string, string];
  ink: string;
  ribbon: [string, string];
}

const METAL: Record<Place, Metal> = {
  1: { rim: ["#fde9a2", "#e0a21d", "#a8680b"], face: ["#fff3c1", "#f3b52b", "#c98a12"], ink: "#7a4a05", ribbon: ["#ef5a5f", "#b4232a"] },
  2: { rim: ["#f4f7fb", "#aab4c2", "#6b7482"], face: ["#ffffff", "#d3dae3", "#9aa5b4"], ink: "#465366", ribbon: ["#6b8ff2", "#2b4fc0"] },
  3: { rim: ["#f5cfa8", "#cd7f4a", "#8a4a22"], face: ["#fbe3cc", "#d9915c", "#a85d2e"], ink: "#5e2f12", ribbon: ["#3fb68a", "#1b7556"] },
};

/** the number on the medal: named here because an SVG used as an image can't see the page's fonts */
const FONT = "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif";

export const medalViewBox = (compact: boolean) => (compact ? "8 28 48 48" : "0 0 64 80");
/** height ÷ width of the drawing */
export const medalAspect = (compact: boolean) => (compact ? 1 : 1.25);

/** What goes inside the <svg>. `uid` keeps the gradient ids of several medals on one page apart. */
export function medalMarkup(place: Place, uid: string, compact = false): string {
  const m = METAL[place];
  const id = (name: string) => `${name}${uid}`;
  const stops = (c: readonly [string, string, string], mid: string) =>
    `<stop offset="0" stop-color="${c[0]}"/><stop offset="${mid}" stop-color="${c[1]}"/><stop offset="1" stop-color="${c[2]}"/>`;

  const ribbons = compact ? "" : `
    <polygon points="52,0 38,0 26,38 40,38" fill="url(#${id("ribR")})"/>
    <polygon points="12,0 26,0 38,38 24,38" fill="url(#${id("ribL")})"/>
    <polygon points="26,0 38,0 32,18" fill="#000" fill-opacity="0.08"/>`;

  return `
    <defs>
      <linearGradient id="${id("rim")}" x1="0.15" y1="0" x2="0.85" y2="1">${stops(m.rim, "0.5")}</linearGradient>
      <linearGradient id="${id("face")}" x1="0.85" y1="0" x2="0.2" y2="1">${stops(m.face, "0.55")}</linearGradient>
      <linearGradient id="${id("ribL")}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${m.ribbon[0]}"/><stop offset="1" stop-color="${m.ribbon[1]}"/></linearGradient>
      <linearGradient id="${id("ribR")}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${m.ribbon[1]}"/><stop offset="1" stop-color="${m.ribbon[0]}" stop-opacity="0.85"/></linearGradient>
      <clipPath id="${id("clip")}"><circle cx="32" cy="52" r="22"/></clipPath>
    </defs>${ribbons}
    <circle cx="32" cy="52" r="22" fill="url(#${id("rim")})"/>
    <circle cx="32" cy="52" r="22" fill="none" stroke="#000" stroke-opacity="0.14" stroke-width="0.8"/>
    <circle cx="32" cy="52" r="17.5" fill="url(#${id("face")})" stroke="${m.rim[2]}" stroke-opacity="0.4" stroke-width="0.8"/>
    <circle cx="32" cy="52" r="14.6" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="1"/>
    <text x="32" y="60.2" text-anchor="middle" font-size="21" font-weight="800" font-family="${FONT}" fill="#fff" fill-opacity="0.6">${place}</text>
    <text x="32" y="59.2" text-anchor="middle" font-size="21" font-weight="800" font-family="${FONT}" fill="${m.ink}">${place}</text>
    <path d="M16.2 44.5 A19.6 19.6 0 0 1 27.5 33.1" fill="none" stroke="#fff" stroke-opacity="0.65" stroke-width="2.2" stroke-linecap="round"/>
    <g clip-path="url(#${id("clip")})"><g class="ck-medal-shine"><rect x="-14" y="26" width="9" height="52" fill="#fff" fill-opacity="0.6" transform="skewX(-18)"/></g></g>`;
}

/** A whole SVG file of one medal, `px` wide, for loading as an image. */
export function medalDocument(place: Place, px: number, compact = false): string {
  const h = Math.round(px * medalAspect(compact));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${medalViewBox(compact)}" width="${px}" height="${h}">${medalMarkup(place, "img", compact)}</svg>`;
}
