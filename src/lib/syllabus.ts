import { CBSE_MATHS_SYLLABUS_RAW } from "./mathsSyllabusData";

export interface MathsTopicItem {
  id: string;
  name: string;
  subtopics: string[];
  assessment_scope: string;
  in_cbse_syllabus: boolean;
  verified: boolean;
  note?: string | null;
}

export interface MathsChapterItem {
  id: string;
  number: number;
  ncert_chapter_no: number | null;
  name: string;
  name_hi?: string | null;
  db_chapter?: string | null;
  unit_id?: string | null;
  unit_name?: string | null;
  unit_marks?: number | null;
  aliases: string[];
  legacy_ids: string[];
  assessment_scope: string;
  has_ncert_chunks: boolean;
  topics: MathsTopicItem[];
  subtopics: string[];
}

export interface MathsUnitItem {
  id: string;
  number: number;
  roman: string;
  name: string;
  marks: number;
  chapters: MathsChapterItem[];
}

export interface MathsCourseProfile {
  code: string;
  name: string;
  typology_note?: string;
}

export interface MathsClassSyllabus {
  class_grade: string;
  title: string;
  total_marks: number;
  internal_assessment_marks: number;
  canonical_chapter_count: number;
  chapter_weightage_note?: string | null;
  courses: MathsCourseProfile[];
  selected_course: MathsCourseProfile | null;
  units: MathsUnitItem[];
  chapters: MathsChapterItem[];
  formative_only_chapters: MathsChapterItem[];
}

export interface MathsSyllabusPayload {
  ok: boolean;
  session: string;
  subject: string;
  source_urls: string[];
  include_formative: boolean;
  include_out_of_syllabus: boolean;
  classes: Record<string, MathsClassSyllabus>;
  subtopics_by_key: Record<string, string[]>;
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  "०": "0", "१": "1", "२": "2", "३": "3", "४": "4",
  "५": "5", "६": "6", "७": "7", "८": "8", "९": "9",
};

const ROMAN_MAP: Record<string, number> = {
  i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7,
  viii: 8, ix: 9, x: 10, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15,
};

export function canonicalizeClassGrade(classLevel: string): string {
  const cleaned = cleanUnicodeText(String(classLevel || ""));
  const m = cleaned.match(/(\d+)/);
  return m ? m[1] : "";
}

export function isMathsSubjectName(subject: string): boolean {
  const s = (subject || "").trim().toLowerCase();
  return s === "mathematics" || s === "maths" || s === "math";
}

export function isSyncedMathsClass(subject: string, classLevel: string): boolean {
  if (!isMathsSubjectName(subject)) return false;
  const cls = canonicalizeClassGrade(classLevel);
  return cls === "10" || cls === "11" || cls === "12";
}

export function makeSubtopicKey(classNum: string, chapterId: string): string {
  return `${canonicalizeClassGrade(classNum) || classNum}:${chapterId}`;
}

export function cleanUnicodeText(text: string): string {
  if (!text) return "";
  let s = String(text).replace(/[\u200B-\u200F\u202A-\u202E\uFEFF\u00AD]/g, "");
  for (const [dev, asc] of Object.entries(DEVANAGARI_DIGITS)) {
    s = s.split(dev).join(asc);
  }
  s = s
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
  return s.replace(/\s+/g, " ").trim();
}

function hasWordOrDevanagari(val: string): boolean {
  for (let i = 0; i < val.length; i++) {
    const code = val.charCodeAt(i);
    if (
      (code >= 48 && code <= 57) ||
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      (code >= 0x0900 && code <= 0x097f)
    ) {
      return true;
    }
  }
  return false;
}

export function normalizeMathsKey(name: string): string {
  let s = cleanUnicodeText(name).toLowerCase().replace(/&/g, " and ");
  const stripped = s.replace(/^\s*(?:chapter|ch|अध्याय)[\s.\-:–—]*(?:\d{1,2}|[ivx]{1,4})[\s.):\-–—]*/i, "");
  if (hasWordOrDevanagari(stripped)) {
    s = stripped;
  }
  const strippedNum = s.replace(/^\d{1,2}\s*[.):\-–—\s]+/, "");
  if (hasWordOrDevanagari(strippedNum)) {
    s = strippedNum;
  }
  s = s.replace(/([a-z])s\b/g, "$1");
  return s.replace(/[.,:;!?()\[\]{}'"\/\\\-_]+/g, " ").replace(/\s+/g, " ").trim();
}

function filterTopics(
  topics: readonly any[],
  includeFormative: boolean,
  includeOutOfSyllabus: boolean
): MathsTopicItem[] {
  const out: MathsTopicItem[] = [];
  for (const t of topics || []) {
    const scope = t.assessment_scope || "summative";
    const inCb = t.in_cbse_syllabus !== false;
    if (scope === "formative_only" && !includeFormative) continue;
    if (!inCb && !includeOutOfSyllabus) continue;
    out.push({
      id: t.id,
      name: t.name,
      subtopics: [...(t.subtopics || [])],
      assessment_scope: scope,
      in_cbse_syllabus: inCb,
      verified: t.verified !== false,
      note: t.note ?? null,
    });
  }
  return out;
}

export function buildFallbackMathsPayload(options?: {
  classGrade?: string;
  course?: string | null;
  includeFormative?: boolean;
  includeOutOfSyllabus?: boolean;
}): MathsSyllabusPayload {
  const raw = CBSE_MATHS_SYLLABUS_RAW as any;
  const includeFormative = Boolean(options?.includeFormative);
  const includeOutOfSyllabus = Boolean(options?.includeOutOfSyllabus);
  const reqClass = options?.classGrade ? canonicalizeClassGrade(options.classGrade) : "";
  const targetClasses = reqClass && raw.classes[reqClass] ? [reqClass] : ["10", "11", "12"];

  const classesOut: Record<string, MathsClassSyllabus> = {};
  const subtopicsByKey: Record<string, string[]> = {};

  for (const cls of targetClasses) {
    const clsRaw = raw.classes[cls];
    if (!clsRaw) continue;
    const allChapters: MathsChapterItem[] = [];
    const unitsOut: MathsUnitItem[] = [];

    for (const u of clsRaw.units || []) {
      const uChapters: MathsChapterItem[] = [];
      for (const ch of u.chapters || []) {
        const topics = filterTopics(ch.topics || [], includeFormative, includeOutOfSyllabus);
        const subtopics: string[] = [];
        for (const t of topics) {
          for (const st of t.subtopics) {
            if (!subtopics.includes(st)) subtopics.push(st);
          }
        }
        const entry: MathsChapterItem = {
          id: ch.id,
          number: ch.number,
          ncert_chapter_no: ch.ncert_chapter_no ?? null,
          name: ch.name,
          name_hi: ch.name_hi ?? null,
          db_chapter: ch.db_chapter ?? null,
          unit_id: u.id,
          unit_name: u.name,
          unit_marks: u.marks,
          aliases: [...(ch.aliases || [])],
          legacy_ids: [...(ch.legacy_ids || [])],
          assessment_scope: ch.assessment_scope || "summative",
          has_ncert_chunks: ch.has_ncert_chunks !== false,
          topics,
          subtopics,
        };
        uChapters.push(entry);
        allChapters.push(entry);
        subtopicsByKey[makeSubtopicKey(cls, ch.id)] = subtopics;
      }
      unitsOut.push({
        id: u.id,
        number: u.number,
        roman: u.roman,
        name: u.name,
        marks: u.marks,
        chapters: uChapters,
      });
    }

    const formativeChaptersOut: MathsChapterItem[] = [];
    if (includeFormative) {
      for (const ch of clsRaw.formative_only_chapters || []) {
        const topics = filterTopics(ch.topics || [], true, includeOutOfSyllabus);
        const subtopics = topics.flatMap((t) => t.subtopics);
        const entry: MathsChapterItem = {
          id: ch.id,
          number: ch.number,
          ncert_chapter_no: ch.ncert_chapter_no ?? null,
          name: ch.name,
          name_hi: ch.name_hi ?? null,
          db_chapter: ch.db_chapter ?? null,
          unit_id: ch.unit_id ?? null,
          unit_name: ch.unit_name ?? null,
          unit_marks: null,
          aliases: [...(ch.aliases || [])],
          legacy_ids: [...(ch.legacy_ids || [])],
          assessment_scope: "formative_only",
          has_ncert_chunks: ch.has_ncert_chunks === true,
          topics,
          subtopics,
        };
        formativeChaptersOut.push(entry);
        allChapters.push(entry);
        subtopicsByKey[makeSubtopicKey(cls, ch.id)] = subtopics;
      }
    }

    allChapters.sort((a, b) => (a.number ?? 999) - (b.number ?? 999) || a.name.localeCompare(b.name));
    const courses: MathsCourseProfile[] = [...(clsRaw.courses || [])];
    const selectedCourse =
      courses.find((c) => c.code === options?.course || c.name.toLowerCase() === (options?.course || "").toLowerCase()) ||
      courses[0] ||
      null;

    classesOut[cls] = {
      class_grade: cls,
      title: clsRaw.title,
      total_marks: clsRaw.total_marks,
      internal_assessment_marks: clsRaw.internal_assessment_marks,
      canonical_chapter_count: clsRaw.canonical_chapter_count,
      chapter_weightage_note: clsRaw.chapter_weightage_note ?? null,
      courses,
      selected_course: selectedCourse,
      units: unitsOut,
      chapters: allChapters,
      formative_only_chapters: formativeChaptersOut,
    };
  }

  return {
    ok: true,
    session: raw.session,
    subject: raw.subject,
    source_urls: Array.isArray(raw.source_urls)
      ? [...raw.source_urls]
      : Object.values(raw.source_urls || {}).map(String),
    include_formative: includeFormative,
    include_out_of_syllabus: includeOutOfSyllabus,
    classes: classesOut,
    subtopics_by_key: subtopicsByKey,
  };
}

export function resolveMathsChapterInSyllabus(
  classSyllabus: MathsClassSyllabus | null | undefined,
  rawChapter: string
): MathsChapterItem | null {
  if (!classSyllabus || !rawChapter) return null;
  const cleaned = cleanUnicodeText(rawChapter);
  if (!cleaned) return null;
  const normReq = normalizeMathsKey(cleaned);

  for (const ch of classSyllabus.chapters) {
    if (cleaned.toLowerCase() === ch.id.toLowerCase()) return ch;
    const candidates = [ch.name, ch.name_hi, ch.db_chapter, ...(ch.aliases || []), ...(ch.legacy_ids || [])];
    for (const cand of candidates) {
      if (!cand) continue;
      const candClean = cleanUnicodeText(cand);
      if (cleaned.toLowerCase() === candClean.toLowerCase()) return ch;
      const candNorm = normalizeMathsKey(candClean);
      if (normReq && candNorm && (normReq === candNorm || normReq.replace(/\s+/g, "") === candNorm.replace(/\s+/g, ""))) {
        return ch;
      }
    }
    const numMatch = cleaned.match(/^\s*(?:chapter|ch|अध्याय)?[\s.\-:]*(\d{1,2}|[ivx]{1,4})[.\s]*$/i);
    if (numMatch) {
      const tok = numMatch[1].toLowerCase();
      const num = /^\d+$/.test(tok) ? Number(tok) : ROMAN_MAP[tok];
      if (num && (ch.ncert_chapter_no === num || ch.number === num)) {
        return ch;
      }
    }
  }
  return null;
}

export function getSubtopicsForMathsChapter(
  classSyllabus: MathsClassSyllabus | null | undefined,
  rawChapter: string,
  subtopicsByKey?: Record<string, string[]> | null
): string[] {
  const ch = resolveMathsChapterInSyllabus(classSyllabus, rawChapter);
  if (!ch || !classSyllabus) return [];
  const key = makeSubtopicKey(classSyllabus.class_grade, ch.id);
  if (subtopicsByKey && key in subtopicsByKey) {
    return subtopicsByKey[key];
  }
  return ch.subtopics || [];
}
