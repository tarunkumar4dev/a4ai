// src/lib/dailyReportPoster.ts — draws a DailyReport as spreadsheet-style PNG pages on a canvas (no library).

import { paginate, wrapText, type DailyReport, type ReportClass } from "@/lib/dailyReport";

export type NamesMode = "absent" | "all" | "none";
export interface PosterOptions { institute: string; date: string; names: NamesMode; showPending: boolean }

const W = 1080;
const MARGIN = 36;
const TABLE = W - MARGIN * 2;
const PAGE_H = 1920;
const SCALE = 2;
const HEAD_FIRST = 322;
const HEAD_NEXT = 104;
const COLS_H = 46;
const FOOT_H = 66;
const FONT = `"Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
const C = {
  page: "#ffffff", ink: "#0f172a", soft: "#475569", faint: "#94a3b8", line: "#e2e8f0", zebra: "#f8fafc",
  header: "#1e293b", accent: "#ff7043", green: "#15803d", greenBg: "#ecfdf5", red: "#b91c1c", redBg: "#fef2f2",
  amber: "#b45309", amberBg: "#fffbeb",
};
// column widths add up to TABLE
const COL = { n: 52, batch: 304, subject: 190, teacher: 204, present: 88, absent: 86, pct: 84 };

type Ctx = CanvasRenderingContext2D;
interface Block { height: number; columns: "classes" | "pending"; draw: (y: number) => void }

const font = (ctx: Ctx, size: number, weight = 500) => { ctx.font = `${weight} ${size}px ${FONT}`; };

function text(ctx: Ctx, s: string, x: number, y: number, color: string, align: CanvasTextAlign = "left") {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(s, x, y);
}

function box(ctx: Ctx, x: number, y: number, w: number, h: number, color: string, radius = 0) {
  ctx.fillStyle = color;
  ctx.beginPath();
  if (radius && "roundRect" in ctx) ctx.roundRect(x, y, w, h, radius); else ctx.rect(x, y, w, h);
  ctx.fill();
}

const lines = (ctx: Ctx, s: string, width: number) => wrapText(s, width, (v) => ctx.measureText(v).width);

function fit(ctx: Ctx, s: string, width: number): string {
  if (ctx.measureText(s).width <= width) return s;
  let out = s;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > width) out = out.slice(0, -1);
  return `${out}…`;
}

export const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

function nameRows(c: ReportClass, mode: NamesMode) {
  const row = (label: string, list: string[], color: string, bg: string) => ({ label: `${label} (${list.length})`, value: list.join(", "), color, bg });
  if (mode === "none") return [];
  const out = [];
  if (c.total === 0) return [row("Students", [], C.soft, C.zebra)];
  if (mode === "all" && c.present.length) out.push(row("Present", c.present, C.green, C.greenBg));
  if (c.absent.length) out.push(row("Absent", c.absent, C.red, C.redBg));
  else if (mode === "absent" && !c.leave.length) out.push({ label: "All present", value: "", color: C.green, bg: C.greenBg });
  if (c.leave.length) out.push(row("Leave", c.leave, C.amber, C.amberBg));
  return out;
}

function classBlock(ctx: Ctx, c: ReportClass, index: number, mode: NamesMode): Block {
  font(ctx, 19, 700);
  const batch = lines(ctx, c.batch, COL.batch - 20);
  font(ctx, 17, 600);
  const subject = lines(ctx, c.subject, COL.subject - 18);
  const teacher = lines(ctx, c.teacher, COL.teacher - 18);
  const sub = [c.department, c.markedAt ? `marked ${clock(c.markedAt)}` : ""].filter(Boolean).join(" · ");
  const mainH = Math.max(76, 28 + Math.max(batch.length * 24 + (sub ? 22 : 0), subject.length * 23, teacher.length * 23));

  const LABEL_W = 132;
  const valueW = TABLE - COL.n - LABEL_W - 28;
  font(ctx, 16, 500);
  const rows = nameRows(c, mode).map((r) => {
    const wrapped = r.value ? lines(ctx, r.value, valueW) : [""];
    return { ...r, wrapped, height: wrapped.length * 23 + 14 };
  });
  const namesH = rows.length ? rows.reduce((n, r) => n + r.height + 6, 0) + 6 : 0;
  const height = mainH + namesH;

  return {
    height,
    columns: "classes",
    draw(y) {
      box(ctx, MARGIN, y, TABLE, height, index % 2 ? C.zebra : C.page);
      let x = MARGIN;
      const mid = y + mainH / 2 + 6;
      font(ctx, 17, 700);
      text(ctx, String(index + 1), x + COL.n / 2, mid, C.faint, "center");
      x += COL.n;
      let ty = y + mainH / 2 - (batch.length * 24 + (sub ? 22 : 0)) / 2 + 18;
      font(ctx, 19, 700);
      batch.forEach((l) => { text(ctx, l, x + 8, ty, C.ink); ty += 24; });
      if (sub) { font(ctx, 14, 500); text(ctx, fit(ctx, sub, COL.batch - 16), x + 8, ty, C.faint); }
      x += COL.batch;
      for (const [value, width, color] of [[subject, COL.subject, C.soft], [teacher, COL.teacher, C.ink]] as const) {
        font(ctx, 17, 600);
        let vy = y + mainH / 2 - (value.length * 23) / 2 + 17;
        value.forEach((l) => { text(ctx, l, x + 8, vy, color); vy += 23; });
        x += width;
      }
      font(ctx, 24, 800);
      text(ctx, String(c.present.length), x + COL.present / 2, mid + 2, C.green, "center");
      x += COL.present;
      text(ctx, String(c.absent.length), x + COL.absent / 2, mid + 2, c.absent.length ? C.red : C.faint, "center");
      x += COL.absent;
      if (c.pct != null) {
        const [fg, bg] = c.pct >= 75 ? [C.green, C.greenBg] : c.pct >= 50 ? [C.amber, C.amberBg] : [C.red, C.redBg];
        box(ctx, x + 8, mid - 24, COL.pct - 16, 34, bg, 10);
        font(ctx, 16, 800);
        text(ctx, `${c.pct}%`, x + COL.pct / 2, mid - 1, fg, "center");
      } else text(ctx, "—", x + COL.pct / 2, mid, C.faint, "center");

      let ny = y + mainH;
      rows.forEach((r) => {
        const left = MARGIN + COL.n;
        box(ctx, left + 4, ny, TABLE - COL.n - 12, r.height, r.bg, 8);
        font(ctx, 15, 800);
        text(ctx, r.label, left + 16, ny + 23, r.color);
        font(ctx, 16, 500);
        r.wrapped.forEach((l, i) => text(ctx, l, left + 16 + LABEL_W, ny + 23 + i * 23, C.ink));
        ny += r.height + 6;
      });
      box(ctx, MARGIN, y + height - 1, TABLE, 1, C.line);
    },
  };
}

function pendingBlocks(ctx: Ctx, report: DailyReport): Block[] {
  return report.pending.map((p, i) => ({
    height: 42,
    columns: "pending" as const,
    draw(y: number) {
      box(ctx, MARGIN, y, TABLE, 42, i % 2 ? C.zebra : C.page);
      font(ctx, 17, 700);
      text(ctx, fit(ctx, p.batch, 420), MARGIN + 16, y + 27, C.ink);
      font(ctx, 16, 600);
      text(ctx, fit(ctx, p.subject, 250), MARGIN + 460, y + 27, C.soft);
      text(ctx, fit(ctx, p.teacher, 260), MARGIN + 730, y + 27, C.ink);
      box(ctx, MARGIN, y + 41, TABLE, 1, C.line);
    },
  }));
}

function columnHeader(ctx: Ctx, y: number, kind: Block["columns"]) {
  box(ctx, MARGIN, y, TABLE, COLS_H, kind === "classes" ? C.header : C.amber, 10);
  font(ctx, 14, 800);
  const label = (s: string, x: number, align: CanvasTextAlign = "left") => text(ctx, s, x, y + 29, "#ffffff", align);
  if (kind === "pending") {
    label("ATTENDANCE NOT SAVED — BATCH", MARGIN + 16);
    label("SUBJECT", MARGIN + 460);
    label("TEACHER", MARGIN + 730);
    return;
  }
  let x = MARGIN;
  label("#", x + COL.n / 2, "center"); x += COL.n;
  label("CLASS / BATCH", x + 8); x += COL.batch;
  label("SUBJECT", x + 8); x += COL.subject;
  label("TEACHER", x + 8); x += COL.teacher;
  label("PRESENT", x + COL.present / 2, "center"); x += COL.present;
  label("ABSENT", x + COL.absent / 2, "center"); x += COL.absent;
  label("%", x + COL.pct / 2, "center");
}

function pageHeader(ctx: Ctx, report: DailyReport, o: PosterOptions, first: boolean) {
  const bandH = first ? 168 : HEAD_NEXT - 20;
  box(ctx, 0, 0, W, bandH, C.header);
  box(ctx, 0, bandH, W, 6, C.accent);
  if (!first) {
    font(ctx, 26, 800);
    text(ctx, fit(ctx, o.institute, 600), MARGIN, 52, "#ffffff");
    font(ctx, 17, 600);
    text(ctx, longDate(o.date), W - MARGIN, 50, "#cbd5e1", "right");
    return;
  }
  font(ctx, 15, 800);
  text(ctx, "DAILY ATTENDANCE REPORT", MARGIN, 48, C.accent);
  font(ctx, 40, 800);
  text(ctx, fit(ctx, o.institute, TABLE), MARGIN, 98, "#ffffff");
  font(ctx, 20, 600);
  text(ctx, longDate(o.date), MARGIN, 136, "#cbd5e1");

  const t = report.totals;
  const tiles: [string, string, string, string][] = [
    ["Classes", String(t.classes), C.ink, C.zebra],
    ["Teachers", String(t.teachers), C.ink, C.zebra],
    ["Present", String(t.present), C.green, C.greenBg],
    ["Absent", String(t.absent), C.red, C.redBg],
    ["Attendance", t.pct == null ? "—" : `${t.pct}%`, C.accent, "#fff3ee"],
  ];
  const gap = 14;
  const w = (TABLE - gap * (tiles.length - 1)) / tiles.length;
  tiles.forEach(([label, value, fg, bg], i) => {
    const x = MARGIN + i * (w + gap);
    box(ctx, x, 196, w, 104, bg, 16);
    font(ctx, 38, 800);
    text(ctx, value, x + w / 2, 250, fg, "center");
    font(ctx, 15, 700);
    text(ctx, label, x + w / 2, 280, C.soft, "center");
  });
}

export async function renderDailyPoster(report: DailyReport, options: PosterOptions): Promise<Blob[]> {
  await document.fonts?.ready;
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) throw new Error("This browser can't draw the image.");

  // blocks are measured once, then drawn onto whichever page they land on
  let target: Ctx = measure;
  const proxy = new Proxy({} as Ctx, {
    get: (_, key) => { const v = Reflect.get(target, key); return typeof v === "function" ? v.bind(target) : v; },
    set: (_, key, value) => Reflect.set(target, key, value),
  });
  const blocks: Block[] = [
    ...report.classes.map((c, i) => classBlock(proxy, c, i, options.names)),
    ...(options.showPending ? pendingBlocks(proxy, report) : []),
  ];
  const firstPending = blocks.findIndex((b) => b.columns === "pending");
  // the first "not saved" row also pays for its own column header
  const heights = blocks.map((b, i) => b.height + (i === firstPending ? COLS_H + 18 : 0));
  const pages = paginate(heights, PAGE_H - HEAD_FIRST - COLS_H - FOOT_H, PAGE_H - HEAD_NEXT - COLS_H - FOOT_H);

  const generated = new Date().toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const out: Blob[] = [];
  for (const [pageIndex, ids] of pages.entries()) {
    const head = pageIndex === 0 ? HEAD_FIRST : HEAD_NEXT;
    const body = ids.reduce((n, i) => n + heights[i], 0) + COLS_H;
    const height = head + Math.max(body, 120) + FOOT_H;
    const canvas = document.createElement("canvas");
    canvas.width = W * SCALE;
    canvas.height = height * SCALE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser can't draw the image.");
    ctx.scale(SCALE, SCALE);
    target = ctx;
    box(ctx, 0, 0, W, height, C.page);
    pageHeader(ctx, report, options, pageIndex === 0);

    let y = head;
    let columns: Block["columns"] | null = null;
    for (const i of ids) {
      const b = blocks[i];
      if (b.columns !== columns) {
        if (columns) y += 18;
        columnHeader(ctx, y, b.columns);
        y += COLS_H;
        columns = b.columns;
      }
      b.draw(y);
      y += b.height;
    }
    if (!ids.length) {
      font(ctx, 20, 600);
      text(ctx, "No attendance was saved on this date.", W / 2, head + 70, C.soft, "center");
    }
    font(ctx, 14, 600);
    text(ctx, `Generated ${generated} · a4ai`, MARGIN, height - 26, C.faint);
    if (pages.length > 1) text(ctx, `Page ${pageIndex + 1} of ${pages.length}`, W - MARGIN, height - 26, C.faint, "right");

    out.push(await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't create the image."))), "image/png")));
  }
  return out;
}
