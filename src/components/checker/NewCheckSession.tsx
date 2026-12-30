// src/components/checker/NewCheckSession.tsx
// Step 1 of "Check Copies": which paper (Test History or photos of the paper + key), which class,
// how strict. The marking scheme is prepared ONCE here, before any student copy is added.

import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, BookOpen, Camera, Check, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/providers/AuthProvider";
import { useMyScope } from "@/hooks/useMyScope";
import { humanError } from "./checkerFetch";
import {
  compressedText, prepareUploads, requestRubric, uploadPages, MAX_PAGES, STRICTNESS_LABEL, REPORT_LEVEL_LABEL, DEFAULT_REPORT_LEVEL,
  type PdfShrinkEvent, type PreparedUpload, type ReportLevel, type Strictness,
} from "./copyCheckerApi";
import { DELIVERED_TESTS_FILTER } from "@/lib/paperQuality";
import FilePicker from "./FilePicker";
import { EMPTY_CLASS_HELP, EMPTY_CLASS_LABEL, isEmptyClass, useRosterCounts } from "./classRoster";
import { computeUsability, fetchQuestionRows, sortByUsability, NO_QUESTIONS_TEXT, UNKNOWN_QUESTIONS_TEXT, type Usability } from "./testUsability";

/** A usable check name from a question-paper file, or "" for camera / chat names like IMG_2031.jpg. */
export function titleFromFile(file?: File): string {
  if (!file) return "";
  const base = file.name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
  if (!base || /^(img|pxl|dsc|dcim|screenshot|whatsapp image|image|photo|scan|scanned|cam|document)\b/i.test(base)) return "";
  if ((base.match(/[a-z]/gi) || []).length < 3) return "";   // mostly digits / dates
  return base.slice(0, 80);
}

const todayLabel = () => new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short" });

type SavedTest = { id: string; exam_title: string | null; subject: string | null; class_grade: string | null; total_marks: number | null; created_at: string; usability?: Usability };

export default function NewCheckSession({ initialTestId, onCreated, onCancel }: {
  initialTestId?: string | null;
  /** pickStudents: a class was chosen → the session opens with its student picker (all ticked) */
  onCreated: (sessionId: string, pickStudents: boolean) => void;
  onCancel: () => void;
}) {
  const { user } = useAuth();
  const scope = useMyScope();
  const rosterCounts = useRosterCounts(scope.batches.map(b => b.id));
  const [source, setSource] = useState<"test" | "upload">("test");
  const [tests, setTests] = useState<SavedTest[]>([]);
  const [testsLoading, setTestsLoading] = useState(true);
  const [testId, setTestId] = useState<string>(initialTestId || "");
  const [qpFiles, setQpFiles] = useState<File[]>([]);
  const [keyFiles, setKeyFiles] = useState<File[]>([]);
  const [title, setTitle] = useState("");
  /** once the teacher types a name, we stop auto-filling it */
  const [titleEdited, setTitleEdited] = useState(false);
  const [batchId, setBatchId] = useState("");
  const [strictness, setStrictness] = useState<Strictness>("medium");
  const [reportLevel, setReportLevel] = useState<ReportLevel>(DEFAULT_REPORT_LEVEL);
  /** The paper's total marks as printed on it ("Maximum Marks: 35"). Optional; the scheme must add up to it. */
  const [paperTotal, setPaperTotal] = useState("");
  const totalNum = Number(paperTotal);
  const totalValid = paperTotal.trim() === "" || (Number.isFinite(totalNum) && totalNum > 0 && totalNum <= 1000);
  const [busy, setBusy] = useState<string | null>(null);
  /** UI only: the test list folds to the chosen test (with "Change") so the next fields are in view. */
  const [pickingTest, setPickingTest] = useState(!initialTestId);
  const changeBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!user) return;
    supabase.from("tests")
      .select("id, exam_title, subject, class_grade, total_marks, created_at")
      .eq("teacher_id", user.id).or(DELIVERED_TESTS_FILTER)
      .order("created_at", { ascending: false }).limit(40)
      .then(async ({ data, error }) => {
        let list: SavedTest[] = error ? [] : data || [];
        // Some tests (mostly old drafts) have no saved questions → no answers to build a scheme from.
        // A failed or empty lookup is "unknown", never "usable" (see testUsability.ts).
        if (list.length) {
          const ids = list.map(t => t.id);
          const { rows, failed } = await fetchQuestionRows((from, to) =>
            supabase.from("questions").select("test_id").in("test_id", ids).order("test_id").range(from, to));
          const usability = computeUsability(ids, rows, failed);
          list.forEach(t => { t.usability = usability.get(t.id); });
          list = sortByUsability(list);
        }
        setTests(list);
        setTestsLoading(false);
        if (initialTestId && list.find(t => t.id === initialTestId)?.usability === "no") {
          setTestId("");
          setSource("upload");
          toast.info("This test's questions weren't saved — take a photo of the paper instead.");
        } else if (!list.some(t => t.usability !== "no") && !initialTestId) setSource("upload");
      });
  }, [user, initialTestId]);

  const chosenTest = tests.find(t => t.id === testId);
  // Name of the check = the paper's name, kept in sync until the teacher edits it.
  useEffect(() => {
    if (titleEdited) return;
    if (source === "test") {
      setTitle(chosenTest ? (chosenTest.exam_title || `${chosenTest.subject || "Test"} ${chosenTest.class_grade || ""}`.trim()) : "");
    } else {
      setTitle(qpFiles.length ? (titleFromFile(qpFiles[0]) || `Check – ${todayLabel()}`) : "");
    }
  }, [source, chosenTest, qpFiles, titleEdited]);

  const canCreate = !!title.trim() && (source === "test" ? !!testId : qpFiles.length > 0) && !busy && totalValid;

  async function create() {
    if (!user || !canCreate) return;
    try {
      // A test that turned out to have no questions never gets a session (it could only fail on the next screen).
      // The lookup itself failing is not a reason to block: the picker already said it could not check.
      if (source === "test") {
        setBusy("Checking the test…");
        const { count, error: cErr } = await supabase.from("questions").select("test_id", { count: "exact", head: true }).eq("test_id", testId);
        if (!cErr && count === 0) {
          setTests(prev => sortByUsability(prev.map(t => t.id === testId ? { ...t, usability: "no" as Usability } : t)));
          setTestId("");
          setPickingTest(true);
          setBusy(null);
          toast.error(`${NO_QUESTIONS_TEXT}.`);
          return;
        }
      }
      // Files first (photos compressed, a PDF over 15 MB compressed in the browser): a file that can't be
      // uploaded stops here, before a half-made check exists.
      const qpReady: PreparedUpload[] = [];
      const keyReady: PreparedUpload[] = [];
      if (source === "upload") {
        const short = (n: string) => (n.length > 24 ? `${n.slice(0, 21)}…` : n);
        const onPdf = (ev: PdfShrinkEvent) => {
          if (ev.kind === "progress") setBusy(`Compressing ${short(ev.name)} · page ${ev.page}/${ev.pages}…`);
          else toast.success(compressedText(ev));
        };
        setBusy("Preparing files…");
        // Question paper and answer key are prepared together, a few files at a time; the first file (in the
        // order picked) that can't be uploaded is the error shown.
        const [qp, key] = await Promise.all([prepareUploads(qpFiles, { onPdf }), prepareUploads(keyFiles, { onPdf })]);
        qpReady.push(...qp);
        keyReady.push(...key);
      }

      setBusy("Creating…");
      const { data: s, error } = await supabase.from("check_sessions").insert({
        title: title.trim().slice(0, 200), source,
        test_id: source === "test" ? testId : null,
        batch_id: batchId || null,
        subject: chosenTest?.subject || null, class_grade: chosenTest?.class_grade || null,
        strictness, report_level: reportLevel,
        // read by the server when it builds the scheme: the paper's own total wins over AI-guessed marks
        total_marks: source === "upload" && paperTotal.trim() && totalValid ? totalNum : null,
      }).select("id").single();
      if (error) throw error;

      if (source === "upload") {
        setBusy(keyReady.length ? "Uploading question paper and answer key…" : "Uploading question paper…");
        // One pool for both lists (a few uploads in flight at once); each list keeps the order it was picked in.
        const results = await uploadPages(user.id, s.id, [
          ...qpReady.map(file => ({ file, folder: "paper" })),
          ...keyReady.map(file => ({ file, folder: "key" })),
        ]);
        const failed = results.find(r => !r.ok);
        if (failed) throw failed.error;
        const paths = results.map(r => r.path as string);
        const qp = paths.slice(0, qpReady.length);
        const key = paths.slice(qpReady.length);
        const { error: uErr } = await supabase.from("check_sessions").update({ qp_paths: qp, key_paths: key }).eq("id", s.id);
        if (uErr) throw uErr;
      }

      // The server prepares the scheme in the background: the teacher goes straight on to the students.
      setBusy("Starting the marking scheme…");
      try {
        await requestRubric(s.id);
      } catch (e) {
        // The request never reached the server, so nothing will ever finish the scheme by itself. Say so, with a
        // retry that outlives this screen (the session view also has a Prepare button).
        const sessionId = s.id;
        toast.error(`The marking scheme could not be started. ${humanError(e)}`, {
          duration: 30000,
          action: {
            label: "Try again",
            onClick: () => {
              requestRubric(sessionId)
                .then(() => toast.success("Preparing the marking scheme…"))
                .catch(err => toast.error(`Still could not start the marking scheme. ${humanError(err)}`));
            },
          },
        });
      }
      // Students are added in the session view: the picker opens for this class with everyone ticked,
      // so the teacher can untick absentees instead of every student being added silently.
      onCreated(s.id, !!batchId);
    } catch (e: any) {
      toast.error(humanError(e, "Could not create"));
      setBusy(null);
    }
  }

  const sources = [["test", "From my tests", BookOpen], ["upload", "Photo of paper", Camera]] as const;
  const strictKeys = Object.keys(STRICTNESS_LABEL) as Strictness[];
  const reportKeys = Object.keys(REPORT_LEVEL_LABEL) as ReportLevel[];
  /** Why "Continue" is not available yet — from the same conditions as canCreate. */
  const blockedReason = busy ? null
    : source === "test" && !testId ? "Pick a test from your list to continue."
    : source === "upload" && !qpFiles.length ? "Add a photo or PDF of the question paper to continue."
    : !title.trim() ? "Give this check a name to continue."
    : !totalValid ? "Total marks must be a number between 1 and 1000."
    : null;

  return (
    <div className="ck-view space-y-4 pb-40 sm:space-y-5 sm:pb-32">
      <div className="flex items-center gap-3">
        <button onClick={onCancel} className="ck-icon-btn h-11 w-11" aria-label="Back"><ArrowLeft size={18} /></button>
        <div className="min-w-0">
          <h2 className="text-lg font-extrabold leading-tight tracking-tight text-gray-900 sm:text-xl">New check</h2>
          <p className="text-[13px] text-gray-600">The marking scheme is prepared once for the whole class</p>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(20rem,1fr)] lg:gap-5">
        {/* 1. Paper */}
        <section aria-labelledby="ncs-paper" className="ck-panel space-y-4 rounded-3xl p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h3 id="ncs-paper" className="flex items-center gap-2.5 text-[15px] font-bold text-gray-900">
              <span aria-hidden="true" className="ck-step-dot ck-step-dot--active h-6 w-6 text-[11px]">1</span> Question paper
            </h3>
            <span className="text-xs font-semibold text-gray-500">Choose one source</span>
          </div>
          <div className="ck-seg" role="group" aria-label="Question paper source"
            style={{ "--n": 2, "--i": source === "test" ? 0 : 1 } as React.CSSProperties}>
            <span className="ck-seg-ind" aria-hidden="true" />
            {sources.map(([k, label, Icon]) => (
              <button key={k} type="button" aria-pressed={source === k} onClick={() => setSource(k)}
                className="ck-seg-btn min-h-[46px] px-2 text-sm">
                <Icon size={16} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>

          {source === "test" ? (
          !pickingTest && chosenTest ? (
            /* Chosen: one card + Change */
            <div className="ck-inset ck-reveal flex items-center gap-3 rounded-2xl px-4 py-3.5" aria-live="polite">
              <span aria-hidden="true" className="ck-radio ck-radio--on"><Check size={13} strokeWidth={3.5} /></span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 break-words text-sm font-bold leading-5 text-gray-900">{chosenTest.exam_title || `${chosenTest.subject || "Test"} test`}</span>
                <span className="mt-0.5 block text-xs text-gray-600">
                  {[chosenTest.subject, chosenTest.class_grade && `Class ${chosenTest.class_grade}`, chosenTest.total_marks && `${chosenTest.total_marks} marks`].filter(Boolean).join(" · ")}
                </span>
              </span>
              <button ref={changeBtn} type="button" onClick={() => setPickingTest(true)} className="ck-btn ck-btn-secondary min-h-[44px] shrink-0 rounded-xl px-4 text-[13px]">
                Change
              </button>
            </div>
          ) : (
          <div className="ck-inset ck-reveal divide-y divide-gray-100 rounded-2xl lg:max-h-[24rem] lg:overflow-y-auto lg:overscroll-contain" aria-busy={testsLoading}>
            {testsLoading ? (
              <div aria-label="Loading your tests">
                {[0, 1, 2].map(i => (
                  <div key={i} className="flex items-center gap-3 px-4 py-4">
                    <div className="ck-skel h-[22px] w-[22px] shrink-0 rounded-full" />
                    <div className="min-w-0 flex-1 space-y-2"><div className="ck-skel h-3 w-1/2" /><div className="ck-skel h-2.5 w-2/3" /></div>
                  </div>
                ))}
                <p className="sr-only">Loading your tests…</p>
              </div>
            )
              : tests.length === 0 ? <p className="p-5 text-sm leading-6 text-gray-600">No saved tests yet. Generate one, or use "Photo of paper".</p>
              : tests.map(t => (
                <button key={t.id} onClick={() => {
                  if (t.usability === "no") return;
                  setTestId(t.id);
                  setPickingTest(false);
                  requestAnimationFrame(() => changeBtn.current?.focus({ preventScroll: true }));
                }} disabled={t.usability === "no"}
                  aria-pressed={testId === t.id}
                  className={`ck-option flex min-h-[64px] w-full items-center gap-3 px-4 py-3.5 text-left ${t.usability === "no" ? "cursor-not-allowed" : ""}`}>
                  <span aria-hidden="true" className={`ck-radio ${t.usability === "no" ? "opacity-40" : ""}`}>{testId === t.id && <Check size={13} strokeWidth={3.5} />}</span>
                  <span className={`min-w-0 flex-1 ${t.usability === "no" ? "opacity-60" : ""}`}>
                    <span className="line-clamp-2 break-words text-sm font-bold leading-5 text-gray-900" title={t.exam_title || undefined}>{t.exam_title || `${t.subject || "Test"} test`}</span>
                    <span className="mt-0.5 block text-xs text-gray-600">
                      {[t.subject, t.class_grade && `Class ${t.class_grade}`, t.total_marks && `${t.total_marks} marks`].filter(Boolean).join(" · ")}
                      {" · "}{new Date(t.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                    </span>
                    {t.usability === "no" && <span data-testid="test-reason" className="mt-1 block text-[11px] font-bold leading-4 text-amber-800 sm:hidden">{NO_QUESTIONS_TEXT}</span>}
                    {t.usability === "unknown" && <span data-testid="test-unknown" className="mt-1 block text-[11px] font-semibold leading-4 text-gray-600">{UNKNOWN_QUESTIONS_TEXT}</span>}
                  </span>
                  {t.usability === "no" && <span className="hidden max-w-[9.5rem] shrink-0 text-right text-[11px] font-bold leading-4 text-amber-800 sm:block">{NO_QUESTIONS_TEXT}</span>}
                </button>
              ))}
          </div>
          )
          ) : (
          <div className="ck-reveal space-y-3">
            <FilePicker label="Question paper" files={qpFiles} setFiles={setQpFiles} maxFiles={MAX_PAGES} />
            <FilePicker label="Answer key" files={keyFiles} setFiles={setKeyFiles} maxFiles={MAX_PAGES} optional />
            {keyFiles.length === 0 && qpFiles.length > 0 && (
              <p role="status" className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
                <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span><strong>Answer key recommended, especially for Maths and numericals.</strong> Without it the answers are worked out from the paper itself and a calculated answer can be wrong. Check the marking scheme before adding copies.</span>
              </p>
            )}
          </div>
          )}
        </section>

        {/* 2. Details */}
        <section aria-labelledby="ncs-details" className="ck-panel space-y-5 rounded-3xl p-4 sm:p-6">
          <h3 id="ncs-details" className="flex items-center gap-2.5 text-[15px] font-bold text-gray-900">
            <span aria-hidden="true" className={`ck-step-dot h-6 w-6 text-[11px] ${canCreate || busy ? "ck-step-dot--active" : "ck-step-dot--todo"}`}>2</span> Details
          </h3>
          <div>
            <label htmlFor="check-title" className="flex items-baseline justify-between text-[13px] font-semibold text-gray-800">
              Name of this check <span aria-hidden="true" className="text-[11px] font-medium text-gray-500">Required</span>
            </label>
            <input value={title} onChange={e => { setTitle(e.target.value); setTitleEdited(true); }} placeholder="e.g. Unit Test 2 – Science"
              id="check-title" required aria-required="true" className="ck-input mt-1.5" />
          </div>
          {source === "upload" && (
            <div>
              <label htmlFor="check-total" className="flex items-baseline justify-between text-[13px] font-semibold text-gray-800">
                Total marks of the paper <span aria-hidden="true" className="text-[11px] font-medium text-gray-500">Recommended</span>
              </label>
              <input id="check-total" inputMode="decimal" value={paperTotal} onChange={e => setPaperTotal(e.target.value.replace(/[^0-9.]/g, ""))}
                placeholder="e.g. 35" aria-describedby="check-total-help" aria-invalid={!totalValid}
                className="ck-input mt-1.5 sm:max-w-[10rem]" />
              <p id="check-total-help" className="mt-1.5 text-xs leading-5 text-gray-600">
                As printed on the paper ("Maximum Marks"). If the paper doesn't show marks for each question, this total is split across them automatically — otherwise it has to be guessed.
              </p>
            </div>
          )}
          {scope.batches.length > 0 && (
            <div>
              <label htmlFor="check-batch" className="text-[13px] font-semibold text-gray-800">Class</label>
              <select value={batchId} onChange={e => setBatchId(e.target.value)}
                id="check-batch" aria-describedby="check-batch-help" className="ck-input mt-1.5">
                <option value="">Choose later</option>
                {scope.batches.map(b => isEmptyClass(rosterCounts, b.id)
                  ? <option key={b.id} value={b.id} disabled>{b.name} — {EMPTY_CLASS_LABEL}</option>
                  : <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <p id="check-batch-help" className="mt-1.5 text-xs leading-5 text-gray-600">Next you'll see its students, all ticked — untick anyone absent.</p>
              {scope.batches.some(b => isEmptyClass(rosterCounts, b.id)) && (
                <p data-testid="empty-class-note" className="mt-1 text-xs font-semibold leading-5 text-amber-800">
                  {EMPTY_CLASS_HELP} Ask your admin to add students to it, or choose another class.
                </p>
              )}
            </div>
          )}
          <div>
            <p id="checking-strictness-label" className="text-[13px] font-semibold text-gray-800">Checking strictness</p>
            <div className="ck-seg mt-1.5" role="group" aria-labelledby="checking-strictness-label"
              style={{ "--n": strictKeys.length, "--i": Math.max(0, strictKeys.indexOf(strictness)) } as React.CSSProperties}>
              <span className="ck-seg-ind" aria-hidden="true" />
              {strictKeys.map(k => (
                <button type="button" key={k} onClick={() => setStrictness(k)} aria-pressed={strictness === k}
                  className="ck-seg-btn min-h-[44px] px-1 text-center text-[12px] leading-tight sm:text-[13px]">
                  {STRICTNESS_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p id="report-level-label" className="text-[13px] font-semibold text-gray-800">Report level</p>
            <div className="ck-seg mt-1.5" role="group" aria-labelledby="report-level-label"
              style={{ "--n": reportKeys.length, "--i": Math.max(0, reportKeys.indexOf(reportLevel)) } as React.CSSProperties}>
              <span className="ck-seg-ind" aria-hidden="true" />
              {reportKeys.map(k => (
                <button type="button" key={k} onClick={() => setReportLevel(k)} aria-pressed={reportLevel === k}
                  className="ck-seg-btn min-h-[44px] px-2 text-center text-[12px] leading-tight sm:text-[13px]">
                  {k === "advanced" && <Sparkles size={13} className="shrink-0" aria-hidden="true" />}
                  {REPORT_LEVEL_LABEL[k]}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs leading-5 text-gray-600">
              {reportLevel === "advanced"
                ? "Step-wise marking, model answer for every question, error analysis and a personal fix plan for each student."
                : "Marks and short remarks only — no model answers or student analysis."}
            </p>
          </div>
        </section>
      </div>

      {/* Sticky action: full-width bar on phones, floating glass island on larger screens */}
      <div className="fixed inset-x-0 bottom-0 z-40 sm:px-4 sm:pb-4 md:px-8">
        <div className="ck-dock ck-dock--float ck-blur mx-auto flex w-full max-w-[1216px] flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4 sm:p-2.5 sm:pl-5"
          style={{ paddingBottom: "max(12px, env(safe-area-inset-bottom))" }}>
          <p className={`min-w-0 flex-1 truncate text-center text-xs font-medium text-gray-600 sm:text-left sm:text-[13px] ${busy || blockedReason ? "" : "hidden sm:block"}`} aria-live="polite">
            {busy ? "Please keep this page open."
              : blockedReason || <><span className="font-bold text-gray-900">{title.trim()}</span> · {STRICTNESS_LABEL[strictness]}</>}
          </p>
          <button onClick={create} disabled={!canCreate} aria-busy={!!busy}
            className={`ck-btn ck-btn-primary min-h-[52px] w-full rounded-2xl px-6 text-sm sm:w-auto sm:min-w-[300px] ${busy ? "ck-btn--busy" : ""}`}>
            {busy && <Loader2 size={17} className="animate-spin" aria-hidden="true" />}
            {busy || "Continue → add students' copies"}
          </button>
        </div>
      </div>
    </div>
  );
}
