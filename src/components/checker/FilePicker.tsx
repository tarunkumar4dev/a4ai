// src/components/checker/FilePicker.tsx
// Photo / gallery / PDF picker for the new-check form (question paper and answer key).
//
// Keep this at module level. Declared inside a page component it gets a new identity on every re-render of
// that page (e.g. the auth provider's focus-time update right after the OS file dialog closes), which
// remounts the hidden <input type="file"> and drops the file the teacher just chose.

import React, { useRef } from "react";
import { Camera, FileText, Image as ImageIcon, Images } from "lucide-react";

export default function FilePicker({ label, files, setFiles, maxFiles, optional }: {
  label: string;
  files: File[];
  setFiles: React.Dispatch<React.SetStateAction<File[]>>;
  maxFiles: number;
  optional?: boolean;
}) {
  const cam = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);

  const add = (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(e.target.files || []);
    e.target.value = "";
    setFiles(prev => [...prev, ...chosen].slice(0, maxFiles));
  };

  return (
    <div className="ck-inset rounded-2xl p-3.5 sm:p-4">
      <div className="mb-3 flex min-h-[32px] items-center justify-between gap-2">
        <p className="text-sm font-bold text-gray-900">
          {label}{optional && <span className="font-medium text-gray-500"> (optional)</span>}
          {files.length > 0 && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-inset ring-emerald-200">{files.length} added</span>}
        </p>
        {files.length > 0 && <button type="button" className="ck-btn ck-btn-link-danger min-h-[36px] rounded-lg px-2 text-xs" onClick={() => setFiles([])} aria-label={`Clear ${label} files`}>Clear</button>}
      </div>
      {files.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5" aria-live="polite">
          {files.map((f, i) => (
            <span key={i} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-800 sm:max-w-[220px]">
              {f.type === "application/pdf" ? <FileText size={13} className="shrink-0 text-gray-500" aria-hidden="true" /> : <ImageIcon size={13} className="shrink-0 text-gray-500" aria-hidden="true" />}
              <span className="truncate"> {i + 1}. {f.name}</span>
            </span>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => cam.current?.click()} className="ck-btn ck-btn-primary min-h-[48px] rounded-xl px-2 text-sm"><Camera size={16} aria-hidden="true" /> Take photo</button>
        <button type="button" onClick={() => pick.current?.click()} className="ck-btn ck-btn-secondary min-h-[48px] rounded-xl px-2 text-sm"><Images size={16} aria-hidden="true" /> Gallery / PDF</button>
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={add} />
      <input ref={pick} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={add} />
    </div>
  );
}
