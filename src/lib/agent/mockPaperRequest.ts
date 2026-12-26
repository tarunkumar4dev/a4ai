// The in-browser mock agent (mock.ts, dev and tests only) reads a paper request here. A teacher may type or say it in
// English, Hindi (Devanagari) or Hinglish; the mock finds the class, subject, chapter number, number of questions and
// difficulty with small word lists (no language model) and leaves a field null when it cannot find it, so mock.ts keeps
// its default for that field. A number may be a digit ("3"), a word ("three", "teen", "तीन") or an ordinal ("3rd", "third",
// "teesra", "तीसरा"). Pure and without imports besides types, so it is unit tested on its own.
import type { Blueprint, BlueprintSection } from "./types";

export type Difficulty = "easy" | "medium" | "hard" | "mixed";
export interface PaperRequest {
  classGrade: number | null;
  subject: string | null;
  chapter: number | null;
  count: number | null;
  difficulty: Difficulty | null;
}

/** One spelling for the variants teachers and speech-to-text produce: lower case, Latin digits, chandrabindu = anusvara
 *  (पाँच = पांच), no nukta, and doubled Latin vowels folded (teesra = tisra, paanch = panch, wa = va). The word lists below
 *  go through the same function, so a list can be written in the natural spelling. */
const fold = (s: string): string => s.normalize("NFC").toLowerCase()
  .replace(/[​-‍]/g, "")
  .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966))
  .replace(/ँ/g, "ं")
  .replace(/़/g, "")
  .replace(/aa/g, "a").replace(/ee/g, "i").replace(/oo/g, "u").replace(/w/g, "v");
const words = (list: string): Set<string> => new Set(list.split(" ").map(fold));

// ---- numbers ------------------------------------------------------------------------------------------------
const CARDINAL_WORDS: [number, string][] = [
  [1, "ek एक one"], [2, "do दो two"], [3, "teen tin तीन three"], [4, "char चार four"], [5, "panch paanch पांच पाँच five"],
  [6, "chhe chhah chhey छह छः छे six"], [7, "saat sat सात seven"], [8, "aath ath आठ eight"], [9, "nau नौ nine"],
  [10, "das dus दस ten"], [11, "gyarah ग्यारह eleven"], [12, "barah बारह twelve"], [13, "terah तेरह thirteen"],
  [14, "chaudah चौदह fourteen"], [15, "pandrah पंद्रह पन्द्रह fifteen"], [16, "solah सोलह sixteen"], [17, "satrah सत्रह seventeen"],
  [18, "atharah अठारह eighteen"], [19, "unnis उन्नीस nineteen"], [20, "bees बीस twenty"], [25, "pachchis pachis पच्चीस पचीस"],
  [30, "tees तीस thirty"], [35, "paintis पैंतीस"], [40, "chalis चालीस forty"], [45, "paintalis पैंतालीस"], [50, "pachas पचास fifty"],
];
/** "first" .. "sixteenth", and the Hindi ordinals that are not "<number>वां" (1-4 and 6). The rest are built below. */
const ORDINAL_WORDS: [number, string][] = [
  [1, "first pehla pehle pehli pahla pahle pahli पहला पहले पहली"], [2, "second doosra doosre doosri dusra dusre dusri दूसरा दूसरे दूसरी"],
  [3, "third teesra teesre teesri tisra tisre tisri तीसरा तीसरे तीसरी"], [4, "fourth chautha chauthe chauthi चौथा चौथे चौथी"],
  [5, "fifth"], [6, "sixth chhatha chhathe chhathi छठा छठे छठी"], [7, "seventh"], [8, "eighth"], [9, "ninth"], [10, "tenth"],
  [11, "eleventh"], [12, "twelfth"], [13, "thirteenth"], [14, "fourteenth"], [15, "fifteenth"], [16, "sixteenth"],
];
/** Hindi and Hinglish "<number> + vां / vi / ve ...": panchva, dasvi, ग्यारहवीं, सातवें. Folded spellings (w = v, ee = i). */
const ORDINAL_SUFFIXES = ["वां", "वा", "वीं", "वी", "वें", "वे", "va", "vi", "van", "vin", "ve", "ven"].map(fold);
const EN_TENS = words("twenty thirty forty fifty");
const EN_UNITS = words("one two three four five six seven eight nine");

const CARDINAL = new Map<string, number>();
for (const [n, list] of CARDINAL_WORDS) for (const w of list.split(" ")) CARDINAL.set(fold(w), n);
const ORDINAL = new Map<string, number>();
for (const [n, list] of ORDINAL_WORDS) for (const w of list.split(" ")) ORDINAL.set(fold(w), n);

function wordNumber(w: string): { n: number; ord: boolean } | null {
  const c = CARDINAL.get(w);
  if (c !== undefined) return { n: c, ord: false };
  const o = ORDINAL.get(w);
  if (o !== undefined) return { n: o, ord: true };
  for (const suffix of ORDINAL_SUFFIXES) {
    if (w.length <= suffix.length || !w.endsWith(suffix)) continue;
    const stem = CARDINAL.get(w.slice(0, -suffix.length));
    if (stem !== undefined && stem >= 5) return { n: stem, ord: true }; // 1-4 are irregular and listed above
  }
  return null;
}

// ---- tokens -------------------------------------------------------------------------------------------------
/** `w` the folded word, `n` its number when it is one (digit, word or ordinal), `ord` when it is an ordinal. */
interface Tok { w: string; n: number | null; ord: boolean }

// A number with an ordinal ending ("10th", "3rd", "10वीं", "10vi") is one token; "20questions" is two. \b does not work
// for Devanagari, so words are runs of letters and combining marks.
const TOKEN = /(\d+)(?!\d)(st|nd|rd|th|वां|वा|वीं|वी|वें|वे|va|vi|van|vin|ve|ven)?(?![\p{L}\p{M}])|[\p{L}\p{M}]+|\d+/gu;

function tokenize(text: string): Tok[] {
  const toks: Tok[] = [];
  for (const m of fold(text).matchAll(TOKEN)) {
    if (m[1] !== undefined) toks.push({ w: m[0], n: Number(m[1]), ord: m[2] !== undefined });
    else if (/^\d/.test(m[0])) toks.push({ w: m[0], n: Number(m[0]), ord: false });
    else { const v = wordNumber(m[0]); toks.push({ w: m[0], n: v ? v.n : null, ord: v ? v.ord : false }); }
  }
  // English "twenty five" is one number (Hindi and Hinglish numbers are one word each)
  for (let i = 0; i < toks.length - 1; i++) {
    if (EN_TENS.has(toks[i].w) && EN_UNITS.has(toks[i + 1].w)) {
      toks.splice(i, 2, { w: `${toks[i].w} ${toks[i + 1].w}`, n: toks[i].n! + toks[i + 1].n!, ord: false });
    }
  }
  return toks;
}

// ---- word lists ---------------------------------------------------------------------------------------------
const CLASS_WORDS = words("class grade std standard कक्षा क्लास kaksha klas");
const CHAPTER_WORDS = words("chapter chapters ch chap lesson अध्याय पाठ adhyay adhyaya paath");
const NUMBER_FILLER = words("no number num nambar नंबर नम्बर संख्या क्रमांक क्र");
const COUNT_WORDS = words("question questions ques qs qn qns q प्रश्न प्रश्नों सवाल सवालों sawal sawalon swal prashn prashnon");
const DIFFICULTY_WORDS: [Difficulty, Set<string>][] = [
  ["easy", words("easy simple asan saral sahaj आसान सरल सहज")],
  ["medium", words("medium moderate normal average madhyam मध्यम मीडियम")],
  ["hard", words("hard difficult tough challenging kathin mushkil कठिन मुश्किल")],
  ["mixed", words("mixed mix mishrit मिश्रित")],
]; // whole words only: "difficulty" and "कठिनाई" are not "difficult" and "कठिन"
const SCIENCE = words("science vigyan विज्ञान");
const SUBJECT_WORDS: [string, Set<string>][] = [
  ["Mathematics", words("maths math mathematics ganit गणित")],
  ["Science", SCIENCE],
  ["English", words("english angrezi अंग्रेजी अंग्रेज़ी")],
  ["Hindi", words("hindi हिंदी हिन्दी")],
];
const SOCIAL = words("social samajik सामाजिक"); // + science = Social Science
const SOCIAL_SCIENCE_WORD = words("sst");
const LANGUAGE_SUFFIX = words("me mein men mai में"); // "hindi mein paper" names the language of the paper, not the subject

const PAPER_NOUNS = words("paper पेपर प्रश्नपत्र");
const TEST_NOUNS = words("test टेस्ट exam परीक्षा quiz क्विज");
const MAKE_VERBS = words("make create generate build prepare banao bana banado banade banaiye banayiye banaiyega banaen bnao bna bnado "
  + "banana tayyar taiyar tyar chahiye chahie chaiye बनाओ बना बनाइए बनाइये बनाईए बनाईये बनाएं बनाना बनादो तैयार जनरेट चाहिए चाहिये");
const HOW_MANY = words("kitne kitna kitni many कितने कितना कितनी");

const inRange = (n: number | null, lo: number, hi: number): n is number => n !== null && n >= lo && n <= hi;

// ---- the parser ---------------------------------------------------------------------------------------------
/** Class, subject, chapter number, question count and difficulty found in `text`; null for what is not there. */
export function parsePaperRequest(text: string): PaperRequest {
  const toks = tokenize(text);
  const used = new Set<number>(); // a number answers one field only ("class 10 questions" is not 10 questions)
  const word = (i: number) => toks[i]?.w ?? "";
  const num = (i: number): number | null => (i >= 0 && i < toks.length && !used.has(i) ? toks[i].n : null);
  const skipFiller = (i: number) => { while (NUMBER_FILLER.has(word(i))) i++; return i; };

  // chapter: "teesra chapter", "3rd chapter", "तीसरा अध्याय" (an ordinal before the word), else "chapter 3", "अध्याय तीन" (the
  // number after it, unless that number is the count of the next phrase: "chapter, 20 question")
  let chapter: number | null = null;
  for (let i = 0; i < toks.length && chapter === null; i++) {
    if (!CHAPTER_WORDS.has(word(i))) continue;
    const j = skipFiller(i + 1);
    const at = toks[i - 1]?.ord && inRange(num(i - 1), 1, 40) ? i - 1 : inRange(num(j), 1, 40) && !COUNT_WORDS.has(word(j + 1)) ? j : -1;
    if (at >= 0) { chapter = num(at); used.add(at); }
  }

  // class: "class 10", "कक्षा दस", then "10th class", "दसवीं कक्षा"; without the word, an ordinal alone ("10th maths ka paper")
  let classGrade: number | null = null;
  for (let i = 0; i < toks.length && classGrade === null; i++) {
    if (!CLASS_WORDS.has(word(i))) continue;
    const at = [skipFiller(i + 1), i - 1].find((x) => inRange(num(x), 1, 12));
    if (at !== undefined) { classGrade = num(at); used.add(at); }
  }
  if (classGrade === null) {
    const at = toks.findIndex((t, x) => t.ord && !used.has(x) && inRange(t.n, 1, 12));
    if (at >= 0) { classGrade = toks[at].n; used.add(at); }
  }

  // number of questions: the number right before "questions" / "प्रश्न" / "sawal"
  let count: number | null = null;
  for (let i = 1; i < toks.length && count === null; i++) {
    if (COUNT_WORDS.has(word(i)) && !toks[i - 1].ord && inRange(num(i - 1), 1, 99)) { count = num(i - 1); used.add(i - 1); }
  }

  // subject: the first one named. "English" and "Hindi" after "in" or before "mein" are the language of the paper.
  let subject: string | null = null;
  for (let i = 0; i < toks.length && subject === null; i++) {
    const w = word(i);
    if (SOCIAL_SCIENCE_WORD.has(w) || (SOCIAL.has(w) && SCIENCE.has(word(i + 1)))) { subject = "Social Science"; break; }
    for (const [name, list] of SUBJECT_WORDS) {
      if (!list.has(w)) continue;
      const isLanguage = (name === "English" || name === "Hindi") && (LANGUAGE_SUFFIX.has(word(i + 1)) || word(i - 1) === "in");
      if (!isLanguage) subject = name;
    }
  }

  // difficulty: one word names it; two different ones ("easy aur hard") make it mixed
  const found = DIFFICULTY_WORDS.filter(([, list]) => toks.some((t) => list.has(t.w))).map(([d]) => d);
  const difficulty: Difficulty | null = found.length === 0 ? null : found.length === 1 ? found[0] : "mixed";

  return { classGrade, subject, chapter, count, difficulty };
}

/** True when `text` asks for a paper. The original phrases ("test banao", "paper banao") always do; otherwise a paper word
 *  with a make-verb ("पेपर बनाओ", "paper bana do", "make a paper"), a paper word with a chapter or a count, or a chapter
 *  together with a count ("Class 10 Maths, Chapter 3, 20 questions"). "how many tests did they make" is not a request. */
export function isPaperRequest(text: string, req: PaperRequest = parsePaperRequest(text)): boolean {
  if (/test banao|paper bana|paper generate/.test(text.toLowerCase())) return true;
  const ws = tokenize(text).map((t) => t.w);
  if (ws.some((w) => HOW_MANY.has(w))) return false;
  const paper = ws.some((w) => PAPER_NOUNS.has(w));
  const test = ws.some((w) => TEST_NOUNS.has(w));
  const make = ws.some((w) => MAKE_VERBS.has(w));
  return ((paper || test) && make) || (paper && (req.chapter !== null || req.count !== null)) || (req.chapter !== null && req.count !== null);
}

// ---- the blueprint ------------------------------------------------------------------------------------------
/** NCERT Class 10 Mathematics chapters (the same names the syllabus data uses); other class and subject pairs get "Chapter N". */
const CLASS10_MATHS = [
  "Real Numbers", "Polynomials", "Pair of Linear Equations in Two Variables", "Quadratic Equations", "Arithmetic Progressions", "Triangles",
  "Coordinate Geometry", "Introduction to Trigonometry", "Some Applications of Trigonometry", "Circles", "Areas Related to Circles",
  "Surface Areas and Volumes", "Statistics", "Probability",
];

/** The mock's paper layout for `count` questions: half MCQs of 1 mark, a quarter short answers of 3, the rest long answers of 5.
 *  8 questions (also when no count was asked) is the original 4 + 2 + 2 = 20 marks. */
export function sectionsFor(count: number | null): BlueprintSection[] {
  const n = count ?? 8;
  const a = Math.round(n / 2), b = Math.round(n / 4);
  const all: BlueprintSection[] = [
    { section: "A", qtype: "mcq", count: a, marks_each: 1 },
    { section: "B", qtype: "short_answer", count: b, marks_each: 3 },
    { section: "C", qtype: "long_answer", count: n - a - b, marks_each: 5 },
  ];
  return all.filter((s) => s.count > 0);
}

export type BlueprintFields = Omit<Blueprint, "seq" | "request_id" | "type" | "draft_id" | "needs_confirmation">;

/** What the blueprint card shows for `req`. A field the request did not name keeps the mock's original blueprint
 *  (Class 10 Mathematics, Chapter 8, medium, 8 questions, 20 marks, 45 min). Total marks always equal the sum of the
 *  sections, so the Confirm button is enabled. */
export function blueprintFor(req: PaperRequest): BlueprintFields {
  const class_grade = req.classGrade ?? 10;
  const subject = req.subject ?? "Mathematics";
  const sections = sectionsFor(req.count);
  const total_marks = Math.round(sections.reduce((sum, s) => sum + s.count * s.marks_each, 0) * 100) / 100;
  const isClass10Maths = class_grade === 10 && subject === "Mathematics";
  const chapter_number = req.chapter ?? (isClass10Maths ? 8 : null);
  const chapters = chapter_number === null ? [] : [isClass10Maths && CLASS10_MATHS[chapter_number - 1] ? CLASS10_MATHS[chapter_number - 1] : `Chapter ${chapter_number}`];
  return {
    class_grade, subject, chapters, total_marks, duration_min: Math.max(10, Math.round((total_marks * 2.25) / 5) * 5), sections,
    question_count: sections.reduce((n, s) => n + s.count, 0), difficulty: req.difficulty ?? "medium", chapter_number,
  };
}
