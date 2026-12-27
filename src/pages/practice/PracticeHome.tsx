// /practice — NCERT practice discovery: class → subject (live question counts) → chapter (search, question type,
// difficulty, progress) → session, plus Saved Questions & Practice History tabs.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight, Bookmark, BookOpenCheck, CheckCircle2, Flame, History, Info, ListChecks, RotateCcw, Search, Trash2,
} from "lucide-react";
import { GoldCoin } from "@/components/student/GoldCoin";
import { BadgeTierPill } from "@/components/student/AchievementBadge";
import {
  DIFFICULTY_OPTIONS, PRACTICE_CLASSES, SUBJECTS_BY_CLASS, hasQuestions, normalizePracticeLanguage, practiceKeys, practiceSessionHref,
  setMyPracticeClass, togglePracticeBookmark, typeLabel, useChapterStats, usePracticeBookmarks, usePracticeHistory,
  useServerPracticeSummary, useStreakCalendar, type BookmarkLanguage, type ChapterStat, type PracticeLanguage,
} from "@/lib/practiceApi";
import { PracticeLanguageBadge, PracticeLanguageToggle } from "@/components/student/PracticeLanguageControls";
import { chapterMarks, setPracticeClass, subjectMarks, summarize, usePracticeProgress } from "@/lib/practiceProgress";
import { NET_ERROR_TEXT, NetError } from "@/lib/net";
import { HeroBanner, EYEBROW, ON_DARK_BTN } from "@/components/student/Banner";
import { DifficultyBadge, EmptyState, ErrorState, SectionHeader, SideCard, StudentLayout, useStudentShell } from "@/components/student/Parts";
import { SubjectTile } from "@/components/student/subjectStyle";
import { ClassPicker } from "@/components/student/ClassPicker";
import { BTN_PRIMARY_MD, BTN_SECONDARY_MD, FOCUS_RING } from "@/components/student/ui";
import { cn } from "@/lib/utils";

const sessionHref = practiceSessionHref;
type PracticeTab = "browse" | "saved" | "history";

function SubjectCard({ cls, subject, lang, selected, onSelect, marked, serverSolved }: {
  cls: string; subject: string; lang: PracticeLanguage; selected: boolean; onSelect: () => void; marked: number; serverSolved: number;
}) {
  const stats = useChapterStats(cls, subject, lang);
  const total = stats.data?.reduce((a, c) => a + c.total, 0);
  const solvedSum = stats.data?.reduce((a, c) => a + (c.solvedCount ?? 0), 0) ?? 0;
  const doneCount = Math.max(solvedSum, serverSolved);
  const hasZero = !stats.isPending && !stats.isError && (total ?? 0) === 0;
  return (
    <button type="button" onClick={onSelect} aria-pressed={selected} disabled={hasZero && !selected}
      className={cn("flex w-full items-center gap-3 rounded-xl border bg-white p-4 text-left transition-[border-color,box-shadow]",
        hasZero && !selected
          ? "cursor-not-allowed border-[#E5E7EB] bg-[#FAFAFB] opacity-65"
          : selected ? "border-[#14243A] shadow-[0_0_0_1px_#14243A]" : "border-[#E5E7EB] hover:border-[#CBD0D7] hover:shadow-[0_2px_10px_rgba(20,36,58,0.06)]",
        FOCUS_RING)}>
      <SubjectTile subject={subject} size={48} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-halenoir text-[15px] font-bold text-[#1B1B1B]">{subject}</span>
        <span className="mt-0.5 block text-[12.5px] tabular-nums text-[#5D6570]">
          {stats.isPending ? <span className="inline-block h-3 w-24 rounded bg-[#EEF0F3] align-middle" aria-label="Loading count" />
            : stats.isError ? "Count unavailable"
            : hasZero
              ? (lang === "hi" ? "No Hindi questions yet" : "0 questions · 0 chapters")
              : `${(total ?? 0).toLocaleString("en-IN")} questions · ${stats.data?.length ?? 0} chapter${stats.data?.length === 1 ? "" : "s"}`}
        </span>
        {doneCount > 0 ? (
          <span className="mt-1 block text-[11.5px] font-semibold text-[#0E6B43]">{doneCount} solved</span>
        ) : marked > 0 ? (
          <span className="mt-1 block text-[11.5px] font-semibold text-[#0E6B43]">{marked} marked on this device</span>
        ) : null}
      </span>
      <ArrowRight size={16} aria-hidden className="shrink-0 text-[#5D6570]" />
    </button>
  );
}

function ChapterCard({ cls, subject, c, type, diff, lang, got, review }: {
  cls: string; subject: string; c: ChapterStat; type: string | null; diff: string | null; lang: PracticeLanguage; got: number; review: number;
}) {
  let count = c.total;
  if (type) count = c.types.find((t) => t.name === type)?.count ?? 0;
  else if (diff && c.difficulties?.length) count = c.difficulties.find((d) => d.name === diff)?.count ?? 0;

  const solved = c.solvedCount ?? 0;
  const progressed = Math.max(solved, got + review);
  const pct = c.total ? Math.min(100, Math.round((progressed / c.total) * 100)) : 0;

  const statusText = solved > 0
    ? `${solved} solved${review > 0 ? ` · ${review} to review` : ""}`
    : got + review > 0
      ? `${got} got it · ${review} to review`
      : "Not started";

  return (
    <li className="list-none">
      <article className="flex h-full flex-col rounded-xl border border-[#E5E7EB] bg-white p-4 hover:border-[#CBD0D7]">
        <div className="flex items-start gap-3">
          <span className="grid h-9 min-w-[36px] place-items-center rounded-lg bg-[#F5F6F8] px-2 font-halenoir text-[13px] font-extrabold tabular-nums text-[#14243A]">
            {c.chapterNo ?? "•"}
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 font-halenoir text-[15px] font-bold leading-snug text-[#1B1B1B]" title={c.chapter}>{c.chapter}</h3>
            <p className="mt-0.5 text-[12.5px] tabular-nums text-[#5D6570]">
              {count} {type ? typeLabel(type).toLowerCase() : diff ? `${diff} questions` : "questions"}
              {c.types.length > 0 && !type && ` · ${c.types.slice(0, 3).map((t) => typeLabel(t.name)).join(", ")}`}
            </p>
          </div>
        </div>
        <div className="mt-3">
          <div className="flex items-center justify-between text-[11.5px] text-[#5D6570]">
            <span>{statusText}</span>
            <span className="tabular-nums">{pct}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#EEF0F3]" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
            aria-label={`${c.chapter}: ${pct}% completed`}>
            <div className="h-full rounded-full bg-[#168B59]" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          {(c.bookmarkedCount ?? 0) > 0 ? (
            <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#5D6570]">
              <Bookmark size={12} aria-hidden className="text-[#7A5200]" /> {c.bookmarkedCount} saved
            </span>
          ) : <span />}
          <Link to={sessionHref({ c: cls, s: subject, ch: c.chapter, type, diff, lang })} aria-label={`${progressed > 0 ? "Continue" : "Practise"}: ${c.chapter}`}
            className={cn(count === 0 && "pointer-events-none opacity-50", progressed > 0 ? BTN_SECONDARY_MD : BTN_PRIMARY_MD)}>
            {progressed > 0 ? "Continue" : "Practise"}
          </Link>
        </div>
      </article>
    </li>
  );
}

export default function PracticeHome() {
  const qc = useQueryClient();
  const { uid } = useStudentShell();
  const store = usePracticeProgress(uid);
  const [params, setParams] = useSearchParams();
  const usable = PRACTICE_CLASSES.filter(hasQuestions);
  const pick = (c: string | null) => (c && hasQuestions(c) ? c : null);
  const cls = pick(params.get("class")) ?? pick(store.cls) ?? "10";
  const subjects = SUBJECTS_BY_CLASS[cls] ?? [];
  const subjectParam = params.get("subject");
  const subject = subjects.find((s) => s.toLowerCase() === (subjectParam || "").toLowerCase()) ?? null;
  const type = params.get("type") || null;
  const diff = params.get("diff") || null;
  const lang = normalizePracticeLanguage(params.get("lang"));
  const rawTab = params.get("tab");
  const tab: PracticeTab = rawTab === "saved" ? "saved" : rawTab === "history" ? "history" : "browse";

  const [query, setQuery] = useState("");
  const [bmSubject, setBmSubject] = useState<string>("");
  const [bmLang, setBmLang] = useState<"" | BookmarkLanguage>("");
  const [histStatus, setHistStatus] = useState<string>("");
  const [histSubject, setHistSubject] = useState<string>("");
  const [histDays, setHistDays] = useState<number | null>(null);
  const [busyBookmarkId, setBusyBookmarkId] = useState<string | null>(null);

  const chaptersRef = useRef<HTMLDivElement | null>(null);
  const scrollToChapters = useRef(false);

  const stats = useChapterStats(cls, subject, lang);
  const serverSummary = useServerPracticeSummary(uid);
  const streakCal = useStreakCalendar(uid, 90);
  const bookmarks = usePracticeBookmarks(uid, { cls: null, subject: bmSubject || null, enabled: tab === "saved" });
  const history = usePracticeHistory(uid, {
    status: histStatus || null,
    subject: histSubject || null,
    days: histDays,
    enabled: tab === "history",
  });

  const localSummary = useMemo(() => summarize(store), [store]);
  const lastLocal = store.last;
  const lastServer = serverSummary.data?.lastSession ?? null;

  const continueLang: PracticeLanguage = lastServer
    ? (lastServer.language ?? "en")
    : (lastLocal?.lang ?? "en");

  const continueHref = lastServer
    ? sessionHref({
        c: lastServer.classGrade,
        s: lastServer.subject,
        ch: lastServer.chapter,
        type: lastServer.questionType,
        diff: lastServer.difficulty,
        lang: lastServer.language ?? "en",
        page: lastServer.currentPage,
        q: lastServer.currentIndex,
        sessionId: lastServer.id,
      })
    : lastLocal
      ? sessionHref({ c: lastLocal.c, s: lastLocal.s, ch: lastLocal.ch, type: lastLocal.type, lang: lastLocal.lang ?? "en", page: lastLocal.page, q: lastLocal.q })
      : null;

  const continueTitle = lastServer?.chapter ?? lastLocal?.ch ?? null;
  const continueMeta = lastServer
    ? `Class ${lastServer.classGrade} · ${lastServer.subject} · ${lastServer.attemptedCount}/${Math.max(1, lastServer.totalQuestions)} answered`
    : lastLocal
      ? `Class ${lastLocal.c} · ${lastLocal.s} · set ${lastLocal.page + 1}`
      : null;

  const update = (next: Record<string, string | null>, push = true) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    setParams(p, { replace: !push });
  };

  const setTab = (nextTab: PracticeTab) => update({ tab: nextTab === "browse" ? null : nextTab }, false);
  const chooseClass = (c: string) => {
    setPracticeClass(uid, c);
    void setMyPracticeClass(c);
    setQuery("");
    update({ class: c, subject: null, type: null, diff: null, tab: null });
  };
  const chooseSubject = (s: string) => {
    scrollToChapters.current = true;
    setQuery("");
    update({ subject: s, type: null, diff: null, tab: null });
  };

  useEffect(() => {
    if (!subject || !scrollToChapters.current || tab !== "browse") return;
    scrollToChapters.current = false;
    chaptersRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
  }, [subject, tab]);

  const types = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of stats.data ?? []) for (const t of c.types) m.set(t.name, (m.get(t.name) ?? 0) + t.count);
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [stats.data]);

  const q = query.trim().toLowerCase();
  const chapters = (stats.data ?? []).filter((c) =>
    (!q || c.chapter.toLowerCase().includes(q)) &&
    (!type || c.types.some((t) => t.name === type)) &&
    (!diff || !c.difficulties || c.difficulties.length === 0 || c.difficulties.some((d) => d.name === diff))
  );
  const statsError = stats.error instanceof NetError ? stats.error.message : stats.error ? NET_ERROR_TEXT.server : null;

  const handleRemoveBookmark = async (questionId: string) => {
    setBusyBookmarkId(questionId);
    try {
      await togglePracticeBookmark(questionId);
      await qc.invalidateQueries({ queryKey: practiceKeys.all });
    } catch {
      // Keep UI quiet on transient failure
    } finally {
      setBusyBookmarkId(null);
    }
  };

  const sv = serverSummary.data;
  const solvedCount = sv ? sv.solvedTotal : localSummary.got;
  const todayCount = sv ? Math.max(sv.today, localSummary.today) : localSummary.today;
  const streakCount = streakCal.data?.current_streak ?? sv?.streak ?? 0;

  const sidebar = (
    <>
      {continueHref && continueTitle && (
        <SideCard title="Continue practice" icon={<RotateCcw size={16} aria-hidden />} labelledBy="continue-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-semibold text-[#1B1B1B]">{continueTitle}</p>
            <PracticeLanguageBadge lang={continueLang} />
          </div>
          {continueMeta && <p className="mt-0.5 text-[12.5px] text-[#5D6570]">{continueMeta}</p>}
          <Link to={continueHref} className={cn(BTN_PRIMARY_MD, "mt-3 w-full")}>
            Continue <ArrowRight size={14} aria-hidden />
          </Link>
        </SideCard>
      )}
      <SideCard title="Your practice" icon={<ListChecks size={16} aria-hidden />} labelledBy="yours-title">
        <dl className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-[#F5F6F8] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#5D6570]">Today</dt>
            <dd className="font-halenoir text-[18px] font-extrabold tabular-nums text-[#1B1B1B]">{todayCount}</dd>
          </div>
          <div className="rounded-lg bg-[#F5F6F8] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#5D6570]">Solved</dt>
            <dd className="font-halenoir text-[18px] font-extrabold tabular-nums text-[#0E6B43]">{solvedCount}</dd>
          </div>
          <div className="rounded-lg bg-[#F5F6F8] px-2 py-2">
            <dt className="text-[11px] font-medium text-[#5D6570]">Streak</dt>
            <dd className="inline-flex items-center gap-0.5 font-halenoir text-[18px] font-extrabold tabular-nums text-[#C2410C]">
              {streakCount > 0 && <Flame size={14} aria-hidden className="text-[#EA580C]" />}
              {streakCount}d
            </dd>
          </div>
        </dl>
        {sv && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#5D6570]">
            <span>{sv.accuracy != null ? `${sv.accuracy}% accuracy` : "Start answering to track accuracy"}</span>
            <Link to="/rewards" className="inline-flex items-center gap-1 font-semibold text-[#854D0E] hover:underline">
              <GoldCoin size="xs" /> +{sv.practiceCoins} coins
            </Link>
          </div>
        )}
        {sv?.highestBadgeTier && (
          <div className="mt-2 flex items-center justify-between border-t border-[#E5E7EB]/70 pt-2">
            <span className="text-[11.5px] text-[#5D6570]">Highest badge</span>
            <BadgeTierPill tier={sv.highestBadgeTier} />
          </div>
        )}
        <p className="mt-2 text-[11.5px] text-[#5D6570]">
          {sv ? "Synced to your account · Solve 1 verified Q daily for streak." : "Marked progress saved on this device."}
        </p>
      </SideCard>
      <SideCard title="How coins work in Practice" icon={<Info size={16} aria-hidden />} labelledBy="how-title">
        <ul className="space-y-2 text-[12.5px] leading-relaxed text-[#5D6570]">
          <li><b className="text-[#1B1B1B]">+1 coin</b> when you solve a verifiable NCERT question correctly without revealing the answer first.</li>
          <li><b className="text-[#1B1B1B]">No duplicate coins</b> for reattempts, wrong answers, or skipped questions.</li>
          <li>Self-study long questions can be marked <b className="text-[#1B1B1B]">"I got it"</b> or <b className="text-[#1B1B1B]">"Review later"</b>.</li>
        </ul>
      </SideCard>
    </>
  );

  return (
    <StudentLayout title="Practice" sidebar={sidebar}>
      <HeroBanner tone="emerald" labelledBy="practice-hero"
        aside={(
          <div className="flex flex-wrap gap-2">
            {continueHref && (
              <Link to={continueHref} className={ON_DARK_BTN}>
                Continue practice <ArrowRight size={14} aria-hidden />
              </Link>
            )}
            <a href="#subjects" onClick={() => tab !== "browse" && setTab("browse")}
              className="inline-flex h-10 items-center rounded-lg border border-white/60 px-4 text-[13px] font-semibold text-white hover:bg-white/10 outline-none focus-visible:ring-2 focus-visible:ring-white">
              {continueHref ? "Choose a chapter" : "Start practising"}
            </a>
          </div>
        )}>
        <span className={cn(EYEBROW, "bg-white/15 text-white")}><BookOpenCheck size={12} aria-hidden /> NCERT practice</span>
        <h1 id="practice-hero" className="mt-2.5 font-halenoir text-[26px] font-extrabold leading-tight md:text-[32px]">Practice. Improve. Master.</h1>
        <p className="mt-1.5 max-w-[52ch] text-[14px] text-white">Build confidence with chapter-wise NCERT questions — exercises, in-text questions, and verified coin rewards.</p>
      </HeroBanner>

      {/* Navigation tabs */}
      <div role="tablist" aria-label="Practice sections" className="mt-6 flex flex-wrap gap-2 border-b border-[#E5E7EB] pb-3">
        {[
          { id: "browse" as const, label: "Browse Chapters", icon: BookOpenCheck },
          { id: "saved" as const, label: `Saved Questions${sv?.bookmarksCount ? ` (${sv.bookmarksCount})` : ""}`, icon: Bookmark },
          { id: "history" as const, label: "Practice History", icon: History },
        ].map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button key={id} type="button" role="tab" aria-selected={active} onClick={() => setTab(id)}
              className={cn(
                "inline-flex h-10 items-center gap-2 rounded-lg border px-3.5 text-[13.5px] font-semibold transition-colors",
                active
                  ? "border-[#14243A] bg-[#14243A] text-white"
                  : "border-[#E5E7EB] bg-white text-[#1B1B1B] hover:border-[#CBD0D7]",
                FOCUS_RING,
              )}>
              <Icon size={15} aria-hidden />
              {label}
            </button>
          );
        })}
      </div>

      {tab === "browse" && (
        <>
          <div className="mt-6 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-halenoir text-[17px] font-bold text-[#1B1B1B]">Choose your class</h2>
              {usable.length < PRACTICE_CLASSES.length && <p className="mt-0.5 text-[13px] text-[#5D6570]">Class 8 has no questions in our bank yet.</p>}
            </div>
            <PracticeLanguageToggle
              value={lang}
              onChange={(nextLang) => update({ lang: nextLang === "hi" ? "hi" : null }, false)}
            />
          </div>
          <div className="mt-3"><ClassPicker classes={PRACTICE_CLASSES} value={cls} onChange={chooseClass} usable={hasQuestions} unusableTitle="No questions for this class yet" /></div>
          {lang === "hi" && (
            <p className="mt-2.5 text-[12.5px] text-[#1D4F99]">
              Showing chapters with Hindi questions. Standard NCERT chapters without Hindi versions appear only in English.
            </p>
          )}

          <section id="subjects" aria-labelledby="subjects-title" className="mt-7 scroll-mt-20">
            <SectionHeader id="subjects-title" title={`Class ${cls} subjects`} count={subjects.length} dot="#168B59" />
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {subjects.map((s) => {
                const svSubj = sv?.bySubject.find((x) => x.subject.toLowerCase() === s.toLowerCase());
                return (
                  <li key={s} className="list-none">
                    <SubjectCard cls={cls} subject={s} lang={lang} selected={s === subject} onSelect={() => chooseSubject(s)}
                      marked={subjectMarks(store, cls, s)} serverSolved={svSubj?.solved ?? 0} />
                  </li>
                );
              })}
            </ul>
          </section>

          <div ref={chaptersRef} className="scroll-mt-20">
            {subject ? (
              <section aria-labelledby="chapters-title" className="mt-8">
                <SectionHeader id="chapters-title" title={`${subject} chapters`} count={stats.data ? chapters.length : undefined} dot="#14243A" />
                <div className="flex flex-col gap-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="relative sm:w-72">
                      <label htmlFor="chapter-search" className="sr-only">Search chapters</label>
                      <Search size={15} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5D6570]" />
                      <input id="chapter-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search chapters" maxLength={60}
                        className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-[#F5F6F8] pl-9 pr-3 text-[14px] text-[#1B1B1B] placeholder:text-[#6B7280] outline-none focus:border-[#246BCE] focus:bg-white focus:ring-2 focus:ring-[#246BCE]/20" />
                    </div>
                    <div role="group" aria-label="Difficulty" className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
                      {DIFFICULTY_OPTIONS.map((opt) => {
                        const on = (diff ?? "all") === opt.id;
                        return (
                          <button key={opt.id} type="button" aria-pressed={on}
                            onClick={() => update({ diff: opt.id === "all" ? null : opt.id }, false)}
                            className={cn("inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-[13px] font-medium",
                              on ? "border-[#0E6B43] bg-[#0E6B43] text-white" : "border-[#E5E7EB] bg-white text-[#1B1B1B] hover:border-[#9CA3AF]", FOCUS_RING)}>
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {types.length > 1 && (
                    <div role="group" aria-label="Question type" className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
                      {[["", "All types"] as const, ...types.slice(0, 6).map(([t]) => [t, typeLabel(t)] as const)].map(([t, label]) => {
                        const on = (type ?? "") === t;
                        return (
                          <button key={t || "all"} type="button" aria-pressed={on} onClick={() => update({ type: t || null }, false)}
                            className={cn("inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-[13px] font-medium",
                              on ? "border-[#14243A] bg-[#14243A] text-white" : "border-[#E5E7EB] bg-white text-[#1B1B1B] hover:border-[#9CA3AF]", FOCUS_RING)}>
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="mt-4">
                  {stats.isPending ? (
                    <ul aria-hidden className="grid gap-3 md:grid-cols-2">
                      {[0, 1, 2, 3].map((i) => <li key={i} className="h-[154px] list-none rounded-xl border border-[#E5E7EB] bg-white" />)}
                    </ul>
                  ) : statsError ? (
                    <ErrorState message={statsError} onRetry={() => stats.refetch()} />
                  ) : (stats.data?.length ?? 0) === 0 ? (
                    lang === "hi" ? (
                      <EmptyState
                        icon={<Info size={24} aria-hidden />}
                        title={`No Hindi questions available for ${subject} yet`}
                        body={`Only selected CBSE PYQ chapters currently have Hindi questions for Class ${cls} ${subject}. Your language selection stays Hindi until you switch.`}
                        action={
                          <button type="button" onClick={() => update({ lang: null }, false)} className={BTN_PRIMARY_MD}>
                            Switch to English
                          </button>
                        }
                      />
                    ) : (
                      <EmptyState icon={<Info size={24} aria-hidden />} title={`No questions available for ${subject} yet`} />
                    )
                  ) : chapters.length === 0 ? (
                    <EmptyState icon={<Search size={24} aria-hidden />} title={q ? `No chapters match "${query.trim()}"` : "No chapters match these filters"}
                      action={(q || type || diff) ? (
                        <button type="button" onClick={() => { setQuery(""); update({ type: null, diff: null }, false); }} className={BTN_PRIMARY_MD}>
                          Clear filters
                        </button>
                      ) : undefined} />
                  ) : (
                    <ul className="grid gap-3 md:grid-cols-2">
                      {chapters.map((c) => {
                        const m = chapterMarks(store, cls, subject, c.chapter);
                        return <ChapterCard key={c.chapter} cls={cls} subject={subject} c={c} type={type} diff={diff} lang={lang} got={m.got} review={m.review} />;
                      })}
                    </ul>
                  )}
                </div>
              </section>
            ) : (
              <EmptyState className="mt-8" icon={<CheckCircle2 size={24} aria-hidden />} title="Pick a subject to see its chapters"
                body="Every chapter shows how many questions it has and how far you've got." />
            )}
          </div>
        </>
      )}

      {tab === "saved" && (() => {
        const allBookmarks = bookmarks.data?.items ?? [];
        const hasEnBm = allBookmarks.some((b) => b.language === "en" || b.language === "legacy");
        const hasHiBm = allBookmarks.some((b) => b.language === "hi");
        const hasUnknownBm = allBookmarks.some((b) => b.language === "unknown");
        const showLangFilter = (hasEnBm && hasHiBm) || hasHiBm || hasUnknownBm;
        const filteredBookmarks = allBookmarks.filter((item) => {
          if (!bmLang) return true;
          if (bmLang === "en") return item.language === "en" || item.language === "legacy";
          return item.language === bmLang;
        });
        return (
        <section aria-labelledby="saved-title" className="mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SectionHeader id="saved-title" title="Saved questions" count={bookmarks.data?.total} dot="#7A5200" />
            <div className="flex flex-wrap items-center gap-2">
              {showLangFilter && (
                <div role="group" aria-label="Filter saved by language" className="flex flex-wrap gap-1.5">
                  {([
                    ["", "All languages"],
                    ...(hasEnBm ? [["en", "English"] as const] : []),
                    ...(hasHiBm ? [["hi", "Hindi"] as const] : []),
                    ...(hasUnknownBm ? [["unknown", "Unsupported"] as const] : []),
                  ] as const).map(([val, label]) => (
                    <button key={val || "all-lang"} type="button" aria-pressed={bmLang === val} onClick={() => setBmLang(val)}
                      className={cn("inline-flex h-8 items-center rounded-full border px-3 text-[12.5px] font-medium",
                        bmLang === val ? "border-[#1D4F99] bg-[#EEF4FD] text-[#1D4F99]" : "border-[#E5E7EB] bg-white text-[#1B1B1B]", FOCUS_RING)}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {(bookmarks.data?.subjects?.length ?? 0) > 0 && (
                <div className="flex flex-wrap gap-2">
                  {["", ...(bookmarks.data?.subjects ?? [])].map((s) => (
                    <button key={s || "all"} type="button" aria-pressed={bmSubject === s} onClick={() => setBmSubject(s)}
                      className={cn("inline-flex h-8 items-center rounded-full border px-3 text-[12.5px] font-medium",
                        bmSubject === s ? "border-[#14243A] bg-[#14243A] text-white" : "border-[#E5E7EB] bg-white text-[#1B1B1B]", FOCUS_RING)}>
                      {s || "All subjects"}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
          {bookmarks.isPending ? (
            <div aria-hidden className="mt-4 space-y-3">
              {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-xl border border-[#E5E7EB] bg-white" />)}
            </div>
          ) : bookmarks.isError ? (
            <ErrorState message="Could not load saved questions." onRetry={() => bookmarks.refetch()} />
          ) : filteredBookmarks.length === 0 ? (
            <EmptyState icon={<Bookmark size={24} aria-hidden />} title={allBookmarks.length > 0 ? "No saved questions match this filter" : "No saved questions yet"}
              body={allBookmarks.length > 0
                ? "Switch language filter to see your other saved questions."
                : "Bookmark tricky NCERT questions during a practice session to revisit them quickly here."}
              action={allBookmarks.length > 0
                ? <button type="button" onClick={() => { setBmLang(""); setBmSubject(""); }} className={BTN_PRIMARY_MD}>Show all saved</button>
                : <button type="button" onClick={() => setTab("browse")} className={BTN_PRIMARY_MD}>Browse chapters</button>} />
          ) : (
            <ul className="mt-4 space-y-3">
              {filteredBookmarks.map((item) => {
                const isUnknownLang = item.language === "unknown";
                const sessionLang: PracticeLanguage = item.language === "hi" ? "hi" : "en";
                return (
                <li key={item.questionId} className="rounded-xl border border-[#E5E7EB] bg-white p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-[#F5F6F8] px-2 py-0.5 text-[11.5px] font-semibold text-[#14243A]">
                      Class {item.classGrade} · {item.subject}
                    </span>
                    <span className="text-[12px] font-medium text-[#5D6570]">{item.chapter}</span>
                    <PracticeLanguageBadge lang={item.language} rawLanguage={item.rawLanguage} />
                    <DifficultyBadge level={item.difficulty} />
                    {item.isSolved && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#E7F6EE] px-2 py-0.5 text-[11px] font-semibold text-[#0E6B43]">
                        <CheckCircle2 size={11} aria-hidden /> Solved
                      </span>
                    )}
                  </div>
                  <p className="mt-2 line-clamp-2 text-[14px] font-medium text-[#1B1B1B]">{item.questionText}</p>
                  <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                    <button type="button" disabled={busyBookmarkId === item.questionId}
                      onClick={() => void handleRemoveBookmark(item.questionId)}
                      className={cn("inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] px-3 text-[12.5px] font-medium text-[#5D6570] hover:border-[#A92532] hover:text-[#A92532] disabled:opacity-50", FOCUS_RING)}>
                      <Trash2 size={13} aria-hidden /> Remove
                    </button>
                    {isUnknownLang ? (
                      <span className="text-[12px] font-medium text-[#A92532]">
                        Cannot open: unrecognized question language
                      </span>
                    ) : (
                      <Link
                        to={sessionHref({ c: item.classGrade, s: item.subject, ch: item.chapter, lang: sessionLang, bookmarked: true })}
                        className={BTN_PRIMARY_MD}>
                        {sessionLang === "hi" ? "Practise saved (Hindi)" : "Practise saved"} <ArrowRight size={14} aria-hidden />
                      </Link>
                    )}
                  </div>
                </li>
                );
              })}
            </ul>
          )}
        </section>
        );
      })()}

      {tab === "history" && (
        <section aria-labelledby="history-title" className="mt-6">
          <SectionHeader id="history-title" title="Practice history" count={history.data?.total} dot="#246BCE" />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {[["", "All statuses"], ["in_progress", "In progress"], ["completed", "Completed"]].map(([val, label]) => (
              <button key={val || "all"} type="button" aria-pressed={histStatus === val} onClick={() => setHistStatus(val)}
                className={cn("inline-flex h-8 items-center rounded-full border px-3 text-[12.5px] font-medium",
                  histStatus === val ? "border-[#14243A] bg-[#14243A] text-white" : "border-[#E5E7EB] bg-white text-[#1B1B1B]", FOCUS_RING)}>
                {label}
              </button>
            ))}
            {[[null, "All dates"] as const, [7, "Last 7 days"] as const, [30, "Last 30 days"] as const].map(([d, label]) => (
              <button key={String(d ?? "all")} type="button" aria-pressed={histDays === d} onClick={() => setHistDays(d)}
                className={cn("inline-flex h-8 items-center rounded-full border px-3 text-[12.5px] font-medium",
                  histDays === d ? "border-[#246BCE] bg-[#EEF4FD] text-[#246BCE]" : "border-[#E5E7EB] bg-white text-[#1B1B1B]", FOCUS_RING)}>
                {label}
              </button>
            ))}
            {(history.data?.subjects?.length ?? 0) > 1 && (
              <select aria-label="Filter history by subject" value={histSubject} onChange={(e) => setHistSubject(e.target.value)}
                className={cn("h-8 rounded-full border border-[#E5E7EB] bg-white px-3 text-[12.5px] font-medium text-[#1B1B1B]", FOCUS_RING)}>
                <option value="">All subjects</option>
                {history.data?.subjects.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            )}
          </div>
          {history.isPending ? (
            <div aria-hidden className="mt-4 space-y-3">
              {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-xl border border-[#E5E7EB] bg-white" />)}
            </div>
          ) : history.isError ? (
            <ErrorState message="Could not load practice history." onRetry={() => history.refetch()} />
          ) : !history.data || history.data.items.length === 0 ? (
            <EmptyState icon={<History size={24} aria-hidden />} title="No practice sessions yet"
              body="Solve questions in any chapter and your sessions, accuracy, and coins will appear here."
              action={<button type="button" onClick={() => setTab("browse")} className={BTN_PRIMARY_MD}>Start practising</button>} />
          ) : (
            <ul className="mt-4 space-y-3">
              {history.data.items.map((sess) => {
                const resumeUrl = sessionHref({
                  c: sess.classGrade,
                  s: sess.subject,
                  ch: sess.chapter,
                  type: sess.questionType,
                  diff: sess.difficulty,
                  lang: sess.language ?? "en",
                  page: sess.currentPage,
                  q: sess.currentIndex,
                  sessionId: sess.id,
                });
                const done = sess.status === "completed";
                return (
                  <li key={sess.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn(
                          "rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
                          done ? "bg-[#E7F6EE] text-[#0E6B43]" : "bg-[#FFF8E8] text-[#7A5200]",
                        )}>
                          {done ? "Completed" : "In progress"}
                        </span>
                        <span className="text-[12px] font-medium text-[#5D6570]">Class {sess.classGrade} · {sess.subject}</span>
                        <PracticeLanguageBadge lang={sess.language ?? "en"} />
                        {sess.coinsEarned > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#FCD34D] bg-[#FEFCE8] px-2 py-0.5 text-[11px] font-semibold text-[#854D0E]">
                            <GoldCoin size="xs" /> +{sess.coinsEarned}
                          </span>
                        )}
                      </div>
                      <h3 className="mt-1 truncate font-halenoir text-[15px] font-bold text-[#1B1B1B]">{sess.chapter}</h3>
                      <p className="mt-0.5 text-[12.5px] tabular-nums text-[#5D6570]">
                        {sess.correctCount}/{sess.attemptedCount} correct
                        {sess.accuracy != null ? ` (${sess.accuracy}%)` : ""}
                        {sess.skippedCount > 0 ? ` · ${sess.skippedCount} skipped` : ""}
                        {sess.lastActivityAt ? ` · ${new Date(sess.lastActivityAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}
                      </p>
                    </div>
                    <Link to={resumeUrl} className={done ? BTN_SECONDARY_MD : BTN_PRIMARY_MD}>
                      {done ? "Review" : "Resume"} <ArrowRight size={14} aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </StudentLayout>
  );
}
