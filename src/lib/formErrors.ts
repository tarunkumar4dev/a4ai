// What the AI Test Generator's "Fill in these fields" box says after a failed submit.
//
// react-hook-form hands over a nested errors object: { examTitle: {message}, simpleData: [ , {topic: {message}}] }.
// Zod's own text for a missing value is just "Required", which does not say WHICH field, so the sentence is chosen by
// the field's path (and the row number), not by the message.

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec => !!v && typeof v === "object";

/** Messages that mean "nothing was given" (zod's default for an undefined value). */
const isBareRequired = (m: string) => /^required$/i.test(m.trim());

const TOP_LEVEL: Record<string, string> = {
  examTitle: "Enter an exam title (at least 3 letters)",
  board: "Choose a board",
  classGrade: "Choose a class",
  subject: "Choose a subject",
  simpleData: "Add at least one row",
  ncertChapters: "Choose at least one chapter",
  qCount: "Choose how many questions (1-100)",
};

const ROW_FIELD: Record<string, (n: number, message: string) => string> = {
  topic: (n) => `Row ${n}: choose a chapter`,
  quantity: (n) => `Row ${n}: choose how many questions (1-50)`,
  marks: (n) => `Row ${n}: choose the marks each question carries (1-10)`,
  difficulty: (n) => `Row ${n}: choose a difficulty`,
  format: (n) => `Row ${n}: choose a question type`,
  subtopic: (n) => `Row ${n}: check the subtopic`,
  id: (n) => `Row ${n}: remove this row and add it again`,
};

function describeMessage(label: string, message: string): string {
  return isBareRequired(message) ? `${label}: required` : message;
}

/** One short sentence per problem, in form order, no repeats. */
export function describeFormErrors(errors: unknown): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (s && !out.includes(s)) out.push(s);
  };
  if (!isRec(errors)) return out;

  for (const [key, node] of Object.entries(errors)) {
    if (!isRec(node)) continue;
    if (Array.isArray(node)) {
      // simpleData: one entry per row (a row without a problem is undefined / empty)
      node.forEach((row, i) => {
        if (!isRec(row)) return;
        let found = false;
        for (const [field, err] of Object.entries(row)) {
          if (!isRec(err)) continue;
          found = true;
          const message = typeof err.message === "string" ? err.message : "";
          const make = ROW_FIELD[field];
          add(make ? make(i + 1, message) : describeMessage(`Row ${i + 1} ${field}`, message || "check this row"));
        }
        if (!found && typeof (row as Rec).message === "string") add(`Row ${i + 1}: ${(row as Rec).message}`);
      });
      if (typeof (node as unknown as Rec).message === "string") add(TOP_LEVEL[key] ?? String((node as unknown as Rec).message));
      continue;
    }
    const message = typeof node.message === "string" ? node.message : "";
    if (TOP_LEVEL[key]) add(TOP_LEVEL[key]);
    else if (message) add(describeMessage(key, message));
    else {
      // a nested object (a section we do not know): fall back to its own messages, with the path
      for (const [sub, err] of Object.entries(node)) {
        if (isRec(err) && typeof err.message === "string") add(describeMessage(`${key} ${sub}`, err.message));
      }
    }
  }
  return out;
}
