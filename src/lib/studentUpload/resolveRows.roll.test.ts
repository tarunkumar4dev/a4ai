// Roll numbers in a bulk upload: unique inside a class, free to repeat across classes (migration 66).
// 23 Dec 2026: a new class's roll 1-8 were all refused as "Duplicate" because another class already had them.
import { describe, expect, it } from "vitest";
import { resolveRows, type UploadContext } from "./resolveRows";

const departments = [{ id: "c10", name: "Class 10" }, { id: "c12", name: "Class 12 (Commerce)" }];
const ctx: UploadContext = { departments, sections: [], batches: [], mapping: { name: "Name", roll_no: "Roll", class_level: "Class" } };
const rows = (list: [string, string, string][]) => resolveRows(list.map(([Name, Roll, Class]) => ({ Name, Roll, Class })), ctx);

describe("roll numbers per class", () => {
  it("the same roll numbers in two different classes are fine", () => {
    const r = rows([["Ruchira", "1", "Class 10"], ["Lavanya", "2", "Class 10"], ["Aman", "1", "Class 12 (Commerce)"], ["Riya", "2", "Class 12 (Commerce)"]]);
    expect(r.map(x => x.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(r.map(x => x.payload?.roll_no)).toEqual(["1", "2", "1", "2"]);
  });

  it("the same roll twice for one class in the file: the second row says which row has it", () => {
    const r = rows([["Ruchira", "1", "Class 10"], ["Lavanya", " 1 ", "Class 10"]]);
    expect(r[0].status).toBe("ok");
    expect(r[1].status).toBe("error");
    expect(r[1].errors).toEqual(["Roll no 1 is also on row 2 for the same class"]);
  });

  it("letters are compared without case", () => {
    const r = rows([["A", "A7", "Class 10"], ["B", "a7", "Class 10"]]);
    expect(r[1].errors[0]).toMatch(/also on row 2/);
  });

  it("blank roll numbers never clash", () => {
    expect(rows([["A", "", "Class 10"], ["B", "", "Class 10"]]).map(x => x.status)).toEqual(["ok", "ok"]);
  });

  it("the same name and roll stays the existing, clearer error (not two errors)", () => {
    const r = rows([["Ruchira", "1", "Class 10"], ["Ruchira", "1", "Class 10"]]);
    expect(r[1].errors).toEqual(["Same name and roll no as row 2"]);
  });
});
