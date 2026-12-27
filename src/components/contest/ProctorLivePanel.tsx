// src/components/contest/ProctorLivePanel.tsx — the teacher's live view of a running contest.
// Students sorted by what to look at first (more than one face, looking away, device switch, left tab / full screen,
// camera lost, others), then by the most recent alert. Alerts arrive over a private realtime channel; if it is down the
// panel reads the server (events every 3 s, the full table every 30 s) while this page is visible (see src/lib/proctorChannel.ts).
// Mount it to open it, unmount it to close it: the channel and the timer are released on unmount.
// Alerts are signals for the teacher to review, not proof that a student did anything wrong.
import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, X } from "lucide-react";
import { CONTEST_FONT_STACK } from "@/lib/contestFont";
import { avatarColour, initials } from "@/lib/leaderboard";
import { createAppProctorFeed, type ProctorAttempt, type ProctorFeed, type ProctorFeedState, type ProctorMode } from "@/lib/proctorChannel";

const TYPE_LABEL: Record<string, string> = {
  multiple_faces: "More than one face",
  face_away: "Looked away",
  device_switch: "Device switch",
  tab_hidden: "Left the tab",
  fullscreen_exit: "Left full screen",
  camera_lost: "Camera lost",
};
const TYPE_TONE: Record<string, string> = {
  multiple_faces: "bg-red-50 text-red-900 border-red-200",
  face_away: "bg-orange-50 text-orange-900 border-orange-200",
  device_switch: "bg-orange-50 text-orange-900 border-orange-200",
  tab_hidden: "bg-amber-50 text-amber-900 border-amber-200",
  fullscreen_exit: "bg-amber-50 text-amber-900 border-amber-200",
  camera_lost: "bg-gray-100 text-gray-900 border-gray-300",
};
const OTHER_TONE = "bg-gray-50 text-gray-800 border-gray-200";

export function typeLabel(type: string): string {
  return TYPE_LABEL[type] || type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

const MODE_UI: Record<ProctorMode, { dot: string; text: string; label: string }> = {
  live: { dot: "bg-emerald-500 animate-pulse", text: "text-emerald-800", label: "Live" },
  polling: { dot: "bg-amber-500", text: "text-amber-900", label: "Updating every few seconds" },
  paused: { dot: "bg-gray-400", text: "text-gray-700", label: "Paused while this page is hidden" },
};

function clock(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function sortedCounts(counts: Record<string, number>): [string, number][] {
  return Object.entries(counts || {}).filter(([, n]) => n > 0);
}

function Row({ a }: { a: ProctorAttempt }) {
  const name = a.student_name || "Student";
  const chips = sortedCounts(a.counts);
  return (
    <li className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2" data-testid={`proctor-row-${a.attempt_id}`}>
      <span aria-hidden className="w-8 h-8 rounded-full text-xs font-bold flex items-center justify-center shrink-0 text-white" style={{ background: avatarColour(name) }}>{initials(name)}</span>
      <span className="min-w-0 flex-1 basis-40">
        <span className="block text-sm font-bold text-gray-900 truncate">{name}</span>
        <span className="block text-xs text-gray-700">
          {a.status === "in_progress" ? "Writing" : "Finished"}
          {a.last_event_at ? ` · last alert ${clock(a.last_event_at)}` : ""}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        {chips.length === 0 && <span className="text-xs text-gray-600">No alerts</span>}
        {chips.map(([type, n]) => (
          <span key={type} className={`text-xs font-bold px-2 py-0.5 rounded-full border tabular-nums ${TYPE_TONE[type] || OTHER_TONE}`}>
            {typeLabel(type)} · {n}
          </span>
        ))}
      </span>
    </li>
  );
}

export default function ProctorLivePanel({ contestId, startedAt, onClose }: { contestId: string; /** when the contest opened (ISO): right after it the first snapshot is held back */ startedAt?: string | null; onClose?: () => void }) {
  const [state, setState] = useState<ProctorFeedState | null>(null);
  const [feed, setFeed] = useState<ProctorFeed | null>(null);

  useEffect(() => {
    let cancelled = false;
    let f: ProctorFeed | null = null;
    setState(null);
    setFeed(null);
    const opened = startedAt ? Date.parse(startedAt) : NaN;
    createAppProctorFeed(contestId, { contestStartedAt: Number.isNaN(opened) ? null : opened }).then((created) => {
      if (cancelled) return;
      f = created;
      f.subscribe(setState);
      f.start();
      setFeed(f);
    });
    return () => {
      cancelled = true;
      f?.stop();   // closes the channel, the timer and the visibility listener
    };
  }, [contestId]);

  const refresh = useCallback(() => { void feed?.refresh(); }, [feed]);

  const mode = state?.mode ?? "polling";
  const ui = MODE_UI[mode];
  const attempts = state?.attempts ?? [];
  const flagged = attempts.filter((a) => sortedCounts(a.counts).length > 0).length;

  return (
    <section className="rounded-2xl border border-gray-200 bg-[#F4F6FA]" style={{ fontFamily: CONTEST_FONT_STACK }} data-testid="proctor-live-panel" aria-label="Live proctor view">
      <header className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-gray-200 bg-white rounded-t-2xl">
        <div>
          <h2 className="text-base font-bold text-gray-900">Live view</h2>
          <p className={`text-xs font-semibold inline-flex items-center gap-1.5 ${ui.text}`} role="status">
            <span aria-hidden className={`w-2 h-2 rounded-full ${ui.dot}`} /> {ui.label}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={refresh} disabled={!feed} aria-label="Refresh"
            className="min-h-[44px] px-3 rounded-xl border border-gray-300 text-sm font-bold text-gray-800 inline-flex items-center gap-2 bg-white disabled:opacity-50">
            <RefreshCw size={14} /> Refresh
          </button>
          {onClose && (
            <button onClick={onClose} aria-label="Close live view"
              className="h-11 w-11 rounded-xl border border-gray-300 text-gray-800 inline-flex items-center justify-center bg-white"><X size={16} /></button>
          )}
        </div>
      </header>

      <div className="p-4 space-y-3">
        <p className="text-xs text-gray-800 rounded-xl bg-indigo-50 border border-indigo-100 px-3 py-2">
          Alerts are signals for you to review, not proof. A student can look away, lose the connection or switch windows for a
          normal reason. Check the student before you act.
        </p>

        {state?.error && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
            {state.error}{attempts.length ? " Showing the last update." : ""}
          </p>
        )}

        {state?.countsLoading && (
          <p className="text-sm text-gray-800 rounded-xl bg-white border border-gray-200 px-3 py-2 inline-flex items-center gap-2" role="status" data-testid="counts-loading">
            <Loader2 size={14} className="animate-spin" /> Counts loading… Alerts that have come in are listed below.
          </p>
        )}

        {!state?.loaded && !state?.error && (
          <p className="text-sm text-gray-700 inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading…</p>
        )}

        {state?.loaded && attempts.length === 0 && !state.error && !state.countsLoading && (
          <p className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700">No students have started yet. They will appear here.</p>
        )}

        {attempts.length > 0 && (
          <>
            {!state?.countsLoading && <p className="text-xs text-gray-700 tabular-nums">{attempts.length} students · {flagged} with alerts</p>}
            <ul className="space-y-2">
              {attempts.map((a) => <Row key={a.attempt_id} a={a} />)}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
