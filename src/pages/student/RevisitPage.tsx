// /revisit — dedicated student Revisit / Bookmarked Questions page.
// Handles archived/removed questions cleanly using backend snapshots without answer leakage.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowRight, Bookmark, CheckCircle2, Trash2 } from "lucide-react";
import MathText from "@/components/MathText";
import { PracticeLanguageBadge } from "@/components/student/PracticeLanguageControls";
import { DifficultyBadge, EmptyState, ErrorState, PageHeader, StudentLayout, useStudentShell } from "@/components/student/Parts";
import { BTN_PRIMARY_MD, FOCUS_RING } from "@/components/student/ui";
import {
  practiceKeys, practiceSessionHref, togglePracticeBookmark, usePracticeBookmarks, type PracticeLanguage,
} from "@/lib/practiceApi";
import { cn } from "@/lib/utils";

export default function RevisitPage() {
  const { uid } = useStudentShell();
  const qc = useQueryClient();
  const [subject, setSubject] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const bookmarks = usePracticeBookmarks(uid, { subject: subject || null });

  const items = bookmarks.data?.items ?? [];
  const subjects = bookmarks.data?.subjects ?? [];

  const handleRemove = async (questionId: string) => {
    if (!uid) return;
    setBusyId(questionId);
    try {
      await togglePracticeBookmark(questionId);
      void qc.invalidateQueries({ queryKey: practiceKeys.all });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <StudentLayout title="Revisit">
      <PageHeader
        title="Revisit Saved Questions"
        subtitle="Bookmarked questions stay saved across sessions and devices so you can reattempt them anytime."
        right={(
          <Link to="/practice" className={BTN_PRIMARY_MD}>
            Browse Practice <ArrowRight size={14} aria-hidden />
          </Link>
        )}
      />

      {subjects.length > 0 && (
        <div role="group" aria-label="Filter saved by subject" className="mt-5 flex flex-wrap gap-2">
          {["", ...subjects].map((s) => (
            <button
              key={s || "all"}
              type="button"
              aria-pressed={subject === s}
              onClick={() => setSubject(s)}
              className={cn(
                "inline-flex h-9 items-center rounded-full border px-3.5 text-[13px] font-medium transition-colors",
                subject === s
                  ? "border-[#111111] bg-[#111111] text-white"
                  : "border-[#E5E7EB] bg-white text-[#1B1B1B] hover:border-[#9CA3AF]",
                FOCUS_RING,
              )}
            >
              {s || "All subjects"}
            </button>
          ))}
        </div>
      )}

      <div className="mt-5">
        {bookmarks.isPending ? (
          <div aria-hidden className="space-y-3">
            {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-xl border border-[#E5E7EB] bg-white" />)}
          </div>
        ) : bookmarks.isError ? (
          <ErrorState message="Could not load your saved questions." onRetry={() => bookmarks.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Bookmark size={24} aria-hidden />}
            title="Nothing saved to revisit yet"
            body="Tap the bookmark icon on tricky practice questions to save them here for focused revision."
            action={<Link to="/practice" className={BTN_PRIMARY_MD}>Open Practice</Link>}
          />
        ) : (
          <ul className="space-y-3">
            {items.map((item) => {
              const isArchived = Boolean((item as { isArchived?: boolean }).isArchived);
              const isUnknownLang = item.language === "unknown";
              const sessionLang: PracticeLanguage = item.language === "hi" ? "hi" : "en";
              return (
                <li key={item.questionId} className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#F7F8FA] px-2 py-0.5 text-[11.5px] font-semibold text-[#1B1B1B]">
                      Class {item.classGrade} · {item.subject}
                    </span>
                    <span className="text-[12px] font-medium text-[#5D6570]">{item.chapter}</span>
                    <PracticeLanguageBadge lang={item.language} rawLanguage={item.rawLanguage} />
                    <DifficultyBadge level={item.difficulty} />
                    {isArchived && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FFF7E0] px-2 py-0.5 text-[11px] font-semibold text-[#B45309]">
                        <Archive size={11} aria-hidden /> Archived
                      </span>
                    )}
                    {item.isSolved && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F6F1] px-2 py-0.5 text-[11px] font-semibold text-[#047857]">
                        <CheckCircle2 size={11} aria-hidden /> Solved
                      </span>
                    )}
                  </div>
                  <div className="mt-2 line-clamp-3 text-[14px] font-medium text-[#1B1B1B]">
                    <MathText text={item.questionText} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={busyId === item.questionId}
                      onClick={() => void handleRemove(item.questionId)}
                      className={cn(
                        "inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] px-3 text-[12.5px] font-medium text-[#5D6570] hover:border-[#D93F4D] hover:text-[#D93F4D] disabled:opacity-50",
                        FOCUS_RING,
                      )}
                    >
                      <Trash2 size={13} aria-hidden /> Remove
                    </button>
                    {isArchived ? (
                      <span className="text-[12px] font-medium text-[#B45309]">
                        Question was archived or updated — remove to clear.
                      </span>
                    ) : isUnknownLang ? (
                      <span className="text-[12px] font-medium text-[#D93F4D]">
                        Unrecognized language
                      </span>
                    ) : (
                      <Link
                        to={practiceSessionHref({
                          c: item.classGrade,
                          s: item.subject,
                          ch: item.chapter,
                          lang: sessionLang,
                          bookmarked: true,
                        })}
                        className={BTN_PRIMARY_MD}
                      >
                        Reattempt <ArrowRight size={14} aria-hidden />
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </StudentLayout>
  );
}
