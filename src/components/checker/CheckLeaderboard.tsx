// src/components/checker/CheckLeaderboard.tsx
// The leaderboard of a Check Copies session: checked copies ranked by their final total (copyTotal.ts: AI marks + grace,
// shown as one number; the teacher sees "+2 grace" beside it and "19 + 2 grace = 21" on hover).
// Batch-wise: when the check holds students from two or more of the teacher's classes, each class gets its own
// ranking (and its own top three) under a tab, plus an "Overall" tab with everyone together. The top three of a
// ranking stand on a podium with medals; tap a student to open the copy, "⋯" for grace marks / download / re-check.
// The ranking itself is in checkLeaderboard.ts; which class a copy is from is read by useBatchMemberships.

import React, { lazy, Suspense, useId, useMemo, useRef, useState } from "react";
import { Share2, Trophy } from "lucide-react";
import { useMyScope } from "@/hooks/useMyScope";
import ActionsMenu, { type Action } from "./ActionsMenu";
import Medal from "./Medal";
import { copyTotal, graceBreakdown } from "./copyTotal";
import { resendNote } from "./parentResend";
import {
  assignBatches, averagePct, buildBoards, medalName, NO_CLASS, OVERALL, placeLabel, placeOf, podiumOf, type Board, type RankedRow,
} from "./leaderboardRanks";
import type { CheckSheet } from "./copyCheckerApi";
import { useBatchMemberships } from "./useBatchMemberships";

// the picture to share is drawn by code that loads only when someone taps Share
const ShareLeaderboard = lazy(() => import("./ShareLeaderboard"));

interface Props {
  sheets: CheckSheet[];
  paperMax: number | null;
  /** how to show a student (blind mode masks names) */
  nameOf: (s: CheckSheet) => string;
  onOpen: (sheetId: string) => void;
  /** the ⋯ menu of a student */
  actions: (s: CheckSheet) => (Action | false)[];
  /** the class the check was made for: breaks ties when a student is in two of the teacher's classes */
  checkBatchId?: string | null;
  /** for the shareable picture: the name of the check, and "Class 10 · Maths" */
  shareTitle?: string;
  shareMeta?: string;
}

export default function CheckLeaderboard({ sheets, paperMax, nameOf, onOpen, actions, checkBatchId, shareTitle = "Check results", shareMeta = "" }: Props) {
  const scope = useMyScope();
  const uid = useId();
  const [picked, setPicked] = useState("");
  const [sharing, setSharing] = useState(false);

  const studentIds = useMemo(
    () => [...new Set(sheets.map(s => s.student_id).filter((id): id is string => !!id))], [sheets]);
  const classes = useMemo(() => scope.batches.map(b => ({ id: b.id, name: b.name })), [scope.batches]);
  // Teachers of an institute have classes; an individual teacher types students in by name: nothing to split by.
  const grouping = classes.length > 0 && studentIds.length > 0;
  const { memberships, status } = useBatchMemberships(studentIds, grouping);
  // Only the first read shows a placeholder. Later reads (students added while the results are open) keep what is
  // known on screen, and a failed later read keeps the classes already found instead of falling back to one list.
  const everReady = useRef(false);
  if (status === "ready") everReady.current = true;
  const byClasses = grouping && (status !== "error" || everReady.current);
  const loading = scope.loading || (byClasses && !everReady.current && status !== "ready");

  const { overall, classes: byClass } = useMemo(() => {
    const batchOf = byClasses ? assignBatches(sheets, memberships, classes, checkBatchId) : new Map();
    return buildBoards(sheets, paperMax, nameOf, batchOf, classes);
  }, [sheets, paperMax, nameOf, byClasses, memberships, classes, checkBatchId]);

  const tabbed = byClass.length >= 2;
  const tabs: Board[] = tabbed ? [...byClass, overall] : [];
  const active = tabbed ? tabs.find(t => t.key === picked) ?? tabs[0] : overall;
  // a check taken by one class: say which
  const onlyClass = !tabbed && byClass.length === 1 && byClass[0].key !== NO_CLASS ? byClass[0].label : null;

  const classLabel = tabbed ? (active.key === OVERALL ? null : active.label) : onlyClass;
  const title = (
    <div className="flex items-center gap-3 border-b border-gray-100 px-4 py-3.5 sm:px-5">
      <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-200"><Trophy size={18} /></span>
      <div className="min-w-0 flex-1">
        <h3 id={`${uid}-title`} className="text-[15px] font-extrabold tracking-tight text-gray-900">Leaderboard</h3>
        {loading
          ? <p className="text-xs font-medium text-gray-600">Sorting the results by class…</p>
          : <Summary rows={active.rows} label={tabbed ? active.label : onlyClass} />}
      </div>
      {!loading && active.rows.length > 0 && (
        <button type="button" onClick={() => setSharing(true)} aria-label="Share leaderboard as a picture"
          className="ck-btn ck-btn-secondary min-h-[42px] shrink-0 px-3.5 text-[13px]">
          <Share2 size={15} aria-hidden="true" /><span>Share</span>
        </button>
      )}
    </div>
  );

  if (loading) {
    return (
      <section aria-labelledby={`${uid}-title`} aria-busy="true" className="ck-panel ck-reveal overflow-hidden rounded-2xl">
        {title}
        <div className="space-y-2.5 p-4 sm:p-5" aria-hidden="true">
          {[0, 1, 2].map(i => <div key={i} className="ck-skel h-14" />)}
        </div>
      </section>
    );
  }

  const podium = podiumOf(active.rows);
  const list = podium ? active.rows.filter(r => !podium.includes(r)) : active.rows;
  const anyGrace = active.rows.some(r => (copyTotal(r.s, r.max)?.grace ?? 0) > 0);
  const panelId = `${uid}-panel`;

  return (
    <section aria-labelledby={`${uid}-title`} className="ck-panel ck-reveal overflow-hidden rounded-2xl">
      {title}
      {tabbed && <ClassTabs tabs={tabs} activeKey={active.key} onPick={setPicked} uid={uid} panelId={panelId} />}

      {/* keyed by the tab: switching class replays the podium and the list coming in */}
      <div key={active.key} id={panelId} className="ck-reveal"
        role={tabbed ? "tabpanel" : undefined} aria-labelledby={tabbed ? `${uid}-tab-${tabs.indexOf(active)}` : undefined}>
        {podium && (
          <ol className="ck-podium" aria-label="Top three">
            {podium.map(row => <PodiumCard key={row.s.id} row={row} nameOf={nameOf} onOpen={onOpen} actions={actions} />)}
          </ol>
        )}
        {list.length > 0 && (
          <ol className={`divide-y divide-gray-100 ${podium ? "border-t border-gray-100" : ""}`}>
            {list.map(row => <ListRow key={row.s.id} row={row} nameOf={nameOf} onOpen={onOpen} actions={actions} />)}
          </ol>
        )}
      </div>

      {anyGrace && (
        <p className="border-t border-gray-100 px-4 py-2.5 text-[11.5px] font-medium text-gray-600 sm:px-5">
          Totals include the grace marks you added. Students and parents see only the total.
        </p>
      )}

      {sharing && (
        <Suspense fallback={null}>
          <ShareLeaderboard rows={active.rows} nameOf={nameOf} title={shareTitle} meta={shareMeta} batch={classLabel}
            onClose={() => setSharing(false)} />
        </Suspense>
      )}
    </section>
  );
}

/** "10-B · 12 checked · class average 71%" */
function Summary({ rows, label }: { rows: RankedRow[]; label: string | null }) {
  const avg = averagePct(rows);
  return (
    <p className="line-clamp-2 text-xs font-medium text-gray-600" aria-live="polite">
      {label && <><b className="font-bold text-gray-800">{label}</b> · </>}
      {rows.length} checked{avg != null && ` · class average ${avg}%`}
    </p>
  );
}

/* ── Class tabs: one per class, then "Overall". Arrow keys / Home / End move between them. ── */
function ClassTabs({ tabs, activeKey, onPick, uid, panelId }: {
  tabs: Board[]; activeKey: string; onPick: (key: string) => void; uid: string; panelId: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const go = (i: number) => {
    const n = (i + tabs.length) % tabs.length;
    onPick(tabs[n].key);
    refs.current[n]?.focus();
  };
  return (
    <div role="tablist" aria-label="Leaderboard by class" aria-orientation="horizontal"
      className="flex gap-1.5 overflow-x-auto border-b border-gray-100 px-3 py-2.5 [scrollbar-width:none] sm:px-4 [&::-webkit-scrollbar]:hidden">
      {tabs.map((t, i) => {
        const selected = t.key === activeKey;
        return (
          <React.Fragment key={t.key}>
            {/* the combined ranking is a different kind of tab: set apart from the classes */}
            {i === tabs.length - 1 && <span aria-hidden="true" className="my-2 w-px shrink-0 bg-gray-200" />}
            <button
              ref={el => { refs.current[i] = el; }}
              type="button" role="tab" id={`${uid}-tab-${i}`} aria-selected={selected} aria-controls={panelId}
              tabIndex={selected ? 0 : -1}
              onClick={e => { onPick(t.key); e.currentTarget.scrollIntoView?.({ block: "nearest", inline: "center" }); }}
              onKeyDown={e => {
                const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
                if (to != null) { e.preventDefault(); go(to); }
              }}
              className="ck-tab flex min-h-[40px] shrink-0 items-center gap-2 rounded-xl px-3 text-[13px] font-bold">
              <span className="max-w-[10rem] truncate">{t.label}</span>
              <span className="ck-count">{t.rows.length}</span>
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

/* ── The podium: first place stands tallest, its medal drops in last ── */
function PodiumCard({ row, nameOf, onOpen, actions }: {
  row: RankedRow; nameOf: Props["nameOf"]; onOpen: Props["onOpen"]; actions: Props["actions"];
}) {
  const { s, pct, max, rank, tied } = row;
  const place = placeOf(rank)!;
  const t = copyTotal(s, max);
  const unsure = s.ai_result?.needs_review_count || 0;
  return (
    <li className="ck-pod" data-place={place}>
      <button type="button" onClick={() => onOpen(s.id)} className="ck-pod-card">
        <span className="ck-medal"><span className="ck-medal-sway"><Medal place={place} size={place === 1 ? 62 : 52} /></span></span>
        <span className="mt-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-gray-600">
          <span className="sr-only">{medalName(place)}, </span>{tied ? "Tied " : ""}{placeLabel(rank)}
        </span>
        <span className="mt-1 line-clamp-2 w-full break-words px-1 text-[13px] font-bold leading-[1.25] text-gray-900 sm:text-sm">{nameOf(s)}</span>
        <span className="mt-auto pt-2.5 text-base font-extrabold tabular-nums leading-none text-gray-900"
          title={graceBreakdown(s, max) ?? undefined}>
          {t?.total}{max != null && <span className="text-[11px] font-bold text-gray-500">/{max}</span>}
        </span>
        {pct != null && <span className="mt-1 text-[11px] font-bold tabular-nums text-gray-600">{Math.round(pct)}%</span>}
        {!!t?.grace && <span className="mt-0.5 text-[10.5px] font-bold tabular-nums text-gray-500">+{t.grace} grace</span>}
        {unsure > 0 && <span className="mt-1 text-[10.5px] font-bold text-amber-700">{unsure} to review</span>}
        {resendNote(s) && <span className="mt-1 text-[10.5px] font-bold leading-tight text-amber-800">{resendNote(s)}</span>}
      </button>
      {/* outside the card button (a button can't hold another one). A small round badge on the card's corner, clear
          of the ribbon; it rises with the card on hover (.ck-pod-card:hover + .ck-pod-menu) */}
      <div className="ck-pod-menu absolute -right-1.5 -top-1.5">
        <ActionsMenu label={`Actions for ${nameOf(s)}`} actions={actions(s)} buttonClassName="h-7 w-7 !rounded-full" />
      </div>
    </li>
  );
}

/* ── A ranked student below the podium (or every student, when too many share the top places) ── */
function ListRow({ row, nameOf, onOpen, actions }: {
  row: RankedRow; nameOf: Props["nameOf"]; onOpen: Props["onOpen"]; actions: Props["actions"];
}) {
  const { s, pct, max, rank } = row;
  const place = placeOf(rank);
  const unsure = s.ai_result?.needs_review_count || 0;
  const t = copyTotal(s, max);
  return (
    <li className="relative">
      <button onClick={() => onOpen(s.id)} className="ck-row flex min-h-[68px] w-full items-center gap-3 py-3 pl-3.5 pr-14 text-left sm:pl-5 sm:pr-16">
        {place
          ? <span className="flex h-9 w-9 shrink-0 items-center justify-center"><Medal place={place} size={34} compact /><span className="sr-only">{medalName(place)}, rank {rank}</span></span>
          : <span className="ck-num h-9 w-9 text-sm"><span className="sr-only">Rank </span>{rank}</span>}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-gray-900">{nameOf(s)}</span>
          {resendNote(s) && <span className="mt-0.5 block truncate text-[11px] font-bold text-amber-800">{resendNote(s)}</span>}
          <span className="mt-1.5 flex items-center gap-2">
            <span className="ck-bar h-1.5 max-w-[11rem] flex-1" aria-hidden="true"><span style={{ "--p": Math.min(1, (pct ?? 0) / 100) } as React.CSSProperties} /></span>
            {pct != null && <span className="text-[11px] font-bold tabular-nums text-gray-600">{Math.round(pct)}%</span>}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-base font-extrabold tabular-nums leading-tight text-gray-900"
            title={graceBreakdown(s, max) ?? undefined}>
            {t?.total}{max != null && <span className="text-xs font-bold text-gray-500">/{max}</span>}
          </span>
          <span className={`block text-[11px] font-bold ${unsure ? "text-amber-700" : "text-emerald-700"}`}>
            {unsure ? `${unsure} to review` : "Checked"}{t?.grace ? <span className="text-gray-500"> · +{t.grace} grace</span> : null}
          </span>
        </span>
      </button>
      <div className="absolute right-2 top-1/2 -translate-y-1/2 sm:right-3">
        <ActionsMenu label={`Actions for ${nameOf(s)}`} actions={actions(s)} />
      </div>
    </li>
  );
}
