// src/components/checker/leaderboardPoster.ts — draws a leaderboard as one PNG on a canvas (no library), so a teacher
// can send it on WhatsApp or anywhere else. Same approach as lib/dailyReportPoster.ts; the medals are the same drawing
// as on screen (medalSvg.ts). Loaded only when the teacher taps Share.

import { medalDocument } from "./medalSvg";
import type { Place } from "./leaderboardRanks";

export interface PosterRow {
  rank: number;
  name: string;
  /** "27", or "27+2*" with grace marks */
  marks: string;
  max: number | null;
  pct: number | null;
  /** someone else has the same rank */
  tied: boolean;
}

export interface PosterOptions {
  /** the name of the check */
  title: string;
  /** "Class 10 · Maths" */
  meta: string;
  /** the class this ranking is of, when the check holds several */
  batch: string | null;
  rows: PosterRow[];
  /** how many of the first rows stand on the podium (0-3); the others are listed */
  podium: number;
  /** small pills under the title: "Top 10 of 23", "Class average 71%" */
  chips: string[];
  /** a * in the marks: say what it is */
  graceNote: boolean;
  /** shown top right */
  date: string;
}

/* ── layout (in image units; the canvas is drawn at SCALE × these) ── */
const W = 1080;
const OUT = 48;                       // page margin around the card
const CARD_W = W - OUT * 2;
const PAD = 40;                       // inside the card
const X0 = OUT + PAD;
const CW = CARD_W - PAD * 2;          // content width
const HEAD_H = 120;
const CHIPS_H = 52;
const POD_GAP = 24;
const PODIUM_H = 425;                 // the tallest card (first place)
const ROW_H = 96;
const GRACE_H = 64;
const FOOT_H = 96;                    // under the card
/** the biggest canvas (pixels) that phones draw reliably */
const MAX_PIXELS = 12_000_000;

const FONT = `"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
const C = {
  page: "#f4f5f8", ink: "#111827", soft: "#4b5563", faint: "#8a94a6", line: "#eceef2", chip: "#f3f4f6",
  trophyBg: "#fef3c7", trophyRing: "#fde68a", trophy: "#92400e",
};
const PODIUM: Record<Place, { h: number; medal: number; top: string; edge: string; label: string }> = {
  1: { h: 425, medal: 132, top: "#fff3c4", edge: "rgba(217,119,6,0.34)", label: "1ST" },
  2: { h: 400, medal: 112, top: "#edf1f6", edge: "rgba(100,116,139,0.36)", label: "2ND" },
  3: { h: 385, medal: 100, top: "#fde4cf", edge: "rgba(194,105,48,0.36)", label: "3RD" },
};
// lucide "trophy", the same icon as on the leaderboard
const TROPHY = [
  "M6 9H4.5a2.5 2.5 0 0 1 0-5H6", "M18 9h1.5a2.5 2.5 0 0 0 0-5H18", "M4 22h16",
  "M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22", "M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22",
  "M18 2H6v7a6 6 0 0 0 12 0V2Z",
];

/** Where everything goes, from how many students are listed under the podium. */
export function posterLayout(listed: number, podium: number, graceNote: boolean) {
  const top = OUT + PAD + HEAD_H + 28 + CHIPS_H + 32;
  const rowsTop = top + (podium ? PODIUM_H + 32 : 0);
  const rowsEnd = rowsTop + listed * ROW_H;
  const cardBottom = rowsEnd + (graceNote ? GRACE_H : 0) + 32;
  return { podiumTop: top, rowsTop, rowsEnd, cardBottom, height: cardBottom + FOOT_H };
}

/** 2× for sharp text on a phone; less for a very long list, so the canvas stays within what browsers can draw. */
export const posterScale = (height: number) => Math.max(1, Math.min(2, Math.sqrt(MAX_PIXELS / (W * height))));

type Ctx = CanvasRenderingContext2D;

const font = (ctx: Ctx, size: number, weight = 500) => { ctx.font = `${weight} ${size}px ${FONT}`; };

function text(ctx: Ctx, s: string, x: number, y: number, color: string, align: CanvasTextAlign = "left") {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(s, x, y);
}

function path(ctx: Ctx, x: number, y: number, w: number, h: number, radius: number) {
  ctx.beginPath();
  if (radius && "roundRect" in ctx) ctx.roundRect(x, y, w, h, radius); else ctx.rect(x, y, w, h);
}

function box(ctx: Ctx, x: number, y: number, w: number, h: number, fill: string | CanvasGradient, radius = 0, stroke?: string) {
  path(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
}

function fit(ctx: Ctx, s: string, width: number): string {
  if (ctx.measureText(s).width <= width) return s;
  let out = s;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > width) out = out.slice(0, -1);
  return `${out}…`;
}

/** at most `maxLines` lines; the last one ends in … when the name is longer */
function wrap(ctx: Ctx, s: string, width: number, maxLines: number): string[] {
  const words = s.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (let i = 0; i < words.length; i++) {
    const next = cur ? `${cur} ${words[i]}` : words[i];
    if (!cur || ctx.measureText(next).width <= width) { cur = next; continue; }
    lines.push(cur);
    cur = words[i];
    if (lines.length === maxLines - 1) { cur = words.slice(i).join(" "); break; }
  }
  lines.push(cur);
  return lines.slice(0, maxLines).map(l => fit(ctx, l, width));
}

/** A medal as an image; null if the browser can't load it (the number is then drawn on a plain disc). */
function loadMedal(place: Place, px: number, compact: boolean): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    // drawn at 2× the size it is shown at, so it stays sharp
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(medalDocument(place, px * 2, compact))}`;
  });
}

function medal(ctx: Ctx, img: HTMLImageElement | null, place: Place, x: number, y: number, w: number, h: number) {
  if (img) { ctx.drawImage(img, x, y, w, h); return; }
  const r = Math.min(w, h) / 2;
  ctx.beginPath();
  ctx.arc(x + w / 2, y + h - r, r, 0, Math.PI * 2);
  ctx.fillStyle = place === 1 ? "#e0a21d" : place === 2 ? "#aab4c2" : "#cd7f4a";
  ctx.fill();
  font(ctx, r, 800);
  text(ctx, String(place), x + w / 2, y + h - r + r * 0.35, "#fff", "center");
}

const placeOf = (rank: number): Place | null => (rank === 1 || rank === 2 || rank === 3 ? rank : null);

function header(ctx: Ctx, o: PosterOptions) {
  const y = OUT + PAD;
  box(ctx, X0, y, 88, 88, C.trophyBg, 24, C.trophyRing);
  ctx.save();
  ctx.translate(X0 + 22, y + 22);
  ctx.scale(44 / 24, 44 / 24);
  ctx.strokeStyle = C.trophy;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const d of TROPHY) ctx.stroke(new Path2D(d));
  ctx.restore();

  const tx = X0 + 112;
  font(ctx, 22, 600);
  text(ctx, o.date, X0 + CW, y + 32, C.faint, "right");
  const dateW = ctx.measureText(o.date).width;
  font(ctx, 46, 800);
  text(ctx, "Leaderboard", tx, y + 44, C.ink);
  font(ctx, 27, 700);
  text(ctx, fit(ctx, o.title, CW - 112 - dateW - 24), tx, y + 82, C.soft);
  font(ctx, 22, 600);
  const sub = [o.batch, o.meta].filter(Boolean).join(" · ");
  if (sub) text(ctx, fit(ctx, sub, CW - 112), tx, y + 112, C.faint);
}

function chips(ctx: Ctx, labels: string[], y: number) {
  let x = X0;
  font(ctx, 24, 700);
  for (const label of labels) {
    const w = ctx.measureText(label).width + 48;
    if (x + w > X0 + CW) break;
    box(ctx, x, y, w, CHIPS_H, C.chip, 16, "rgba(17,24,39,0.06)");
    text(ctx, label, x + 24, y + 34, "#374151");
    x += w + 12;
  }
}

function podiumCards(ctx: Ctx, rows: PosterRow[], medals: (HTMLImageElement | null)[], top: number) {
  const k = rows.length;
  const w = (CW - POD_GAP * 2) / 3;
  const start = X0 + (CW - (k * w + (k - 1) * POD_GAP)) / 2;
  const bottom = top + PODIUM_H;
  rows.forEach((r, i) => {
    const place = placeOf(r.rank)!;
    const p = PODIUM[place];
    const x = start + i * (w + POD_GAP);
    const y = bottom - p.h;
    const cx = x + w / 2;

    ctx.save();
    ctx.shadowColor = "rgba(17,24,39,0.12)";
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 10;
    const bg = ctx.createLinearGradient(0, y, 0, y + p.h);
    bg.addColorStop(0, p.top);
    bg.addColorStop(0.78, "#ffffff");
    box(ctx, x, y, w, p.h, bg, 36);
    ctx.restore();
    path(ctx, x, y, w, p.h, 36);
    ctx.strokeStyle = p.edge;
    ctx.lineWidth = 2;
    ctx.stroke();

    const mh = p.medal * 1.25;
    if (place === 1) {                          // a soft glow behind the gold medal
      ctx.save();
      path(ctx, x, y, w, p.h, 36);
      ctx.clip();
      const glow = ctx.createRadialGradient(cx, y + 24 + mh / 2, 0, cx, y + 24 + mh / 2, 120);
      glow.addColorStop(0, "rgba(251,191,36,0.42)");
      glow.addColorStop(1, "rgba(251,191,36,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(x, y, w, p.h);
      ctx.restore();
    }
    medal(ctx, medals[i], place, cx - p.medal / 2, y + 24, p.medal, mh);

    const labelY = y + 24 + mh + 34;
    font(ctx, 21, 800);
    text(ctx, `${r.tied ? "TIED " : ""}${p.label}`, cx, labelY, C.soft, "center");

    font(ctx, 31, 800);
    const lines = wrap(ctx, r.name, w - 40, 2);
    const nameY = labelY + 40 + (lines.length === 1 ? 17 : 0);
    lines.forEach((l, n) => text(ctx, l, cx, nameY + n * 34, C.ink, "center"));

    const scoreY = labelY + 40 + 98;
    font(ctx, 48, 800);
    const mw = ctx.measureText(r.marks).width;
    font(ctx, 26, 600);
    const xw = r.max != null ? ctx.measureText(`/${r.max}`).width + 2 : 0;
    const sx = cx - (mw + xw) / 2;
    font(ctx, 48, 800);
    text(ctx, r.marks, sx, scoreY, C.ink);
    if (r.max != null) { font(ctx, 26, 600); text(ctx, `/${r.max}`, sx + mw + 2, scoreY, C.faint); }
    if (r.pct != null) { font(ctx, 24, 700); text(ctx, `${Math.round(r.pct)}%`, cx, scoreY + 36, C.soft, "center"); }
  });
}

function listRows(ctx: Ctx, rows: PosterRow[], medals: (HTMLImageElement | null)[], top: number, ruled: boolean) {
  const barX = X0 + 96;
  const BAR_W = 340;
  rows.forEach((r, i) => {
    const y = top + i * ROW_H;
    if (i > 0 || ruled) box(ctx, X0, y, CW, 2, C.line);
    const place = placeOf(r.rank);
    if (place) medal(ctx, medals[i], place, X0 + 8, y + 16, 64, 64);
    else {
      box(ctx, X0 + 8, y + 16, 64, 64, "#f1f2f5", 18, "rgba(17,24,39,0.06)");
      font(ctx, 28, 800);
      text(ctx, String(r.rank), X0 + 40, y + 57, "#1f2937", "center");
    }

    font(ctx, 24, 600);
    const maxW = r.max != null ? ctx.measureText(`/${r.max}`).width + 2 : 0;
    font(ctx, 38, 800);
    const marksW = ctx.measureText(r.marks).width;
    font(ctx, 31, 700);
    text(ctx, fit(ctx, r.name, CW - 96 - marksW - maxW - 40), barX, y + 44, C.ink);

    if (r.pct != null) {
      box(ctx, barX, y + 58, BAR_W, 12, C.line, 6);
      const fill = ctx.createLinearGradient(barX, 0, barX + BAR_W, 0);
      fill.addColorStop(0, "#34d399");
      fill.addColorStop(1, "#059669");
      box(ctx, barX, y + 58, Math.max(12, BAR_W * Math.min(1, r.pct / 100)), 12, fill, 6);
      font(ctx, 22, 700);
      text(ctx, `${Math.round(r.pct)}%`, barX + BAR_W + 16, y + 72, C.soft);
    }

    const right = X0 + CW - 8;
    if (r.max != null) { font(ctx, 24, 600); text(ctx, `/${r.max}`, right, y + 54, C.faint, "right"); }
    font(ctx, 38, 800);
    text(ctx, r.marks, right - maxW, y + 54, C.ink, "right");
  });
}

export async function renderLeaderboardPoster(o: PosterOptions): Promise<Blob> {
  if (document.fonts) {
    await Promise.all([800, 700, 600].map(w => document.fonts.load(`${w} 30px "Plus Jakarta Sans"`).catch(() => [])));
    await document.fonts.ready;
  }
  const podiumRows = o.rows.slice(0, o.podium);
  const listed = o.rows.slice(o.podium);
  const L = posterLayout(listed.length, o.podium, o.graceNote);

  const medals = await Promise.all([
    ...podiumRows.map(r => loadMedal(placeOf(r.rank)!, PODIUM[placeOf(r.rank)!].medal, false)),
  ]);
  const listMedals = await Promise.all(listed.map(r => { const p = placeOf(r.rank); return p ? loadMedal(p, 64, true) : Promise.resolve(null); }));

  const scale = posterScale(L.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(L.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't draw the image.");
  ctx.scale(scale, scale);

  // page: soft colour washes like the checker, then the white card
  box(ctx, 0, 0, W, L.height, C.page);
  for (const [x, y, r, color] of [[0, 0, 760, "249,93,106"], [W, 0, 760, "99,102,241"], [W / 2, L.height, 700, "16,185,129"]] as const) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${color},0.13)`);
    g.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, L.height);
  }
  ctx.save();
  ctx.shadowColor = "rgba(17,24,39,0.14)";
  ctx.shadowBlur = 48;
  ctx.shadowOffsetY = 18;
  box(ctx, OUT, OUT, CARD_W, L.cardBottom - OUT, "#ffffff", 44);
  ctx.restore();
  path(ctx, OUT, OUT, CARD_W, L.cardBottom - OUT, 44);
  ctx.strokeStyle = "rgba(17,24,39,0.07)";
  ctx.lineWidth = 2;
  ctx.stroke();

  header(ctx, o);
  chips(ctx, o.chips, OUT + PAD + HEAD_H + 28);
  if (podiumRows.length) podiumCards(ctx, podiumRows, medals, L.podiumTop);
  listRows(ctx, listed, listMedals, L.rowsTop, podiumRows.length > 0);
  if (o.graceNote) {
    box(ctx, X0, L.rowsEnd, CW, 2, C.line);
    font(ctx, 22, 600);
    text(ctx, "* grace marks added by the teacher on top of the checked marks", X0, L.rowsEnd + 40, C.faint);
  }
  font(ctx, 22, 700);
  text(ctx, "Checked with a4ai  ·  a4ai.in", W / 2, L.cardBottom + 58, C.faint, "center");

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error("Couldn't create the image."))), "image/png"));
}
