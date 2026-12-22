import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import TeacherStudentEditModal from "./TeacherStudentEditModal";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabaseClient", () => ({ supabase: { rpc } }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const student = { id: "s1", name: "Aman Verma", roll_no: "12", class_level: "Class 10", parent_phone: "+919876543210", gender: "male" };

let host: HTMLElement;
let root: Root;
const onSaved = vi.fn();
const onClose = vi.fn();
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  rpc.mockReset(); toast.success.mockReset(); toast.error.mockReset(); onSaved.mockReset(); onClose.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root.render(createElement(TeacherStudentEditModal, { student, onSaved, onClose })); });
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

const field = (id: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`)!;
const typeInto = (id: string, value: string) => act(() => {
  const el = field(id);
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
});
const saveButton = () => [...host.querySelectorAll("button")].find((b) => /^(Save|No changes|Saving)/.test(b.textContent || ""))!;

it("opens with every detail filled in and nothing to save", () => {
  expect(field("te-name").value).toBe("Aman Verma");
  expect(field("te-roll").value).toBe("12");
  expect(field("te-pphone").value).toBe("9876543210");
  expect(field("te-gender").value).toBe("male");
  expect(saveButton().textContent).toBe("No changes");
  expect(saveButton().disabled).toBe(true);
});

it("saves only the changed fields through teacher_edit_student and reports them", async () => {
  rpc.mockResolvedValue({ data: {}, error: null });
  typeInto("te-roll", "15");
  typeInto("te-email", "aman@x.in");
  await act(async () => { saveButton().click(); });
  expect(rpc).toHaveBeenCalledWith("teacher_edit_student", { p_student_id: "s1", p_patch: { roll_no: "15", email: "aman@x.in" } });
  expect(onSaved).toHaveBeenCalledWith({ roll_no: "15", email: "aman@x.in" });
  expect(onClose).toHaveBeenCalled();
  expect(toast.success).toHaveBeenCalled();
});

it("sends the parent's number as +91 and clears a field that was emptied", async () => {
  rpc.mockResolvedValue({ data: {}, error: null });
  typeInto("te-pphone", "9123456780");
  typeInto("te-class", "");
  await act(async () => { saveButton().click(); });
  expect(rpc.mock.calls[0][1].p_patch).toEqual({ parent_phone: "+919123456780", class_level: null });
});

it("does not call the server for an invalid form and shows what is wrong", async () => {
  typeInto("te-name", "");
  await act(async () => { saveButton().click(); });
  expect(rpc).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Name is required");
  typeInto("te-name", "Aman");
  typeInto("te-pphone", "123");
  await act(async () => { saveButton().click(); });
  expect(rpc).not.toHaveBeenCalled();
  expect(host.textContent).toContain("valid 10-digit");
});

it("keeps the dialog open and the values typed when the server refuses", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "23505", message: "Roll number 15 is already used in this batch" } });
  typeInto("te-roll", "15");
  await act(async () => { saveButton().click(); });
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("already used"));
  expect(onClose).not.toHaveBeenCalled();
  expect(onSaved).not.toHaveBeenCalled();
  expect(field("te-roll").value).toBe("15");
});

it("never offers batch, department or section: a teacher cannot move a student or make a batch", () => {
  const text = host.textContent || "";
  expect(text).not.toMatch(/department|section|new batch|create batch/i);
  expect(host.querySelector("#te-dept, #te-section, #te-batch")).toBeNull();
});
