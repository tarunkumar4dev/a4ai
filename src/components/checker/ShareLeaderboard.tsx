// src/components/checker/ShareLeaderboard.tsx
// "Share" on the leaderboard: the ranking as a picture (PNG) the teacher can send anywhere. A preview of the picture, how
// many students it shows (top 3 / top 10 / everyone), then Share (the phone's own share sheet: WhatsApp, Instagram,
// Drive…), Save image, or Copy (paste into WhatsApp Web). Where the browser can't share files, the picture itself can
// be pressed and held to save it. Drawn by leaderboardPoster.ts, which loads only when this opens.

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Download, Share2, X } from "lucide-react";
import { toast } from "sonner";
import { useBackToClose } from "@/hooks/useBackToClose";
import { isPublishable } from "./checkerExport";
import { totalText } from "./copyTotal";
import {
  averagePct, defaultScope, pickRows, podiumOf, posterFileName, shareScopes, type RankedRow, type ShareScope,
} from "./leaderboardRanks";
import type { PosterOptions } from "./leaderboardPoster";
import type { CheckSheet } from "./copyCheckerApi";

interface Props {
  /** the ranking being looked at: everyone checked in this class (or overall) */
  rows: RankedRow[];
  /** how to show a student (blind mode masks names) */
  nameOf: (s: CheckSheet) => string;
  /** the name of the check */
  title: string;
  /** "Class 10 · Maths" */
  meta: string;
  /** the class this ranking is of, when the check holds several */
  batch: string | null;
  onClose: () => void;
}

const today = () => new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export default function ShareLeaderboard({ rows: allRows, nameOf, title, meta, batch, onClose }: Props) {
  const rows = useMemo(() => allRows.filter(r => isPublishable(r.s)), [allRows]);
  const scopes = useMemo(() => shareScopes(rows.length), [rows.length]);
  const [scope, setScope] = useState<ShareScope>(() => defaultScope(rows.length));
  const [shot, setShot] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useBackToClose(true, onClose, "ck-share");

  // What the picture says. Kept as a string too: the parent re-renders often, and the picture must only be drawn again
  // when this really changes.
  const options: PosterOptions = useMemo(() => {
    const picked = pickRows(rows, scope);
    const avg = averagePct(rows);
    return {
      title, meta, batch, date: today(),
      // the final total only ("21", never "19+2*"): this picture goes to students and parents
      rows: picked.map(r => ({ rank: r.rank, name: nameOf(r.s), marks: totalText(r.s, r.max) ?? "", max: r.max, pct: r.pct, tied: r.tied })),
      podium: podiumOf(picked)?.length ?? 0,
      chips: [picked.length < rows.length ? `Top ${picked.length} of ${rows.length}` : `${rows.length} checked`,
        ...(avg != null ? [`Class average ${avg}%`] : [])],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, scope, title, meta, batch]);
  const key = JSON.stringify(options);

  useEffect(() => {
    let cancelled = false;
    let url = "";
    setShot(null);
    setError("");
    (async () => {
      try {
        const { renderLeaderboardPoster } = await import("./leaderboardPoster");
        const blob = await renderLeaderboardPoster(JSON.parse(key) as PosterOptions);
        if (cancelled) return;
        const file = new File([blob], posterFileName(title, batch), { type: "image/png" });
        url = URL.createObjectURL(file);
        setShot({ file, url });
      } catch (e) {
        if (!cancelled) setError((e as Error).message || "Couldn't make the picture.");
      }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
    // key stands for the options
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  // Esc closes (this is a dialog over the page)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const canShare = !!shot && !!navigator.canShare?.({ files: [shot.file] });
  const canCopy = !!shot && typeof ClipboardItem !== "undefined" && !!navigator.clipboard?.write;
  const touch = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;

  const share = async () => {
    if (!shot) return;
    try {
      await navigator.share({ files: [shot.file], title: `Leaderboard — ${title}` });
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error("Couldn't share. Use Save image instead.");
    }
  };
  const save = () => {
    if (!shot) return;
    const a = document.createElement("a");
    a.href = shot.url;
    a.download = shot.file.name;
    a.click();
    toast.success("Image saved");
  };
  const copy = async () => {
    if (!shot) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": shot.file })]);
      toast.success("Image copied — paste it in WhatsApp");
    } catch {
      toast.error("Couldn't copy. Use Save image instead.");
    }
  };

  const primary = "ck-btn ck-btn-primary min-h-[52px] w-full rounded-2xl text-sm";
  const secondary = "ck-btn ck-btn-secondary min-h-[48px] w-full rounded-xl text-[13px]";

  return createPortal(
    <div className="ck-overlay ck-blur fixed inset-0 z-[60] flex font-halenoir text-[#1B1B1B] sm:items-center sm:justify-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="share-board-title"
        className="ck-sheet flex h-full w-full flex-col bg-[#F5F6F8] sm:h-auto sm:max-h-[92vh] sm:max-w-lg sm:overflow-hidden sm:rounded-3xl sm:shadow-[0_40px_80px_-30px_rgba(10,14,23,0.6)]"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-gray-200/80 bg-white px-4 py-3" style={{ paddingTop: "max(12px, env(safe-area-inset-top))" }}>
          <div className="min-w-0 flex-1">
            <p id="share-board-title" className="text-[15px] font-extrabold text-gray-900">Share leaderboard</p>
            <p className="truncate text-xs font-medium text-gray-600">As a picture: WhatsApp, Instagram, anywhere.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="ck-icon-btn h-11 w-11"><X size={17} /></button>
        </div>

        {scopes.length > 1 && (
          <div className="border-b border-gray-200/80 bg-white/70 p-4">
            <p className="mb-2 text-[13px] font-semibold text-gray-800">Who is in the picture</p>
            <div className="ck-seg ck-seg--light" role="group" aria-label="Who is in the picture"
              style={{ "--n": scopes.length, "--i": Math.max(0, scopes.findIndex(s => s.id === scope)) } as React.CSSProperties}>
              <span className="ck-seg-ind" aria-hidden="true" />
              {scopes.map(s => (
                <button key={s.id} type="button" onClick={() => setScope(s.id)} aria-pressed={scope === s.id}
                  className="ck-seg-btn min-h-[44px] px-1 text-[13px]">
                  <span className="truncate">{s.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="min-h-[260px] flex-1 overflow-y-auto overscroll-contain p-4" aria-busy={!shot && !error}>
          {error ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-red-700" role="alert">{error}</p>
              <button type="button" onClick={() => setAttempt(n => n + 1)} className="mt-3 text-sm font-bold text-gray-900 underline">Try again</button>
            </div>
          ) : !shot ? (
            <div className="mx-auto w-full max-w-sm space-y-3" aria-label="Preparing the picture">
              <div className="ck-skel h-24 rounded-2xl" /><div className="ck-skel h-64 rounded-2xl" />
              <p className="sr-only">Preparing the picture…</p>
            </div>
          ) : (
            <>
              <img src={shot.url} alt={`Leaderboard picture: ${title}`} draggable={false}
                className="mx-auto block w-full max-w-sm rounded-2xl bg-white shadow-[0_10px_30px_-18px_rgba(17,24,39,0.5)] ring-1 ring-black/5" />
              {!canShare && touch && <p className="mt-3 text-center text-xs font-medium text-gray-600">Press and hold the picture to save or share it.</p>}
            </>
          )}
        </div>

        <div className="ck-dock space-y-2 p-3" style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
          {canShare ? (
            <button type="button" onClick={share} className={primary}><Share2 size={17} aria-hidden="true" /> Share</button>
          ) : (
            <button type="button" onClick={save} disabled={!shot} className={primary}><Download size={17} aria-hidden="true" /> Save image</button>
          )}
          {(canShare || canCopy) && (
            <div className={`grid gap-2 ${canShare && canCopy ? "grid-cols-2" : "grid-cols-1"}`}>
              {canShare && <button type="button" onClick={save} className={secondary}><Download size={15} aria-hidden="true" /> Save image</button>}
              {canCopy && <button type="button" onClick={copy} className={secondary}><Copy size={15} aria-hidden="true" /> Copy image</button>}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
