// "Add pages" on a copy: order of the saved list, how many database writes, what happens when a page or the save fails,
// and that overlapping calls (page after page from the camera) never overwrite each other.
import { describe, expect, it, vi } from "vitest";
import { addSheetPages, createSheetPageList, type AddSheetPagesDeps, type AddSheetPagesHooks } from "./addSheetPages";
import type { PageResult, PreparedUpload } from "./copyCheckerApi";

const tick = () => new Promise<void>(r => setTimeout(r, 0));
const file = (n: string) => new File(["x"], n);
const prepared = (name: string): PreparedUpload => ({ blob: new Blob(["x"]), ext: "jpg", type: "image/jpeg", name });
const ok = (path: string): PageResult => ({ ok: true, path, prepared: prepared(path) });
const fail = (message: string): PageResult => ({ ok: false, error: new Error(message) });

/** uploadPages whose files finish when the test says: finish[i](result) */
function controlled() {
  const finish: ((r: PageResult) => void)[] = [];
  const uploadPages: AddSheetPagesDeps["uploadPages"] = (_u, _s, jobs, opts) => {
    const results: PageResult[] = new Array(jobs.length);
    return new Promise(resolve => {
      let left = jobs.length;
      jobs.forEach((_, i) => { finish[i] = r => { results[i] = r; opts.onResult?.(i, r); if (--left === 0) resolve(results); }; });
    });
  };
  return { uploadPages, finish };
}

function setup(initial: string[] = [], save?: (pages: string[]) => Promise<void>) {
  const saves: string[][] = [];
  const onSaved = vi.fn();
  const list = createSheetPageList(initial, save ?? (async pages => { saves.push(pages); }), onSaved);
  const hooks = { onFileError: vi.fn(), onSaveError: vi.fn(), onFile: vi.fn() } satisfies AddSheetPagesHooks;
  const run = (files: File[], deps: AddSheetPagesDeps) =>
    addSheetPages({ files, userId: "u", sessionId: "s", sheetId: "sh" }, hooks, deps, list);
  return { saves, onSaved, list, hooks, run };
}

describe("addSheetPages", () => {
  it("keeps the pages in the order the files were picked, even when they finish backwards", async () => {
    const { saves, run, list, onSaved } = setup(["old"]);
    const c = controlled();
    const done = run([file("1"), file("2"), file("3")], c);
    c.finish[2](ok("p3")); await tick();
    c.finish[0](ok("p1")); await tick();
    c.finish[1](ok("p2"));
    await done;
    expect(list.value()).toEqual(["old", "p1", "p2", "p3"]);             // base first, then pick order
    expect(saves.at(-1)).toEqual(["old", "p1", "p2", "p3"]);
    expect(onSaved).toHaveBeenLastCalledWith(["old", "p1", "p2", "p3"]);
  });

  it("saves in as few writes as possible when uploads finish together", async () => {
    const slow = new Promise<void>(r => setTimeout(r, 15));
    const saves: string[][] = [];
    const { run } = setup([], async pages => { saves.push(pages); await slow; });
    const c = controlled();
    const done = run(Array.from({ length: 6 }, (_, i) => file(String(i))), c);
    for (let i = 0; i < 6; i++) c.finish[i](ok(`p${i}`));                // a burst
    await done;
    expect(saves.length).toBeLessThanOrEqual(2);                         // not six
    expect(saves.at(-1)).toEqual(["p0", "p1", "p2", "p3", "p4", "p5"]);
  });

  it("a page that fails is reported with its file, and the other pages are still saved", async () => {
    const { saves, run, hooks } = setup();
    const c = controlled();
    const done = run([file("a.jpg"), file("b.jpg"), file("c.jpg")], c);
    c.finish[0](ok("p1")); c.finish[1](fail("Upload failed: too big")); c.finish[2](ok("p3"));
    await done;
    expect(hooks.onFileError).toHaveBeenCalledTimes(1);
    expect((hooks.onFileError.mock.calls[0][0] as Error).message).toBe("Upload failed: too big");
    expect((hooks.onFileError.mock.calls[0][1] as File).name).toBe("b.jpg");   // the teacher is told WHICH file
    expect(saves.at(-1)).toEqual(["p1", "p3"]);
  });

  it("when every page fails nothing is written and nothing is reported as saved", async () => {
    const { saves, run, hooks, onSaved, list } = setup(["keep"]);
    const c = controlled();
    const done = run([file("a"), file("b")], c);
    c.finish[0](fail("x")); c.finish[1](fail("y"));
    await done;
    expect(saves).toEqual([]);
    expect(onSaved).not.toHaveBeenCalled();
    expect(hooks.onFileError).toHaveBeenCalledTimes(2);
    expect(list.value()).toEqual(["keep"]);
  });

  it("never reports a page list the database does not have", async () => {
    const { run, hooks, onSaved } = setup(["old"], async () => { throw new Error("db down"); });
    const c = controlled();
    const done = run([file("a"), file("b")], c);
    c.finish[0](ok("p1")); c.finish[1](ok("p2"));
    await done;
    expect(onSaved).not.toHaveBeenCalled();
    expect(hooks.onSaveError).toHaveBeenCalledTimes(1);
    expect((hooks.onSaveError.mock.calls[0][0] as Error).message).toBe("db down");
  });

  it("a save that fails once is healed by the next page, with no error shown", async () => {
    let n = 0; const saves: string[][] = [];
    const { run, hooks, onSaved } = setup([], async pages => { if (++n === 1) throw new Error("blip"); saves.push(pages); });
    const c = controlled();
    const done = run([file("a"), file("b")], c);
    c.finish[0](ok("p1")); await tick();
    c.finish[1](ok("p2"));
    await done;
    expect(hooks.onSaveError).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenLastCalledWith(["p1", "p2"]);
  });

  it("tells the screen about every file as it finishes (to move the progress along)", async () => {
    const { run, hooks } = setup();
    const c = controlled();
    const done = run([file("a"), file("b")], c);
    c.finish[1](ok("p2")); c.finish[0](fail("x"));
    await done;
    expect(hooks.onFile.mock.calls.map(call => call[0])).toEqual([1, 0]);
  });

  it("a screen callback that throws cannot lose an uploaded page", async () => {
    const { run, hooks, saves } = setup();
    hooks.onFile.mockImplementation(() => { throw new Error("preview failed"); });
    const c = controlled();
    const done = run([file("a")], c);
    c.finish[0](ok("p1"));
    await done;
    expect(saves.at(-1)).toEqual(["p1"]);
  });

  it("uploads every file into this copy's own folder", async () => {
    const { run } = setup();
    const uploadPages = vi.fn<AddSheetPagesDeps["uploadPages"]>(async (_u, _s, jobs) => jobs.map((_, i) => ok(`p${i}`)));
    await run([file("a"), file("b")], { uploadPages });
    expect(uploadPages).toHaveBeenCalledWith("u", "s", [expect.objectContaining({ folder: "sheets/sh" }), expect.objectContaining({ folder: "sheets/sh" })], expect.anything());
  });

  it("passes a PDF's compression progress through", async () => {
    const { list, hooks } = setup();
    const onPdf = vi.fn();
    const uploadPages: AddSheetPagesDeps["uploadPages"] = async (_u, _s, _j, opts) => { opts.onPdf?.({ kind: "progress", name: "a.pdf", page: 1, pages: 9 }); return []; };
    await addSheetPages({ files: [], userId: "u", sessionId: "s", sheetId: "sh" }, { ...hooks, onPdf }, { uploadPages }, list);
    expect(onPdf).toHaveBeenCalledWith({ kind: "progress", name: "a.pdf", page: 1, pages: 9 });
  });

  it("if the uploader itself fails, every file is reported and the list is not left busy", async () => {
    const { run, hooks, list } = setup(["keep"]);
    await run([file("a"), file("b")], { uploadPages: async () => { throw new Error("pool crashed"); } });
    expect(hooks.onFileError).toHaveBeenCalledTimes(2);
    list.adopt(["fresh"]);                                               // idle again: it accepts the screen's list
    expect(list.value()).toEqual(["fresh"]);
  });
});

describe("one list per copy (page after page from the camera)", () => {
  it("overlapping calls never overwrite each other's pages", async () => {
    const { saves, run, list } = setup(["base"]);
    const a = controlled(), b = controlled();
    const doneA = run([file("a")], a);
    const doneB = run([file("b")], b);                                    // started while A is still uploading
    b.finish[0](ok("pb")); await tick();                                  // B finishes FIRST
    a.finish[0](ok("pa"));
    await Promise.all([doneA, doneB]);
    // A was picked first, so its page comes first; neither page was lost
    expect(list.value()).toEqual(["base", "pa", "pb"]);
    expect(saves.at(-1)).toEqual(["base", "pa", "pb"]);
    expect(saves.every(s => s.includes("base"))).toBe(true);
  });

  it("counts places claimed by running uploads towards the page limit", () => {
    const { list } = setup(["a", "b"]);
    list.reserve(3);
    expect(list.size()).toBe(5);
    expect(list.value()).toEqual(["a", "b"]);                             // nothing is saved for them yet
  });

  it("adopts the screen's list only when nothing is uploading or being saved", async () => {
    const { list, run } = setup(["a"]);
    const c = controlled();
    const done = run([file("x")], c);
    list.adopt(["z"]);                                                    // an upload is running: ignored
    expect(list.value()).toEqual(["a"]);
    c.finish[0](ok("px"));
    await done;
    list.adopt(["a", "px", "other"]);                                     // idle: taken
    expect(list.value()).toEqual(["a", "px", "other"]);
  });

  it("forgets a removed page, including one still waiting for its save", async () => {
    const { list, run } = setup(["a", "b"]);
    const c = controlled();
    const done = run([file("x")], c);
    c.finish[0](ok("px"));
    await done;
    list.forget("b"); list.forget("px");
    expect(list.value()).toEqual(["a"]);
  });
});
