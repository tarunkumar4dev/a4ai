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
    <div className="rounded-2xl border border-gray-200 bg-white p-4">
      <div className="flex items-center justify-between mb-2">
        <p className="text-sm font-bold text-gray-800">{label}{optional && <span className="text-gray-400 font-medium"> (optional)</span>}</p>
        {files.length > 0 && <button className="text-xs text-red-500 font-semibold" onClick={() => setFiles([])}>Clear</button>}
      </div>
      {files.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-3">
          {files.map((f, i) => (
            <span key={i} className="text-xs bg-gray-100 rounded-lg px-2 py-1 text-gray-700 max-w-[160px] truncate">
              {f.type === "application/pdf" ? <FileText size={12} className="inline -mt-0.5" /> : <ImageIcon size={12} className="inline -mt-0.5" />} {i + 1}. {f.name}
            </span>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => cam.current?.click()} className="py-3 rounded-xl bg-gray-900 text-white text-sm font-bold active:scale-[0.98] inline-flex items-center justify-center gap-1.5"><Camera size={16} /> Take photo</button>
        <button type="button" onClick={() => pick.current?.click()} className="py-3 rounded-xl bg-gray-100 text-gray-800 text-sm font-bold active:scale-[0.98] inline-flex items-center justify-center gap-1.5"><Images size={16} /> Gallery / PDF</button>
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden" onChange={add} />
      <input ref={pick} type="file" accept="image/*,application/pdf" multiple className="hidden" onChange={add} />
    </div>
  );
}
