// A checked (marked) copy must never come back in as a question paper, answer key or student copy: it carries the
// old marks and remarks, so the scheme built from it is wrong and different every time (28 Dec 2026).

/** Written into every marked copy's PDF properties, so a renamed one is still recognised. */
export const MARKED_COPY_TAG = "a4ai-marked-copy";

/** markedCopyFileName ends "_marked.pdf"; phones add " (2)" or "_1" when the same name is saved again. */
const MARKED_NAME = /_marked(?=[ _.()-])/i;

export const markedCopyRefusal = (name: string) =>
  `${name} is a checked copy that already has marks on it. Upload the original question paper or the student's `
  + "clean copy.";

export async function isMarkedCopy(file: File): Promise<boolean> {
  if (!(file.type === "application/pdf" || /\.pdf$/i.test(file.name))) return false;
  if (MARKED_NAME.test(file.name)) return true;
  // the PDF's properties are written after its pages, so the end of the file is enough
  const tail = file.slice(Math.max(0, file.size - 65536));
  const text = await new Promise<string>(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => resolve("");            // unreadable here: the upload itself will say so
    reader.readAsText(tail, "latin1");
  });
  return text.includes(MARKED_COPY_TAG);
}
