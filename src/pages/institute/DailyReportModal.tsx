// src/pages/institute/DailyReportModal.tsx — admin: one day's classes as a shareable poster (PNG).

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, RefreshCw, Share2, X } from "lucide-react";
import { useAuth } from "@/providers/AuthProvider";
import { localToday } from "@/lib/dailyReport";
import { loadDailyReport } from "@/lib/dailyReportData";
import { longDate, renderDailyPoster, type NamesMode } from "@/lib/dailyReportPoster";
import { toast } from "@/pages/institute/instituteToast";

const MODES: { id: NamesMode; label: string }[] = [
  { id: "absent", label: "Absent names" },
  { id: "all", label: "Present + absent" },
  { id: "none", label: "Counts only" },
];

interface Props { instituteId: string; instituteName: string; onClose: () => void }

export default function DailyReportModal({ instituteId, instituteName, onClose }: Props) {
  const { user } = useAuth();
  const [date, setDate] = useState(() => localToday());
  const [names, setNames] = useState<NamesMode>("absent");
  const [showPending, setShowPending] = useState(false);
  const [pages, setPages] = useState<{ file: File; url: string }[]>([]);
  const [drawError, setDrawError] = useState("");

  const report = useQuery({
    queryKey: ["institute", instituteId, "daily-report", user?.id, date],
    queryFn: () => loadDailyReport(instituteId, date),
    enabled: !!date,
    staleTime: 0,
  });

  useEffect(() => {
    let cancelled = false;
    let urls: string[] = [];
    setPages([]);
    setDrawError("");
    if (!report.data) return;
    renderDailyPoster(report.data, { institute: instituteName, date, names, showPending })
      .then((blobs) => {
        if (cancelled) return;
        const next = blobs.map((blob, i) => {
          const suffix = blobs.length > 1 ? `_${i + 1}` : "";
          const file = new File([blob], `Attendance_${date}${suffix}.png`, { type: "image/png" });
          return { file, url: URL.createObjectURL(file) };
        });
        urls = next.map((p) => p.url);
        setPages(next);
      })
      .catch((e: Error) => !cancelled && setDrawError(e.message));
    return () => { cancelled = true; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [report.data, instituteName, date, names, showPending]);

  const files = useMemo(() => pages.map((p) => p.file), [pages]);
  const canShare = files.length > 0 && !!navigator.canShare?.({ files });

  const download = () => {
    pages.forEach((p) => {
      const a = document.createElement("a");
      a.href = p.url;
      a.download = p.file.name;
      a.click();
    });
    toast.success(pages.length > 1 ? `${pages.length} images saved` : "Image saved");
  };

  const share = async () => {
    try {
      await navigator.share({ files, title: `Attendance — ${longDate(date)}` });
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error("Couldn't share. Use Save image instead.");
    }
  };

  const error = (report.error as Error | null)?.message || drawError;
  const empty = report.data && !report.data.classes.length && !(showPending && report.data.pending.length);

  return (
    <div className="fixed inset-0 z-[300] bg-slate-900/50 flex items-end sm:items-center justify-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Daily attendance report" onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-2xl max-h-[92dvh] rounded-t-2xl sm:rounded-2xl flex flex-col">
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-slate-100">
          <h3 className="text-[16px] font-bold text-slate-800">Daily attendance report</h3>
          <button onClick={onClose} aria-label="Close" className="p-2 -mr-2 text-slate-500 hover:text-slate-800"><X className="w-5 h-5" /></button>
        </div>

        <div className="px-4 sm:px-5 py-3 space-y-3 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-[12px] font-bold text-slate-600 flex items-center gap-2">
              Date
              <input type="date" value={date} max={localToday()} onChange={(e) => e.target.value && setDate(e.target.value)}
                className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-800 bg-white" />
            </label>
            <div className="flex rounded-lg border border-slate-200 p-0.5" role="group" aria-label="Student names on the image">
              {MODES.map((m) => (
                <button key={m.id} onClick={() => setNames(m.id)} aria-pressed={names === m.id}
                  className={`px-2.5 py-1.5 rounded-md text-[12px] font-bold ${names === m.id ? "bg-slate-900 text-white" : "text-slate-600"}`}>
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 text-[12px] font-medium text-slate-600">
            <input type="checkbox" checked={showPending} onChange={(e) => setShowPending(e.target.checked)} />
            Also list assigned batches with no attendance saved{report.data ? ` (${report.data.pending.length})` : ""}
          </label>
        </div>

        <div className="flex-1 overflow-y-auto bg-slate-100 p-3 sm:p-4 min-h-[240px]">
          {error ? (
            <div className="text-center py-10">
              <p className="text-sm font-medium text-red-700">{error}</p>
              <button onClick={() => report.refetch()} className="mt-3 text-sm font-bold text-slate-800 underline">Try again</button>
            </div>
          ) : !pages.length || report.isFetching ? (
            <p className="text-center py-10 text-sm font-medium text-slate-600">Preparing report…</p>
          ) : (
            <div className="space-y-3">
              {empty && <p className="text-center text-sm font-bold text-amber-700">No attendance was saved on this date.</p>}
              {pages.map((p, i) => <img key={p.url} src={p.url} alt={`Attendance report, page ${i + 1}`} className="w-full rounded-lg shadow" />)}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 px-4 sm:px-5 py-3 border-t border-slate-100">
          <button onClick={() => report.refetch()} disabled={report.isFetching} aria-label="Refresh"
            className="p-2.5 rounded-xl border border-slate-200 text-slate-600 disabled:opacity-50">
            <RefreshCw className="w-4 h-4" />
          </button>
          <div className="flex-1" />
          {canShare && (
            <button onClick={share} disabled={!!empty || report.isFetching}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 text-[13px] font-bold text-slate-800 disabled:opacity-50">
              <Share2 className="w-4 h-4" /> Share
            </button>
          )}
          <button onClick={download} disabled={!pages.length || !!empty || report.isFetching}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-[13px] font-bold disabled:opacity-50">
            <Download className="w-4 h-4" /> Save image
          </button>
        </div>
      </div>
    </div>
  );
}
