// src/components/checker/CheckSessionAnalytics.tsx
// Class-level analytics for a Check Copies session — computed in the browser from check_sheets.
// Uses checked copies (final at once: AI marks + grace). Plain CSS bars: no chart library, no animation (lite mode).

import { consistencyAlerts } from "./consistency";
import React, { useMemo } from "react";
import { effectiveMarks } from "./AiGradeBreakdown";
import { isChecked, questionNumbers } from "./checkerExport";
import { finalTotal } from "./copyTotal";
import { countedTotal, type CheckSession, type CheckSheet } from "./copyCheckerApi";

const round1 = (n: number) => Math.round(n * 10) / 10;

const BUCKETS = [
  { label: "90% +", min: 90, max: Infinity, cls: "bg-emerald-500" },
  { label: "75–90%", min: 75, max: 90, cls: "bg-lime-500" },
  { label: "60–75%", min: 60, max: 75, cls: "bg-amber-500" },
  { label: "Below 60%", min: -Infinity, max: 60, cls: "bg-red-500" },
];

export function percentOf(s: CheckSheet, maxOverride?: number | null): number | null {
  const max = maxOverride ?? Number(s.max_marks ?? s.ai_result?.max_marks ?? 0);
  const total = finalTotal(s, max || null);
  return total != null && max > 0 ? (total / max) * 100 : null;
}

export default function CheckSessionAnalytics({ session, sheets, nameOf, onOpen }: {
  session: CheckSession;
  sheets: CheckSheet[];
  /** how to show a student (blind mode masks names) */
  nameOf: (s: CheckSheet) => string;
  onOpen: (sheetId: string) => void;
}) {
  const stats = useMemo(() => {
    const approved = sheets.filter(s => isChecked(s) && s.ai_result);
    const pm = session.rubric ? countedTotal(session.rubric) : null;
    const pcts = approved.map(s => percentOf(s, pm)).filter((p): p is number => p != null);
    const avg = pcts.length ? round1(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null;

    const maxOf = new Map((session.rubric?.questions ?? []).map(q => [q.q_no, q.marks]));
    const perQuestion = questionNumbers(session, approved).map(q => {
      // an OR-alternative only averages over the students for whom it counted
      const got = approved
        .map(s => s.ai_result!.graded_questions.find(g => g.q_no === q))
        .filter(g => g && g.counted !== false)
        .map(g => effectiveMarks(g!));
      const max = maxOf.get(q) ?? approved.flatMap(s => s.ai_result!.graded_questions).find(g => g.q_no === q)?.max_marks ?? 0;
      return { q, max, n: got.length, avg: got.length ? round1(got.reduce((a, b) => a + b, 0) / got.length) : null };
    });

    const buckets = BUCKETS.map(b => ({ ...b, count: pcts.filter(p => p >= b.min && p < b.max).length }));
    const review = sheets.filter(s => isChecked(s) && (s.ai_result?.needs_review_count || 0) > 0);
    return { alerts: consistencyAlerts(sheets), approved: approved.length, avg, perQuestion, buckets, review };
  }, [session, sheets]);

  const maxBucket = Math.max(1, ...stats.buckets.map(b => b.count));

  return (
    <div className="mt-2 space-y-5">
      {stats.alerts.length > 0 && (
        <section className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          <h3 className="font-semibold">Questions to compare</h3>
          {stats.alerts.map(({ question, issue, ids }, index) => (
            <details key={index}>
              <summary className="cursor-pointer">Q{question} · {issue} ({ids.length} copies)</summary>
              <div className="mt-1 flex flex-wrap gap-2">
                {sheets.filter(s => ids.includes(s.id)).map(s => (
                  <button type="button" key={s.id} className="underline" onClick={() => onOpen(s.id)}>{nameOf(s)}</button>
                ))}
              </div>
            </details>
          ))}
        </section>
      )}
      {/* 1. Class average */}
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-end sm:gap-4">
        <div>
          <p className="text-[13px] font-semibold text-gray-700">Class average</p>
          <p className="text-3xl font-extrabold tabular-nums tracking-tight text-gray-900">{stats.avg ?? "—"}<span className="text-lg text-gray-500">%</span></p>
        </div>
        <div className="w-full flex-1 pb-0 sm:pb-2">
          <div className="ck-bar ck-bar--ink h-2.5">
            <span style={{ "--p": Math.min(100, stats.avg ?? 0) / 100 } as React.CSSProperties} />
          </div>
          <p className="mt-1.5 text-xs text-gray-600">from {stats.approved} checked {stats.approved === 1 ? "copy" : "copies"} (grace marks included)</p>
        </div>
      </div>

      {/* 4. Score distribution */}
      <div>
        <p className="mb-2 text-[13px] font-semibold text-gray-700">Score distribution</p>
        <div className="space-y-1.5">
          {stats.buckets.map(b => (
            <div key={b.label} className="flex items-center gap-2 text-xs">
              <span className="w-20 shrink-0 font-semibold text-gray-700">{b.label}</span>
              <div className="flex-1 h-3.5 rounded-full bg-gray-100 overflow-hidden">
                <div className={`h-full rounded-full ${b.cls}`} style={{ width: `${(b.count / maxBucket) * 100}%` }} />
              </div>
              <span className="w-8 text-right font-extrabold tabular-nums text-gray-900">{b.count}</span>
            </div>
          ))}
        </div>
      </div>

      {/* 2. Per-question average */}
      <div>
        <p className="mb-2 text-[13px] font-semibold text-gray-700">Average marks per question</p>
        <div className="space-y-1.5">
          {stats.perQuestion.map(r => {
            const pct = r.avg != null && r.max ? (r.avg / r.max) * 100 : 0;
            const cls = pct >= 75 ? "bg-emerald-500" : pct >= 50 ? "bg-amber-500" : "bg-red-500";
            return (
              <div key={r.q} className="flex items-center gap-2 text-xs">
                <span className="w-12 shrink-0 font-extrabold text-gray-900">Q{r.q}</span>
                <div className="flex-1 h-3.5 rounded-full bg-gray-100 overflow-hidden">
                  <div className={`h-full rounded-full ${cls}`} style={{ width: `${pct}%` }} />
                </div>
                <span className="w-24 text-right font-bold tabular-nums text-gray-800">
                  {r.avg ?? "—"}/{r.max}{r.n < stats.approved && <span className="text-gray-500 font-medium"> · {r.n}</span>}
                </span>
              </div>
            );
          })}
        </div>
        {stats.perQuestion.some(r => r.n < stats.approved) && (
          <p className="mt-1.5 text-xs text-gray-600">· n = students for whom that OR-choice counted (the other choice is left out).</p>
        )}
      </div>

      {/* 3. Needs review */}
      <div>
        <p className="mb-2 text-[13px] font-semibold text-gray-700">
          Answers to look over · {stats.review.length} {stats.review.length === 1 ? "student" : "students"}
        </p>
        {stats.review.length === 0 ? (
          <p className="text-xs text-gray-600">None — nothing was flagged for a second look.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {stats.review.map(s => (
              <button key={s.id} onClick={() => onOpen(s.id)}
                className="ck-focus min-h-[36px] rounded-full border border-orange-200 bg-orange-50 px-3 py-1.5 text-xs font-bold text-orange-800 hover:border-orange-300 hover:bg-orange-100">
                {nameOf(s)} · {s.ai_result!.needs_review_count}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
