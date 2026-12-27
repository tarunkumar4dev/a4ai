// src/components/checker/addSheetPages.ts
// "Add pages" on one student's copy: several photos / PDFs are prepared and uploaded a few at a time, and the copy's
// page list is saved with as few database writes as possible. Kept out of CheckSessionView so it can be tested.
//
// Order: the pages of a call are in the order its files were picked, however the uploads finish; a later call's pages
// come after an earlier call's.
// One list per copy: a teacher who photographs page after page starts a new call while the last upload is still
// running. Every call adds to the SAME list through ONE writer, so a call can never save a list that is missing the
// pages of another call (each used to start from the pages it saw when it began and overwrite the others').
// Safety: the list is only reported as saved (onSaved) after the database has it, so the screen never shows a page
// the copy does not have; a failed save is retried on the next page and once more at the end.

import { createLatestWriter } from "@/lib/uploadPool";
import type { PageResult, PdfShrinkEvent, UploadJob } from "./copyCheckerApi";

export interface SheetPageList {
  /** claims `count` places at the end of the list for files that are about to upload; returns the first place */
  reserve(count: number): number;
  /** the file for place `place` is done: its path (saved at once) or nothing (it failed: the place stays empty) */
  settle(place: number, path?: string): void;
  /** a page was removed elsewhere (the screen's own delete): forget it without writing */
  forget(path: string): void;
  /** take the list the screen was given; ignored while an upload or a save is running */
  adopt(pages: readonly string[]): void;
  /** waits for the last save; if that failed it tries once more, then throws */
  flush(): Promise<void>;
  /** the pages, in order */
  value(): string[];
  /** pages saved or on their way (places claimed by uploads still running count): for the page limit */
  size(): number;
}

/** `save` stores the list in the database; `onSaved` is told afterwards. */
export function createSheetPageList(
  initial: readonly string[],
  save: (pages: string[]) => Promise<void>,
  onSaved: (pages: string[]) => void,
): SheetPageList {
  let base = [...initial];
  const places: (string | undefined)[] = [];
  let open = 0;                                   // reserved places not settled yet
  const value = () => [...base, ...places.filter((p): p is string => !!p)];
  const writer = createLatestWriter<string[]>(async pages => {
    await save(pages);
    onSaved(pages);
  });
  return {
    reserve(count) {
      const first = places.length;
      for (let i = 0; i < count; i++) places.push(undefined);
      open += count;
      return first;
    },
    settle(place, path) {
      open = Math.max(0, open - 1);
      if (!path) return;
      places[place] = path;
      writer.push(value());                      // coalesced: a burst of finished uploads is one or two writes
    },
    forget(path) {
      base = base.filter(p => p !== path);
      places.forEach((p, i) => { if (p === path) places[i] = undefined; });
    },
    adopt(pages) {
      if (open > 0 || writer.busy()) return;
      base = [...pages];
      places.length = 0;
    },
    flush: () => writer.flush(),
    value,
    size: () => base.length + places.length,
  };
}

export interface AddSheetPagesArgs {
  files: readonly File[];
  userId: string;
  sessionId: string;
  sheetId: string;
}

export interface AddSheetPagesHooks {
  /** one file is done (uploaded or failed), in completion order */
  onFile?: (index: number, result: PageResult) => void;
  /** a file that could not be prepared or uploaded */
  onFileError: (error: unknown, file: File) => void;
  /** the pages are uploaded but the list could not be saved */
  onSaveError: (error: unknown) => void;
  /** progress of a big PDF being made smaller */
  onPdf?: (event: PdfShrinkEvent) => void;
}

export interface AddSheetPagesDeps {
  uploadPages: (userId: string, sessionId: string, jobs: UploadJob[],
                opts: { onPdf?: AddSheetPagesHooks["onPdf"]; onResult?: (i: number, r: PageResult) => void }) => Promise<PageResult[]>;
}

/** Uploads the files into the copy's list. Resolves when they are all done and the list is saved (or the save failed
 *  and was reported). Never throws for one bad file. */
export async function addSheetPages(args: AddSheetPagesArgs, hooks: AddSheetPagesHooks, deps: AddSheetPagesDeps,
                                    list: SheetPageList): Promise<void> {
  const { files, userId, sessionId, sheetId } = args;
  const first = list.reserve(files.length);
  const jobs: UploadJob[] = files.map(file => ({ file, folder: `sheets/${sheetId}` }));
  const settled = new Set<number>();
  const unsettled = () => files.map((_, i) => i).filter(i => !settled.has(i));
  try {
    await deps.uploadPages(userId, sessionId, jobs, {
      onPdf: hooks.onPdf,
      onResult: (i, result) => {
        settled.add(i);
        // the page is recorded FIRST: whatever the screen does with the news, a stored file is never left out
        list.settle(first + i, result.ok ? result.path : undefined);
        try {
          hooks.onFile?.(i, result);
          if (!result.ok) hooks.onFileError(result.error, files[i]);
        } catch { /* a faulty screen callback must not lose a page */ }
      },
    });
  } catch (error) {
    // uploadPages does not reject; if a replacement does, the files that never reported count as failed
    for (const i of unsettled()) hooks.onFileError(error, files[i]);
  } finally {
    // a place that never settled must not hold the list as "busy" for ever
    for (const i of unsettled()) list.settle(first + i);
  }
  try {
    await list.flush();
  } catch (error) {
    hooks.onSaveError(error);
  }
}
