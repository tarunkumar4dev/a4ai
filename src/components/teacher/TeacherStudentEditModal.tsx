// src/components/teacher/TeacherStudentEditModal.tsx
// A teacher edits every detail of a student of their batch. Saved through teacher_edit_student (migration 56) straight
// into the institute's students row; only the changed fields are sent. Batches, department and section are not here:
// a teacher cannot move a student between classes or create a batch.
import React, { useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabaseClient";
import {
  teacherEditError, teacherEditErrors, teacherEditPatch, toTeacherEditForm,
  type TeacherEditable, type TeacherEditField, type TeacherEditPatch,
} from "@/lib/teacherStudentEdit";

interface Props {
  student: TeacherEditable;
  /** the saved values (the parent's number already as +91…), to show the change at once without a reload */
  onSaved: (patch: TeacherEditPatch) => void;
  onClose: () => void;
}

export default function TeacherStudentEditModal({ student, onSaved, onClose }: Props) {
  // Snapshot at open: a background refresh must not turn into changes the teacher didn't make
  const [before] = useState(student);
  const [form, setForm] = useState(() => toTeacherEditForm(student));
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const errors = teacherEditErrors(form);
  const patch = teacherEditPatch(before, form);
  const changes = Object.keys(patch).length;
  const set = (f: TeacherEditField) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((p) => ({ ...p, [f]: f === "parent_phone" ? e.target.value.replace(/\D/g, "").slice(0, 10) : e.target.value }));

  const save = async () => {
    setTouched(true);
    if (Object.keys(errors).length > 0 || saving) return;
    if (changes === 0) { onClose(); return; }
    setSaving(true);       // the patch already holds the parent's number as +91XXXXXXXXXX, like everywhere else
    const { error } = await supabase.rpc("teacher_edit_student", { p_student_id: student.id, p_patch: patch });
    setSaving(false);
    if (error) {
      console.error("teacher_edit_student:", error);
      toast.error(teacherEditError(error));
      return;
    }
    toast.success(`${form.name.trim()} updated`);
    onSaved(patch);
    onClose();
  };

  const label = "block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1";
  const input = "w-full min-h-[44px] rounded-xl border border-slate-200 bg-white px-3 text-base sm:text-sm text-slate-800 dark:border-white/10 dark:bg-slate-900 dark:text-white";
  const err = (f: TeacherEditField) => touched && errors[f] && <p className="mt-1 text-[11px] text-red-500">{errors[f]}</p>;

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true"
      aria-labelledby="teacher-edit-title" onClick={onClose}>
      <div className="bg-white dark:bg-slate-900 rounded-[28px] max-w-lg w-full max-h-[92vh] flex flex-col p-6 shadow-2xl border border-slate-100 dark:border-white/10"
        onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h3 id="teacher-edit-title" className="text-lg font-bold text-slate-800 dark:text-white truncate">Edit {student.name}</h3>
            <p className="text-xs text-slate-500 mt-1">Saved to your institute's student records when you press Save.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0">✕</button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto -mx-1 px-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className={label} htmlFor="te-name">Name *</label>
              <input id="te-name" className={input} value={form.name} onChange={set("name")} autoComplete="off" maxLength={120} />
              {err("name")}
            </div>
            <div>
              <label className={label} htmlFor="te-roll">Roll no.</label>
              <input id="te-roll" className={input} value={form.roll_no} onChange={set("roll_no")} autoComplete="off" maxLength={200} />
            </div>
            <div>
              <label className={label} htmlFor="te-class">Class</label>
              <input id="te-class" className={input} value={form.class_level} onChange={set("class_level")} autoComplete="off" maxLength={200} />
            </div>
            <div>
              <label className={label} htmlFor="te-gender">Gender</label>
              <select id="te-gender" className={`${input} cursor-pointer`} value={form.gender} onChange={set("gender")}>
                <option value="">Not set</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
              {err("gender")}
            </div>
            <div>
              <label className={label} htmlFor="te-phone">Student phone</label>
              <input id="te-phone" className={input} value={form.phone} onChange={set("phone")} inputMode="tel" autoComplete="off" maxLength={200} />
            </div>
            <div className="sm:col-span-2">
              <label className={label} htmlFor="te-email">Email</label>
              <input id="te-email" className={input} value={form.email} onChange={set("email")} type="email" autoComplete="off" maxLength={254} />
              {err("email")}
            </div>
            <div>
              <label className={label} htmlFor="te-pname">Parent / guardian name</label>
              <input id="te-pname" className={input} value={form.parent_name} onChange={set("parent_name")} autoComplete="off" maxLength={200} />
            </div>
            <div>
              <label className={label} htmlFor="te-pphone">Parent WhatsApp number</label>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-400">+91</span>
                <input id="te-pphone" className={`${input} tabular-nums`} value={form.parent_phone} onChange={set("parent_phone")}
                  inputMode="numeric" maxLength={10} placeholder="10-digit mobile" autoComplete="off" />
              </div>
              {err("parent_phone")}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-3 pt-4 mt-3 border-t border-slate-100 dark:border-white/10">
          <button onClick={onClose} className="px-5 py-2.5 text-sm font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl">Cancel</button>
          <button onClick={save} disabled={saving || changes === 0}
            className="px-5 py-2.5 rounded-xl bg-[#FF7043] text-white font-bold text-sm hover:bg-[#F4511E] disabled:opacity-50 disabled:cursor-not-allowed">
            {saving ? "Saving…" : changes === 0 ? "No changes" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
