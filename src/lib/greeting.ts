// Teacher Home greeting by time of day (device's local time): 5:00–11:59 Good morning, 12:00–16:59 Good afternoon,
// 17:00–4:59 Good evening. First name only; a title (Dr., Mr., Prof. …) stays with the name after it. No name → just
// the greeting — never an email, "undefined" or a stray comma.
import { useEffect, useState } from "react";

export type DayPart = "morning" | "afternoon" | "evening";

export function dayPart(date: Date = new Date()): DayPart {
  const h = date.getHours();
  if (h >= 5 && h < 12) return "morning";
  if (h >= 12 && h < 17) return "afternoon";
  return "evening";
}

export const GREETING: Record<DayPart, string> = {
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
};

const TITLES = /^(dr|mr|mrs|ms|miss|prof|smt|shri|sri|er)\.?$/i;

/** "Priya Sharma" → "Priya"; "Dr. Anita Rao" → "Dr. Anita"; email-ish, empty or junk → "" */
export function greetingName(fullName: unknown): string {
  if (typeof fullName !== "string") return "";
  const clean = fullName.replace(/[\s\u00A0]+/g, " ").trim().replace(/^[,.\-\s]+|[,\s]+$/g, "");
  if (!clean || clean.includes("@") || /^(undefined|null|nan)$/i.test(clean)) return "";
  const words = clean.split(" ").map((w) => w.replace(/,+$/, "")).filter(Boolean);
  if (!words.length) return "";
  if (TITLES.test(words[0]) && words[1]) {
    const title = words[0].endsWith(".") ? words[0] : `${words[0]}.`;
    return `${title.charAt(0).toUpperCase()}${title.slice(1)} ${words[1]}`;
  }
  return TITLES.test(words[0]) ? "" : words[0];
}

export function greetingLine(fullName: unknown, date: Date = new Date(), labels: Record<DayPart, string> = GREETING): string {
  const name = greetingName(fullName);
  const g = labels[dayPart(date)];
  return name ? `${g}, ${name}` : g;
}

/** The current day part; re-checked every minute while the tab is visible and whenever the teacher comes back. */
export function useDayPart(): DayPart {
  const [part, setPart] = useState<DayPart>(() => dayPart());
  useEffect(() => {
    const check = () => setPart(dayPart());
    const id = window.setInterval(() => { if (document.visibilityState === "visible") check(); }, 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", check);
    };
  }, []);
  return part;
}
