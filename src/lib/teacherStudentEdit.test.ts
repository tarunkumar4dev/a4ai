import { describe, expect, it } from "vitest";
import { teacherEditError, teacherEditErrors, teacherEditPatch, toTeacherEditForm, type TeacherEditable } from "./teacherStudentEdit";

const student: TeacherEditable = {
  id: "s1", name: "Aman Verma", roll_no: "12", class_level: "Class 10", phone: "9876500000", email: "aman@x.in",
  parent_name: "Raj Verma", parent_phone: "+919876543210", gender: "male",
};

describe("toTeacherEditForm", () => {
  it("shows every detail, with the parent's number as 10 digits", () => {
    expect(toTeacherEditForm(student)).toEqual({
      name: "Aman Verma", roll_no: "12", class_level: "Class 10", phone: "9876500000", email: "aman@x.in",
      parent_name: "Raj Verma", parent_phone: "9876543210", gender: "male",
    });
  });
  it("shows empty text for details that were never set", () => {
    const f = toTeacherEditForm({ id: "s2", name: "Neha", roll_no: null, parent_phone: null });
    expect(f.roll_no).toBe("");
    expect(f.parent_phone).toBe("");
    expect(f.gender).toBe("");
  });
});

describe("teacherEditPatch", () => {
  it("is empty when nothing was touched, even for a number saved as +91", () => {
    expect(teacherEditPatch(student, toTeacherEditForm(student))).toEqual({});
  });

  it("sends only what changed", () => {
    const form = { ...toTeacherEditForm(student), roll_no: "15", name: "  Aman K Verma " };
    expect(teacherEditPatch(student, form)).toEqual({ roll_no: "15", name: "Aman K Verma" });
  });

  it("an emptied field is sent as null so it is cleared", () => {
    const form = { ...toTeacherEditForm(student), email: "", parent_name: "  " };
    expect(teacherEditPatch(student, form)).toEqual({ email: null, parent_name: null });
  });

  it("a new parent number goes out as +91XXXXXXXXXX", () => {
    const form = { ...toTeacherEditForm(student), parent_phone: "9123456780" };
    expect(teacherEditPatch(student, form)).toEqual({ parent_phone: "+919123456780" });
  });

  it("the same number typed with another spacing or an email in other case is not a change", () => {
    const form = { ...toTeacherEditForm(student), parent_phone: "98765 43210", email: "AMAN@x.in" };
    expect(teacherEditPatch(student, form)).toEqual({});
  });

  it("never sends a field a teacher may not change", () => {
    const keys = new Set(Object.keys(teacherEditPatch(student, { ...toTeacherEditForm(student), name: "X", roll_no: "1", class_level: "9", phone: "1", email: "a@b.co", parent_name: "p", parent_phone: "9123456780", gender: "female" })));
    expect([...keys].sort()).toEqual(["class_level", "email", "gender", "name", "parent_name", "parent_phone", "phone", "roll_no"]);
    for (const banned of ["batch_id", "department_id", "section_id", "institute_id", "is_active"]) expect(keys.has(banned)).toBe(false);
  });
});

describe("teacherEditErrors", () => {
  const ok = toTeacherEditForm(student);
  it("accepts a normal student", () => expect(teacherEditErrors(ok)).toEqual({}));
  it("needs a name", () => expect(teacherEditErrors({ ...ok, name: "  " }).name).toMatch(/required/));
  it("refuses a name over 120 characters", () => expect(teacherEditErrors({ ...ok, name: "x".repeat(121) }).name).toBeTruthy());
  it("checks the email and the parent's mobile like the server", () => {
    expect(teacherEditErrors({ ...ok, email: "not-an-email" }).email).toBeTruthy();
    expect(teacherEditErrors({ ...ok, email: "" })).toEqual({});
    expect(teacherEditErrors({ ...ok, parent_phone: "12345" }).parent_phone).toBeTruthy();
    expect(teacherEditErrors({ ...ok, parent_phone: "5876543210" }).parent_phone).toBeTruthy();   // must start 6-9
    expect(teacherEditErrors({ ...ok, parent_phone: "" })).toEqual({});
  });
  it("refuses an unknown gender and an over-long field", () => {
    expect(teacherEditErrors({ ...ok, gender: "x" }).gender).toBeTruthy();
    expect(teacherEditErrors({ ...ok, roll_no: "1".repeat(201) }).roll_no).toBeTruthy();
  });
});

describe("teacherEditError", () => {
  it("explains a missing migration, a refusal and anything else in plain words", () => {
    expect(teacherEditError({ code: "PGRST202" })).toContain("migration 56");
    expect(teacherEditError({ code: "42501", message: "You can edit only students of a batch you teach" })).toContain("batch you teach");
    expect(teacherEditError({ code: "23505", message: "Roll number 12 is already used in this batch" })).toContain("already used");
    expect(teacherEditError({})).toContain("try again");
  });
});
