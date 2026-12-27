// Demo booking rules, shared by the /contact page (src/components/demo) and the book-demo Edge Function, so the page
// never offers a time the server refuses. No imports: runs in the browser, in Deno and in vitest.
// All times are India time (IST, UTC+5:30, no daylight saving).

export const HOURS = {
  weekdays: [1, 2, 3, 4, 5, 6], // 0 = Sunday
  firstStart: 10 * 60,          // 10:00 AM, minutes after midnight
  lastStart: 18 * 60 + 30,      // 6:30 PM
  stepMin: 30,
  noticeMin: 120,               // not sooner than 2 hours from now
  daysAhead: 14,
};
export const TEAM_EMAIL = "a4ai.team@gmail.com";
export const TEAM_PHONE = { href: "tel:+919310200167", label: "+91 93102 00167" };
export const DEMO_MINUTES = 30;
export const MAX_TOPICS = 4;

export const TOPICS = [
  { id: "tests", label: "Test papers" },
  { id: "checking", label: "Answer copy checking" },
  { id: "attendance", label: "Attendance & marks" },
  { id: "analytics", label: "Student analytics" },
  { id: "institute", label: "Institute dashboard" },
  { id: "assignments", label: "Assignments" },
  { id: "contests", label: "Live contests" },
  { id: "plans", label: "Plans & pricing" },
] as const;
export type TopicId = (typeof TOPICS)[number]["id"];

export const ORG_TYPES = ["School", "College", "Institute", "Coaching Center", "University", "Individual teacher"];

const IST = 330 * 60_000;
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-28" in India for a moment in time. */
export const istDay = (at: number) => new Date(at + IST).toISOString().slice(0, 10);

/** Start times (ISO, UTC) still open for booking on an IST day, booked ones not removed. */
export function slotsOn(day: string, now: number): string[] {
  const midnight = Date.parse(`${day}T00:00:00Z`) - IST;
  if (Number.isNaN(midnight) || !HOURS.weekdays.includes(new Date(midnight + IST).getUTCDay())) return [];
  if (day > istDay(now + HOURS.daysAhead * DAY)) return [];
  const out: string[] = [];
  for (let m = HOURS.firstStart; m <= HOURS.lastStart; m += HOURS.stepMin) {
    const at = midnight + m * 60_000;
    if (at >= now + HOURS.noticeMin * 60_000) out.push(new Date(at).toISOString());
  }
  return out;
}

export const openDays = (now: number): string[] =>
  Array.from({ length: HOURS.daysAhead + 1 }, (_, i) => istDay(now + i * DAY)).filter((d) => slotsOn(d, now).length > 0);

export const isOpenSlot = (iso: string, now: number): boolean => {
  const at = Date.parse(iso);
  return !Number.isNaN(at) && slotsOn(istDay(at), now).includes(new Date(at).toISOString());
};

const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const dayParts = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  return { week: WEEK[d.getUTCDay()], date: d.getUTCDate(), month: MONTH[d.getUTCMonth()], year: d.getUTCFullYear() };
};
export const dayLabel = (day: string) => { const p = dayParts(day); return `${p.week}, ${p.date} ${p.month}`; };
/** "4:30 PM" */
export const timeLabel = (iso: string) => {
  const d = new Date(Date.parse(iso) + IST);
  const h = d.getUTCHours();
  return `${h % 12 || 12}:${pad(d.getUTCMinutes())} ${h < 12 ? "AM" : "PM"}`;
};
/** "Mon, 28 Dec, 4:30 PM IST" */
export const slotLabel = (iso: string) => `${dayLabel(istDay(Date.parse(iso)))}, ${timeLabel(iso)} IST`;

export const topicLabels = (ids: readonly string[]) => TOPICS.filter((t) => ids.includes(t.id)).map((t) => t.label);

/** The 30 minutes, split between the picked topics: 3 to say hello, 5 for questions, the rest shared. */
export function agenda(ids: readonly string[]): { label: string; min: number; id?: TopicId }[] {
  const picked = TOPICS.filter((t) => ids.includes(t.id));
  const middle = DEMO_MINUTES - 3 - 5;
  const each = Math.floor(middle / (picked.length || 1));
  const extra = middle - each * (picked.length || 1);
  return [
    { label: "Hello, and how you work today", min: 3 },
    ...(picked.length
      ? picked.map((t, i) => ({ id: t.id, label: t.label, min: each + (i < extra ? 1 : 0) }))
      : [{ label: "A quick tour of a4ai", min: middle }]),
    { label: "Your questions", min: 5 },
  ];
}

// ── Calendar ──
const stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d{3}/g, ""); // 20261228T110000Z

/** The event in the visitor's own calendar (success page and confirmation mail). */
export const visitorEvent = (slot: string, ids: readonly string[]) => ({
  title: "a4ai demo", slot,
  details: `Your a4ai demo.\nYou asked to see: ${topicLabels(ids).join(", ") || "A quick tour"}.\nQuestions: ${TEAM_EMAIL}, ${TEAM_PHONE.label}`,
});

export function googleCalendarUrl(o: { title: string; slot: string; details: string; guest?: string }): string {
  const start = Date.parse(o.slot);
  const q = new URLSearchParams({ action: "TEMPLATE", text: o.title, dates: `${stamp(start)}/${stamp(start + DEMO_MINUTES * 60_000)}`, details: o.details });
  if (o.guest) q.set("add", o.guest);
  return `https://calendar.google.com/calendar/render?${q}`;
}

export function icsFile(o: { uid: string; title: string; slot: string; details: string; now: number }): string {
  const start = Date.parse(o.slot);
  const text = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/[,;]/g, (c) => `\\${c}`);
  const fold = (line: string) => line.match(/.{1,60}/gu)!.join("\r\n "); // lines ≤ 75 bytes (RFC 5545)
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//a4ai//demo//EN", "BEGIN:VEVENT",
    `UID:${o.uid}@a4ai.in`, `DTSTAMP:${stamp(o.now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(start + DEMO_MINUTES * 60_000)}`,
    fold(`SUMMARY:${text(o.title)}`), fold(`DESCRIPTION:${text(o.details)}`), "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
}
