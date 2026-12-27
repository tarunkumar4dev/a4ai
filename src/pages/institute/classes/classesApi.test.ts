import { describe, expect, it } from "vitest";
import {
  createBatch, createClass, createSubject, setBatchTeacher, addTeacherToBatch, deleteBatch, explain, ClassesError,
  subjectBlockers, renameClass, deleteSubject, deleteClass,
} from "./classesApi";

type Rec = { table: string; op: string; payload?: unknown; filters: [string, unknown][]; one?: boolean };

/** Fake db: records every call; `fail` decides the error per (table, op), `rows` is what a list select returns. */
function fakeDb(
  fail: (r: Rec) => { code?: string; message: string } | null = () => null,
  counts: Record<string, number> = {},
  rows: Record<string, Array<Record<string, unknown>>> = {},
) {
  const log: Rec[] = [];
  const db = {
    from(table: string) {
      const rec: Rec = { table, op: "select", filters: [] };
      log.push(rec);
      const b: any = {
        insert: (p: unknown) => { rec.op = "insert"; rec.payload = p; return b; },
        update: (p: unknown) => { rec.op = "update"; rec.payload = p; return b; },
        delete: () => { rec.op = "delete"; return b; },
        select: (_c?: string, o?: { head?: boolean }) => { if (o?.head) rec.op = "count"; return b; },
        eq: (c: string, v: unknown) => { rec.filters.push([`eq:${c}`, v]); return b; },
        neq: (c: string, v: unknown) => { rec.filters.push([`neq:${c}`, v]); return b; },
        in: (c: string, v: unknown) => { rec.filters.push([`in:${c}`, v]); return b; },
        single: () => { rec.one = true; return b; },
        then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
          const error = fail(rec);
          const out = rec.op === "count" ? { count: counts[table] ?? 0, error }
            : rec.one ? { data: error ? null : { id: `${table}-new` }, error }
            : { data: error ? null : (rows[table] ?? []), error };
          return Promise.resolve(out).then(res, rej);
        },
      };
      return b;
    },
  };
  return { db, log };
}

describe("never swallow errors", () => {
  it("createSubject surfaces a database error (the old handleAddBatch ignored it)", async () => {
    const { db } = fakeDb(r => (r.table === "subjects" ? { code: "42501", message: "row-level security" } : null));
    await expect(createSubject(db, "i1", "c1", "Economics", [])).rejects.toThrow(/not allowed/);
  });
  it("createSubject retries once with the next free code when the code collides", async () => {
    let n = 0;
    const { db, log } = fakeDb(r => (r.table === "subjects" && n++ === 0 ? { code: "23505", message: 'duplicate key "subjects_institute_id_code_key" (code)' } : null));
    await expect(createSubject(db, "i1", "c1", "Maths", ["MATHS"])).resolves.toBe("subjects-new");
    const codes = log.filter(r => r.op === "insert").map(r => (r.payload as any).code);
    expect(codes).toHaveLength(2);
    expect(codes[0]).not.toBe(codes[1]);
  });
  it("createClass / renameClass: duplicate names get a readable message; empty names are refused before any request", async () => {
    const dup = fakeDb(() => ({ code: "23505", message: "dup" }));
    await expect(createClass(dup.db, "i1", "11th Commerce")).rejects.toThrow(/already exists/);
    const none = fakeDb();
    await expect(createClass(none.db, "i1", "   ")).rejects.toBeInstanceOf(ClassesError);
    await expect(renameClass(none.db, "c1", "")).rejects.toThrow(/required/);
    expect(none.log).toHaveLength(0);
  });
});

describe("batch = subject; the teacher is assigned to the batch only", () => {
  it("createBatch sends subject_id + class, never a free-text subject", async () => {
    const { db, log } = fakeDb();
    await createBatch(db, { instituteId: "i1", classId: "c1", className: "11th Commerce", subjectId: "s1", name: "Eco Batch A" });
    const p = log[0].payload as Record<string, unknown>;
    expect(p).toMatchObject({ institute_id: "i1", name: "Eco Batch A", subject_id: "s1", department_id: "c1", class_level: "11", is_active: true });
    expect("subject" in p).toBe(false);
  });
  it("setBatchTeacher inserts (teacher, batch) WITHOUT a subject, then removes the other teachers", async () => {
    const { db, log } = fakeDb();
    await setBatchTeacher(db, "i1", "b1", "t1");
    const ins = log.find(r => r.op === "insert")!;
    expect(ins.payload).toEqual({ institute_id: "i1", teacher_id: "t1", batch_id: "b1" });
    expect("subject_id" in (ins.payload as object)).toBe(false);
    const del = log.find(r => r.op === "delete")!;
    expect(del.filters).toContainEqual(["neq:teacher_id", "t1"]);
    expect(log.findIndex(r => r.op === "insert")).toBeLessThan(log.findIndex(r => r.op === "delete"));
  });
  it("setBatchTeacher(null) removes every teacher of the batch", async () => {
    const { db, log } = fakeDb();
    await setBatchTeacher(db, "i1", "b1", null);
    expect(log.filter(r => r.op === "insert")).toHaveLength(0);
    expect(log.find(r => r.op === "delete")!.filters.some(f => f[0] === "neq:teacher_id")).toBe(false);
  });
  it("a batch without a subject gives a clear message, and the old teacher is NOT removed", async () => {
    const { db, log } = fakeDb(r => (r.op === "insert" ? { code: "23514", message: "This batch has no subject yet. Set the batch's subject first." } : null));
    await expect(setBatchTeacher(db, "i1", "b1", "t1")).rejects.toThrow(/no subject yet/);
    expect(log.some(r => r.op === "delete")).toBe(false);
    await expect(addTeacherToBatch(db, "i1", "b1", "t1")).rejects.toThrow(/no subject yet/);
  });
  it("an already-assigned teacher (23505) is re-activated, not reported as an error", async () => {
    const { db, log } = fakeDb(r => (r.op === "insert" ? { code: "23505", message: "dup" } : null));
    await expect(addTeacherToBatch(db, "i1", "b1", "t1")).resolves.toBeUndefined();
    expect(log.some(r => r.op === "update" && (r.payload as any).is_active === true)).toBe(true);
  });
});

describe("deletes", () => {
  it("deleteBatch removes the teacher rows first, then deletes an empty batch for good", async () => {
    const { db, log } = fakeDb();
    await deleteBatch(db, "i1", "b1");
    expect(log[0].table).toBe("teaching_assignments");
    expect(log[0].op).toBe("delete");
    const batches = log.filter(r => r.table === "batches");
    expect(batches.map(r => r.op)).toEqual(["delete"]);
    expect(log.some(r => r.op === "update")).toBe(false);
  });
  it("deleteBatch keeps (hides) a batch that still holds attendance, so the database cannot cascade it away", async () => {
    const { db, log } = fakeDb(() => null, {}, { class_sessions: [{ batch_id: "b1" }] });
    await deleteBatch(db, "i1", "b1");
    const batches = log.filter(r => r.table === "batches");
    expect(batches.map(r => r.op)).toEqual(["update"]);
    expect(batches[0].payload).toEqual({ is_active: false });
  });
  it("subjectBlockers counts sessions and timetable slots (batches are handled by deleteSubject)", async () => {
    const { db, log } = fakeDb(() => null, { class_sessions: 2, timetable_slots: 1 });
    await expect(subjectBlockers(db, "s1")).resolves.toEqual({ sessions: 2, slots: 1 });
    expect(log.map(r => r.table).sort()).toEqual(["class_sessions", "timetable_slots"]);
  });

  // The bug this guards: deleteBatch used to only set is_active = false, and the tree hides those rows, so a subject
  // showing "0 batches" still had batches.subject_id pointing at it and could never be deleted.
  it("deleteSubject clears the hidden empty batches that would block it, then deletes the subject", async () => {
    const { db, log } = fakeDb(() => null, {}, { batches: [{ id: "b-dead", name: "Science Batch 1" }] });
    await deleteSubject(db, "s1");
    const purge = log.find(r => r.table === "batches" && r.op === "delete")!;
    expect(purge.filters).toContainEqual(["in:id", ["b-dead"]]);
    expect(log.some(r => r.table === "subjects" && r.op === "delete")).toBe(true);
  });
  it("deleteSubject names the batch it kept instead of deleting the subject", async () => {
    const { db, log } = fakeDb(() => null, {}, {
      batches: [{ id: "b1", name: "Eco Batch A" }],
      student_batches: [{ batch_id: "b1" }],
    });
    await expect(deleteSubject(db, "s1")).rejects.toThrow(/"Eco Batch A"/);
    expect(log.some(r => r.table === "subjects" && r.op === "delete")).toBe(false);
  });
  it("deleteClass clears hidden batches, then its subjects, then the class", async () => {
    const { db, log } = fakeDb(() => null, {}, {
      subjects: [{ id: "s1" }],
      batches: [{ id: "b-dead", name: "Mathematics Batch 1" }],
    });
    await deleteClass(db, "c1");
    const order = log.filter(r => r.op === "delete").map(r => r.table);
    expect(order).toEqual(["teaching_assignments", "batches", "subjects", "departments"]);
  });
  it("deleteClass refuses when a subject still holds attendance (the database would cascade it away)", async () => {
    const { db, log } = fakeDb(() => null, {}, {
      subjects: [{ id: "s1" }],
      batches: [],
      class_sessions: [{ subject_id: "s1" }],
    });
    await expect(deleteClass(db, "c1")).rejects.toThrow(/Attendance or a timetable/);
    expect(log.some(r => r.table === "departments" && r.op === "delete")).toBe(false);
  });
});

describe("explain", () => {
  it("maps RLS and FK errors to sentences", () => {
    expect(explain({ code: "42501", message: "x" }, "Could not X").message).toMatch(/only the institute admin/);
    expect(explain({ message: "new row violates row-level security policy" }, "Could not X").message).toMatch(/not allowed/);
    expect(explain({ code: "23503", message: "fk" }, "Could not X").message).toMatch(/still depends/);
    expect(explain(null, "Could not X").message).toMatch(/unknown error/);
  });
});
