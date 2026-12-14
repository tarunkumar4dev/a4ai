// Students' own class test marks (Attendance & Marks, migrations 49 + 50) — used by the /student portal and
// /student/dashboard. Overall %, per subject, every test with the class average when at least 5 students have marks.
// No animation (lite mode), plain colours that read in light mode (both pages are light-only).

import React from "react";
import { formatMarks, summarizeBySubject, type StudentTestResult } from "@/lib/classTests";

const day = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};
const tone = (pct: number) => (pct >= 75 ? "#047857" : pct >= 50 ? "#B45309" : "#B42318");
const bar = (pct: number) => (pct >= 75 ? "#10B981" : pct >= 50 ? "#F59E0B" : "#EF4444");

/** Compact list for a home screen: the latest `limit` tests. */
export function LatestTestMarks({ results, limit = 3 }: { results: StudentTestResult[]; limit?: number }) {
  return (
    <ul className="divide-y divide-[#F1F2F4]" aria-label="Latest test marks">
      {results.slice(0, limit).map((r) => (
        <li key={r.testId} className="flex items-center gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold text-[#1B1B1B]">{r.subjectName} · {r.title}</p>
            <p className="text-[13px] text-[#5D6570]">{day(r.date)}</p>
          </div>
          <MarksBadge r={r} />
        </li>
      ))}
    </ul>
  );
}

function MarksBadge({ r }: { r: StudentTestResult }) {
  if (r.absent || r.marks == null) {
    return <span className="shrink-0 rounded-full bg-[#FFF1F0] px-2.5 py-1 text-[13px] font-bold text-[#B42318]">Absent</span>;
  }
  return (
    <span className="shrink-0 whitespace-nowrap text-[16px] font-extrabold tabular-nums" style={{ color: r.pct == null ? "#374151" : tone(r.pct) }}>
      {formatMarks(r.marks)}<span className="text-[13px] font-semibold text-[#6B7280]">/{formatMarks(r.maxMarks)}</span>
    </span>
  );
}

export default function TestMarksView({ results }: { results: StudentTestResult[] }) {
  const { subjects, overall } = summarizeBySubject(results);
  const absent = results.filter((r) => r.absent).length;

  return (
    <div className="space-y-5" data-testid="student-test-marks">
      <div className="grid grid-cols-3 gap-3">
        {[
          { label: "Overall", value: overall == null ? "—" : `${overall}%`, bg: "#EFEDFF", fg: "#5B4BC4" },
          { label: "Tests", value: String(results.length), bg: "#E4F8F3", fg: "#047857" },
          { label: "Absent", value: String(absent), bg: "#FFF1E3", fg: "#C2410C" },
        ].map((t) => (
          <div key={t.label} className="rounded-2xl px-3 py-3 text-center" style={{ background: t.bg }}>
            <p className="text-[22px] font-extrabold tabular-nums" style={{ color: t.fg }}>{t.value}</p>
            <p className="text-[12px] font-semibold uppercase tracking-wide text-[#5D6570]">{t.label}</p>
          </div>
        ))}
      </div>

      <section aria-labelledby="marks-subjects" className="rounded-[20px] border border-[#E5E7EB] bg-white p-4 sm:p-5">
        <h3 id="marks-subjects" className="mb-3 text-[15px] font-bold text-[#1B1B1B]">By subject</h3>
        <ul className="space-y-3">
          {subjects.map((s) => (
            <li key={s.subject}>
              <div className="flex items-baseline justify-between gap-2 text-[14px]">
                <span className="truncate font-semibold text-[#1B1B1B]">{s.subject}</span>
                <span className="shrink-0 tabular-nums text-[#5D6570]">
                  {s.taken ? `${formatMarks(s.scored)}/${formatMarks(s.outOf)} · ${s.pct}%` : "Absent in every test"}
                </span>
              </div>
              {s.pct != null && (
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#F1F2F4]" aria-hidden="true">
                  <div className="h-full rounded-full" style={{ width: `${Math.min(100, s.pct)}%`, background: bar(s.pct) }} />
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="marks-all" className="rounded-[20px] border border-[#E5E7EB] bg-white p-4 sm:p-5">
        <h3 id="marks-all" className="mb-1 text-[15px] font-bold text-[#1B1B1B]">Every test</h3>
        <ul className="divide-y divide-[#F1F2F4]">
          {results.map((r) => (
            <li key={r.testId} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-[#1B1B1B]">{r.subjectName} · {r.title}</p>
                <p className="text-[13px] text-[#5D6570]">
                  {day(r.date)}
                  {r.classAvg != null && <> · class avg {formatMarks(r.classAvg)}{r.classHighest != null && <>, highest {formatMarks(r.classHighest)}</>}</>}
                </p>
              </div>
              <MarksBadge r={r} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
