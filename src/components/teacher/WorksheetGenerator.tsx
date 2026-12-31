// src/components/teacher/WorksheetGenerator.tsx
// ──────────────────────────────────────────────────────────────────────
// a4ai — Worksheet Generator
// Matches the exact style, typography & palette of TeacherAssignmentsTab
// ──────────────────────────────────────────────────────────────────────

import React, { useState, useRef } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { authJsonHeaders } from '@/lib/api';
import { LimitCard } from '@/components/LimitCard';
import { backendError, planLimitOf, usageChanged, type PlanLimit } from '@/lib/quota';
import { useAuth } from '@/providers/AuthProvider';
import {
  Upload,
  FileText,
  Loader2,
  FileDown,
  CheckCircle,
  Trash2,
  Image as ImageIcon,
  Sparkles,
  X,
  BookOpen,
  GraduationCap,
  Sliders,
  Building,
  Check,
  AlertCircle,
} from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { compressImage } from '@/lib/imageCompress';
import { saveBlob, safeFilePart } from '@/lib/saveFile';

import { backendUrl } from '@/lib/apiBase';

// Junior Zone (Class 1–5) — primary-school question formats. Labels match the backend prompt exactly.
const QUESTION_TYPES = [
  { id: 'Fill in the Blanks', label: 'Fill in the Blanks' },
  { id: 'Match the Following', label: 'Match the Following' },
  { id: 'True/False', label: 'True / False' },
  { id: 'Circle the Correct Answer', label: 'Circle the Correct' },
  { id: 'Write the Answer', label: 'Write the Answer' },
  { id: 'Word Problems', label: 'Word Problems' },
  { id: 'Trace/Write', label: 'Trace / Write' },
];

const SUBJECTS = [
  'Mathematics',
  'English',
  'Hindi',
  'EVS',
  'General Knowledge',
  'Science',
  'Other',
];

const CLASS_OPTIONS = [1, 2, 3, 4, 5].map((c) => ({ value: String(c), label: `Class ${c}` }));

const WORKSHEET_TYPES = [
  { id: 'Homework Worksheet', label: 'Homework' },
  { id: 'Revision Worksheet', label: 'Revision' },
  { id: 'Activity Worksheet', label: 'Activity' },
];

const QUESTION_COUNTS = [5, 10, 15, 20, 25];

type Step = 'upload' | 'generating' | 'preview';
type DocType = 'student' | 'answer_key';
type PdfState = 'idle' | 'building' | 'ready' | 'error';
const DOC_TYPES: DocType[] = ['student', 'answer_key'];

export const WorksheetGenerator: React.FC = () => {
  const { user } = useAuth();

  // Form State
  const [file, setFile] = useState<File | null>(null);
  const [subject, setSubject] = useState('');
  const [customSubject, setCustomSubject] = useState('');
  const [classLevel, setClassLevel] = useState('');
  const [customClass, setCustomClass] = useState('');
  const [numQuestions, setNumQuestions] = useState(10);
  const [difficulty, setDifficulty] = useState('easy');
  const [worksheetType, setWorksheetType] = useState('Homework Worksheet');
  const [selectedTypes, setSelectedTypes] = useState<string[]>(['Fill in the Blanks', 'Match the Following', 'Circle the Correct Answer']);
  const [schoolName, setSchoolName] = useState('');
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [logoUpload, setLogoUpload] = useState<Blob | null>(null);
  const [chapterName, setChapterName] = useState('');

  // Process State
  const [step, setStep] = useState<Step>('upload');
  const [worksheetData, setWorksheetData] = useState<any>(null);
  const [error, setError] = useState('');
  const [pdfs, setPdfs] = useState<Partial<Record<DocType, Blob>>>({});
  const [pdfState, setPdfState] = useState<Record<DocType, PdfState>>({ student: 'idle', answer_key: 'idle' });
  const buildIdRef = useRef(0); // a newer worksheet / reset ignores PDFs still on their way for the old one
  const [limit, setLimit] = useState<PlanLimit | null>(null);

  const logoInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // File Handlers
  const handleFileDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (f && (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))) {
      setFile(f);
      setError('');
    } else {
      setError('Please upload the chapter as a PDF');
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setFile(f);
      setError('');
    }
  };

  const toggleType = (id: string) => {
    setSelectedTypes((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
    );
  };

  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again after removing it
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) {
      setError('Logo must be under 10 MB');
      return;
    }
    setError('');
    setLogoFile(f);
    // Drawn ~18 mm wide in the header and as a faint watermark: 600 px is plenty, and a small logo keeps
    // every PDF request and file light on phones.
    let upload: Blob = f;
    try {
      upload = (await compressImage(f, 600, 0.85)).blob;
    } catch {
      // keep the original
    }
    setLogoUpload(upload);
    const reader = new FileReader();
    reader.onload = () => setLogoPreview(reader.result as string);
    reader.readAsDataURL(upload);
  };

  const getLogoBase64 = (): Promise<string | null> => {
    return new Promise((resolve) => {
      const src = logoUpload || logoFile;
      if (!src) {
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(src);
    });
  };

  // Generate
  const handleGenerate = async () => {
    if (!file) {
      setError('Please upload the chapter PDF.');
      return;
    }
    if (selectedTypes.length === 0) {
      setError('Please select at least one question type.');
      return;
    }

    setError('');
    setLimit(null);
    setStep('generating');

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const accessToken = session?.access_token;
      const teacherId = session?.user?.id;
      if (!teacherId || !accessToken) {
        setError('Please login first');
        setStep('upload');
        return;
      }

      const fileExt = file.name.split('.').pop() || 'pdf';
      const fileId = uuidv4();
      const storagePath = `${teacherId}/worksheets/${fileId}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('Modules')
        .upload(storagePath, file, { contentType: file.type, upsert: false });

      if (uploadError) throw new Error(`Upload failed: ${uploadError.message}`);

      const finalSubject = subject === 'Other' ? customSubject : subject;
      const finalClass = classLevel === 'Other' ? customClass : classLevel;

      const res = await fetch(backendUrl('/v1/worksheet/generate-direct'), {
        method: 'POST',
        // the backend now verifies the login token and ignores body teacher_id (Gate 2 #1)
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({
          teacher_id: teacherId,
          storage_path: storagePath,
          subject: finalSubject || 'General',
          class_level: finalClass || '',
          chapter_name: chapterName.trim(),
          num_questions: numQuestions,
          question_types: selectedTypes,
          difficulty: difficulty,
          worksheet_type: worksheetType,
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        let msg = `Server error (${res.status})`;
        let body: any = null;
        try {
          body = JSON.parse(text);
          const d = body.detail;
          msg = typeof d === 'string' ? d : (d?.message || d?.error || body.error || body.message || msg);
        } catch {}
        const refusal = backendError(body, msg);
        throw planLimitOf(refusal) ? refusal : new Error(msg);
      }
      const data = await res.json();
      if (!data.success) {
        throw backendError(data, 'Generation failed');
      }

      usageChanged();
      setWorksheetData(data.worksheet);
      setStep('preview');
      void buildPdfs(data.worksheet);
    } catch (err: unknown) {
      const refused = planLimitOf(err);
      if (refused) { setLimit(refused); usageChanged(); }
      else setError(err instanceof Error ? err.message : 'Failed to generate worksheet');
      setStep('upload');
    }
  };

  // 'student' = worksheet (name/roll box, no answers); 'answer_key' = teacher key
  const fileNameFor = (docType: DocType) => {
    const ws = worksheetData || {};
    const base = [
      'JuniorZone',
      ws.class ? `Class${safeFilePart(String(ws.class))}` : '',
      safeFilePart(ws.subject || ''),
      safeFilePart(ws.title || ''),
    ].filter(Boolean).join('_');
    return `${base}_${docType === 'answer_key' ? 'AnswerKey' : 'Worksheet'}.pdf`;
  };

  const fetchPdf = async (docType: DocType, worksheet: any, logoB64: string | null): Promise<Blob> => {
    const res = await fetch(backendUrl('/v1/worksheet/download'), {
      method: 'POST',
      headers: { ...(await authJsonHeaders()), Accept: 'application/pdf' },
      body: JSON.stringify({
        worksheet_data: worksheet,
        doc_type: docType,
        include_answers: docType === 'answer_key',
        school_name: schoolName.trim() || null,
        logo_base64: logoB64,
        format: 'binary', // raw PDF bytes — no base64 decoding on the phone
      }),
    });
    if (!res.ok) {
      let detail = `PDF could not be made (HTTP ${res.status})`;
      let body: any = null;
      try {
        body = await res.json();
        if (typeof body?.detail === 'string') detail = body.detail;
      } catch {
        // not JSON
      }
      const refusal = backendError(body, detail);
      throw planLimitOf(refusal) ? refusal : new Error(detail);
    }
    const blob = await res.blob();
    if (!blob.size) throw new Error('The PDF came back empty. Please try again.');
    return blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
  };

  // Both PDFs are built in the background right after generation, so a tap on Download saves at once.
  const buildPdfs = async (worksheet: any) => {
    const id = ++buildIdRef.current;
    setPdfs({});
    setPdfState({ student: 'building', answer_key: 'building' });
    const logoB64 = await getLogoBase64();
    await Promise.all(DOC_TYPES.map(async (docType) => {
      try {
        const blob = await fetchPdf(docType, worksheet, logoB64);
        if (id !== buildIdRef.current) return;
        setPdfs((p) => ({ ...p, [docType]: blob }));
        setPdfState((s) => ({ ...s, [docType]: 'ready' }));
      } catch {
        if (id !== buildIdRef.current) return;
        setPdfState((s) => ({ ...s, [docType]: 'error' })); // the tap retries and shows the reason
      }
    }));
  };

  const handleDownload = async (docType: DocType) => {
    setError('');
    setLimit(null);
    const ready = pdfs[docType];
    if (ready) {
      await saveBlob(ready, fileNameFor(docType));
      return;
    }
    const id = buildIdRef.current;
    setPdfState((s) => ({ ...s, [docType]: 'building' }));
    try {
      const blob = await fetchPdf(docType, worksheetData, await getLogoBase64());
      if (id !== buildIdRef.current) return;
      setPdfs((p) => ({ ...p, [docType]: blob }));
      setPdfState((s) => ({ ...s, [docType]: 'ready' }));
      await saveBlob(blob, fileNameFor(docType));
    } catch (err: any) {
      if (id !== buildIdRef.current) return;
      setPdfState((s) => ({ ...s, [docType]: 'error' }));
      const refused = planLimitOf(err);
      if (refused) { setLimit(refused); usageChanged(); }
      else setError(err?.message || 'Download failed');
    }
  };

  const handleReset = () => {
    buildIdRef.current++;
    setPdfs({});
    setPdfState({ student: 'idle', answer_key: 'idle' });
    setFile(null);
    setWorksheetData(null);
    setStep('upload');
    setError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* ── Top Header matching Assignments page ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
              Junior Zone
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200">
              Class 1–5
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium mt-0.5">
            Learn • Practice • Explore — chapter PDF upload karo, bachchon ke liye worksheet + answer key ban jaata hai
          </p>
        </div>
      </div>

      {/* ── STEP 1: UPLOAD & CONFIG ── */}
      {step === 'upload' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Document & Details */}
          <div className="lg:col-span-7 space-y-5">
            {/* File Upload Box */}
            <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-indigo-600" />
                <span>Upload Document</span>
              </h3>

              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleFileDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-2xl p-7 text-center cursor-pointer transition-all ${
                  file
                    ? 'border-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/20'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30 hover:border-indigo-400 hover:bg-indigo-50/20'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  onChange={handleFileSelect}
                  className="hidden"
                />
                {file ? (
                  <div className="flex items-center justify-between gap-3 text-left">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-400 flex items-center justify-center shrink-0">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-black text-xs sm:text-sm text-slate-900 dark:text-slate-100 truncate">
                          {file.name}
                        </p>
                        <p className="text-[11px] text-slate-400 font-semibold mt-0.5">
                          {(file.size / 1024 / 1024).toFixed(2)} MB • Ready to generate
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setFile(null);
                      }}
                      className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 hover:text-slate-700 transition-colors shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-2">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 flex items-center justify-center mb-2">
                      <Upload className="w-5 h-5" />
                    </div>
                    <p className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200">
                      Click or drag & drop the chapter PDF
                    </p>
                    <p className="text-[11px] text-slate-400 font-medium mt-1">
                      Ek chapter ka PDF (text wala) • Photos/scan Phase 2 me
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Subject, Class & Chapter Details */}
            <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-indigo-600" />
                <span>Subject & Class Details</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1.5">
                    Subject
                  </label>
                  <select
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
                  >
                    <option value="">Select subject...</option>
                    {SUBJECTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  {subject === 'Other' && (
                    <input
                      value={customSubject}
                      onChange={(e) => setCustomSubject(e.target.value)}
                      placeholder="Enter custom subject"
                      className="w-full mt-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1.5">
                    Class
                  </label>
                  <select
                    value={classLevel}
                    onChange={(e) => setClassLevel(e.target.value)}
                    className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
                  >
                    <option value="">Select class...</option>
                    {CLASS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1.5">
                  Chapter / Topic Name (Optional)
                </label>
                <input
                  value={chapterName}
                  onChange={(e) => setChapterName(e.target.value)}
                  placeholder="e.g. Chemical Reactions, Optics, Thermodynamics..."
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
            </div>
          </div>

          {/* Right Column: Settings & Branding */}
          <div className="lg:col-span-5 space-y-5">
            {/* Question Settings */}
            <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Sliders className="w-4 h-4 text-indigo-600" />
                <span>Question Settings</span>
              </h3>

              {/* Number of Questions */}
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-2">
                  Number of Questions
                </label>
                <div className="grid grid-cols-5 gap-1.5">
                  {QUESTION_COUNTS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setNumQuestions(n)}
                      className={`py-2 rounded-xl text-xs font-black transition-all cursor-pointer ${
                        numQuestions === n
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              {/* Worksheet Type */}
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-2">
                  Worksheet Type
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {WORKSHEET_TYPES.map((wt) => (
                    <button
                      key={wt.id}
                      type="button"
                      onClick={() => setWorksheetType(wt.id)}
                      className={`py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        worksheetType === wt.id
                          ? 'bg-slate-900 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {wt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Question Types */}
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-2">
                  Question Types
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {QUESTION_TYPES.map((qt) => {
                    const isSel = selectedTypes.includes(qt.id);
                    return (
                      <button
                        key={qt.id}
                        type="button"
                        onClick={() => toggleType(qt.id)}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold transition-all flex items-center gap-1 cursor-pointer ${
                          isSel
                            ? 'bg-indigo-600 text-white shadow-xs'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {isSel && <Check className="w-3 h-3" />}
                        <span>{qt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Difficulty */}
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-2">
                  Difficulty Level
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {['easy', 'medium', 'hard'].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => setDifficulty(d)}
                      className={`py-2 rounded-xl text-xs font-bold capitalize transition-all cursor-pointer ${
                        difficulty === d
                          ? 'bg-slate-900 text-white shadow-xs'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* School / Institute Branding */}
            <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <Building className="w-4 h-4 text-indigo-600" />
                <span>Institute Branding (Optional)</span>
              </h3>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1.5">
                  Institute / School Name
                </label>
                <input
                  value={schoolName}
                  onChange={(e) => setSchoolName(e.target.value)}
                  placeholder="e.g. Delhi Public School / IIT Delhi"
                  className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs font-semibold outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1.5">
                  Logo (PNG/JPG)
                </label>
                {logoPreview ? (
                  <div className="flex items-center gap-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-2.5">
                    <img
                      src={logoPreview}
                      alt="Logo"
                      className="w-10 h-10 object-contain rounded-lg border bg-white p-1"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                        {logoFile?.name}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        {(((logoUpload || logoFile)?.size || 0) / 1024).toFixed(0)} KB
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        setLogoFile(null);
                        setLogoUpload(null);
                        setLogoPreview(null);
                      }}
                      aria-label="Remove logo"
                      className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="w-full py-3 border-2 border-dashed border-slate-200 dark:border-slate-700 hover:border-indigo-400 rounded-xl text-xs font-bold text-slate-500 hover:text-indigo-600 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span>Upload Logo for Header & Watermark</span>
                  </button>
                )}
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  onChange={handleLogoChange}
                  className="hidden"
                />
              </div>
            </div>

            {/* Error Message */}
            {limit && <LimitCard limit={limit} />}
            {error && (
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-bold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Generate Action Button */}
            <button
              onClick={handleGenerate}
              disabled={!file}
              className="w-full py-4 rounded-2xl font-black text-xs sm:text-sm text-white transition-all shadow-md active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer flex items-center justify-center gap-2"
              style={{ background: 'linear-gradient(135deg, #6366F1, #4F46E5)' }}
            >
              <Sparkles className="w-4 h-4" />
              <span>Generate Worksheet PDF</span>
            </button>
          </div>
        </div>
      )}

      {/* ── STEP 2: GENERATING ── */}
      {step === 'generating' && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl p-12 border border-slate-200/80 dark:border-slate-800 shadow-sm flex flex-col items-center justify-center text-center gap-3">
          <div className="w-14 h-14 border-4 border-indigo-200 border-t-indigo-600 rounded-full animate-spin" />
          <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-2">
            Generating Worksheet...
          </h3>
          <p className="text-xs sm:text-sm text-slate-400 font-medium">
            AI is extracting {numQuestions} questions & formatting printable layout
          </p>
        </div>
      )}

      {/* ── STEP 3: PREVIEW & DOWNLOAD ── */}
      {step === 'preview' && worksheetData && (
        <div className="space-y-6">
          {/* Success Banner */}
          <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-200 rounded-3xl p-5 sm:p-6 flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500 text-white flex items-center justify-center shrink-0 shadow-md shadow-emerald-500/20">
                <CheckCircle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base sm:text-lg font-black text-emerald-950">
                  Worksheet Generated Successfully!
                </h3>
                <p className="text-xs text-emerald-700 font-medium mt-0.5">
                  {worksheetData.questions?.length || numQuestions} questions ready for download
                </p>
              </div>
            </div>

            <button
              onClick={handleReset}
              className="px-4 py-2 bg-white text-emerald-800 border border-emerald-200 rounded-xl text-xs font-black hover:bg-emerald-100 transition-colors cursor-pointer"
            >
              + Create Another
            </button>
          </div>

          {/* Questions Preview */}
          <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 sm:p-6 border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h4 className="text-sm font-black text-slate-900 dark:text-white">
                Worksheet Questions Preview
              </h4>
              <span className="text-xs text-slate-400 font-bold">
                {worksheetData.questions?.length} questions
              </span>
            </div>

            <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
              {worksheetData.questions?.map((q: any, i: number) => (
                <div
                  key={i}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 p-4 space-y-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="font-extrabold text-xs sm:text-sm text-slate-800 dark:text-slate-100">
                      <span className="text-indigo-600 mr-1">Q{q.q_no || i + 1}.</span>
                      {q.question}
                    </p>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-50 text-indigo-700 border border-indigo-200 shrink-0">
                      {q.type}
                    </span>
                  </div>

                  {q.options && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {q.options.map((opt: string, j: number) => (
                        <p
                          key={j}
                          className="text-xs text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 p-2 rounded-xl border border-slate-200 dark:border-slate-800"
                        >
                          <span className="font-bold text-indigo-600 mr-1.5">
                            {String.fromCharCode(65 + j)}.
                          </span>
                          {opt.replace(/^[a-d]\)/i, '').trim()}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {limit && <LimitCard limit={limit} />}

          {error && (
            <div role="alert" className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Download Action Cards — PDFs are prepared in the background, so a tap saves at once */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {([
              { docType: 'student', label: 'Download Student Worksheet', bg: 'linear-gradient(135deg, #6366F1, #4F46E5)' },
              { docType: 'answer_key', label: 'Download Teacher Answer Key', bg: 'linear-gradient(135deg, #10B981, #059669)' },
            ] as const).map(({ docType, label, bg }) => {
              const state = pdfState[docType];
              const building = state === 'building';
              return (
                <button
                  key={docType}
                  type="button"
                  onClick={() => handleDownload(docType)}
                  disabled={building}
                  aria-busy={building}
                  className="min-h-[56px] py-4 px-5 rounded-2xl font-black text-xs sm:text-sm text-white shadow-md active:scale-[0.99] transition-all flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-80 disabled:cursor-wait"
                  style={{ background: bg }}
                >
                  {building ? <Loader2 className="w-5 h-5 animate-spin" /> : <FileDown className="w-5 h-5" />}
                  <span>{building ? 'Preparing PDF…' : state === 'error' ? `Retry: ${label}` : label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default WorksheetGenerator;
