// src/lib/teacherStudentEdit.ts
// A teacher edits every detail of a student of their batch (teacher_edit_student, migration 56). Pure helpers: the form,
// the checks the teacher sees before saving, and the patch of what really changed (only that is sent).

import { indianMobile10, toStoredParentPhone } from "@/lib/parentNotify";

export const TEACHER_EDIT_FIELDS = ["name", "roll_no", "class_level", "phone", "email", "parent_name", "parent_phone", "gender"] as const;
export type TeacherEditField = (typeof TEACHER_EDIT_FIELDS)[number];
export type TeacherEditForm = Record<TeacherEditField, string>;
export type TeacherEditable = { id: string; name: string } & Partial<Record<TeacherEditField, string | null>>;
export type TeacherEditPatch = Partial<Record<TeacherEditField, string | null>>;

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The form as the dialog opens: the parent's number shows as 10 digits, the way the Students tab edits it. */
export function toTeacherEditForm(s: TeacherEditable): TeacherEditForm {
  const form = Object.fromEntries(TEACHER_EDIT_FIELDS.map((f) => [f, String(s[f] ?? "")])) as TeacherEditForm;
  form.parent_phone = indianMobile10(s.parent_phone) ?? form.parent_phone;
  return form;
}

/** What is wrong with the form, field by field (empty = fine to save). Same rules as the database. */
export function teacherEditErrors(form: TeacherEditForm): Partial<Record<TeacherEditField, string>> {
  const e: Partial<Record<TeacherEditField, string>> = {};
  const name = form.name.trim();
  if (!name) e.name = "Name is required.";
  else if (name.length > 120) e.name = "Name is longer than 120 characters.";
  const email = form.email.trim();
  if (email && (email.length > 254 || !EMAIL.test(email))) e.email = "Enter a valid email address.";
  const pp = form.parent_phone.trim();
  if (pp && !toStoredParentPhone(pp)) e.parent_phone = "Enter a valid 10-digit mobile number (starting 6-9).";
  for (const f of ["roll_no", "class_level", "phone", "parent_name"] as const) {
    if (form[f].trim().length > 200) e[f] = "Too long (200 characters at most).";
  }
  if (form.gender && !["male", "female", "other"].includes(form.gender)) e.gender = "Pick male, female or other.";
  return e;
}

/** Only the fields that changed; an emptied field becomes null (the name is never null). The parent's number is
 *  stored as +91XXXXXXXXXX, so the same number typed another way is not a change. */
export function teacherEditPatch(before: TeacherEditable, form: TeacherEditForm): TeacherEditPatch {
  const patch: TeacherEditPatch = {};
  for (const f of TEACHER_EDIT_FIELDS) {
    let next = form[f].trim();
    let prev = String(before[f] ?? "").trim();
    if (f === "parent_phone") {
      next = next ? toStoredParentPhone(next) ?? next : "";
      prev = prev ? toStoredParentPhone(prev) ?? prev : "";
    }
    if (f === "email") { next = next.toLowerCase() === prev.toLowerCase() ? prev : next; }
    if (next !== prev) patch[f] = next === "" ? null : next;
  }
  return patch;
}

/** Message for a failed teacher_edit_student call. */
export function teacherEditError(err: { code?: string; message?: string }): string {
  if (err.code === "PGRST202" || err.code === "42883") {
    return "Editing students needs a one-time database update (migration 56). Ask your admin to run it.";
  }
  if (err.code === "42501") return err.message || "You can edit only students of a batch you teach.";
  return err.message || "Could not save. Please try again.";
}
