// Indian holidays for the teacher calendar, from Google Calendar's public "Holidays in India" feed.
// The browser can't read that feed (no CORS), so it is turned into src/data/indianHolidays.json here.
// Run once a year or when a tentative date is fixed:  node scripts/update-holidays.mjs
import fs from "node:fs";

const FEED = "https://calendar.google.com/calendar/ical/en.indian%23holiday%40group.v.calendar.google.com/public/basic.ics";
const OUT = new URL("../src/data/indianHolidays.json", import.meta.url);

const res = await fetch(FEED);
if (!res.ok) throw new Error(`Feed answered ${res.status}`);
const text = (await res.text()).replace(/\r\n/g, "\n").replace(/\n[ \t]/g, ""); // unfold long lines

const fromYear = new Date().getFullYear() - 1;
const rows = text.split("BEGIN:VEVENT").slice(1).flatMap((block) => {
  const field = (name) => block.match(new RegExp(`^${name}(?:;[^:\\n]*)?:(.*)$`, "m"))?.[1]?.trim() ?? "";
  const d = field("DTSTART").match(/^(\d{4})(\d{2})(\d{2})/);
  const title = field("SUMMARY").replace(/\\([,;])/g, "$1");
  if (!d || !title || Number(d[1]) < fromYear) return [];
  // [date, name, 1 = public holiday / 0 = festival or observance]
  return [[`${d[1]}-${d[2]}-${d[3]}`, title, field("DESCRIPTION").startsWith("Public holiday") ? 1 : 0]];
});
if (rows.length < 100) throw new Error(`Only ${rows.length} days in the feed: not overwriting ${OUT.pathname}`);
rows.sort((a, b) => a[0].localeCompare(b[0]) || b[2] - a[2] || a[1].localeCompare(b[1]));

fs.writeFileSync(OUT, `[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);
console.log(`${rows.length} days, ${rows[0][0]} → ${rows.at(-1)[0]}`);
