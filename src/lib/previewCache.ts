import type { PdfFontOption } from "./paperBranding";

export interface PreviewPayloadSpec {
  mode: "paper" | "answer_key";
  examTitle: string;
  paperDate?: string;
  board: string;
  classGrade: string;
  subject: string;
  questions: any[];
  includeAnswers: boolean;
  includeExplanations: boolean;
  template: string;
  documentType: "test" | "assignment";
  compactLayout: boolean;
  pdfFont: PdfFontOption;
  teacherName?: string | null;
  instituteName?: string | null;
  duration?: string | null;
  topic?: string | null;
  logoBase64?: string | null;
  watermarkText?: string | null;
  watermarkLogo?: boolean;
}

export interface CachedPreviewEntry {
  key: string;
  /** Stored as immutable Uint8Array backing store; slice before passing to pdf.js worker so buffer is never detached. */
  bytes: Uint8Array;
  blob: Blob;
  source: "server" | "fallback";
  cacheStatus?: string;
  durationMs?: number;
  createdAt: number;
}

const MAX_CACHE_ENTRIES = 16;
const CACHE_TTL_MS = 5 * 60 * 1000;

const previewCache = new Map<string, CachedPreviewEntry>();
const inflightRequests = new Map<string, Promise<CachedPreviewEntry>>();

/** Fast non-cryptographic dual 32-bit FNV/Murmur fingerprint (instant for 50+ question papers on UI thread). */
export function fastStringFingerprint(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

export function buildPreviewClientKey(userId: string | undefined, spec: PreviewPayloadSpec): string {
  const scope = userId ? `u:${userId}` : "anon";
  const logoSig = spec.logoBase64 ? `${spec.logoBase64.length}:${fastStringFingerprint(spec.logoBase64.slice(0, 256) + spec.logoBase64.slice(-128))}` : "";
  const qSig = fastStringFingerprint(
    JSON.stringify(
      (spec.questions || []).map((q: any) => ({
        id: q?.id || "",
        p: q?.position || 0,
        t: q?.text || q?.question_text || "",
        o: q?.options || [],
        a: q?.correctAnswer || q?.correct_answer || "",
        e: q?.explanation || q?.solution || "",
        m: q?.marks || 1,
        f: q?.format || "",
        s: q?.section || "",
        or: Boolean(q?.isOr || q?.is_or || q?._is_or),
        img: q?.imageUrl || q?.image_url || "",
        qt: q?.question_table || q?.questionTable || null,
        at: q?.answer_table || q?.answerTable || null,
        sp: q?.sub_parts || q?.subParts || null,
      })),
    ),
  );
  return [
    scope,
    spec.mode,
    spec.template,
    spec.documentType,
    spec.mode === "paper" && spec.compactLayout ? "C1" : "C0",
    spec.pdfFont,
    spec.includeAnswers ? "A1" : "A0",
    spec.includeExplanations ? "E1" : "E0",
    spec.examTitle || "",
    spec.board || "",
    spec.classGrade || "",
    spec.subject || "",
    spec.paperDate || "",
    spec.teacherName || "",
    spec.instituteName || "",
    spec.duration || "",
    spec.topic || "",
    spec.watermarkText || "",
    spec.watermarkLogo ? "WL1" : "WL0",
    logoSig,
    qSig,
  ].join("|");
}

export function getCachedPreview(key: string): CachedPreviewEntry | null {
  const hit = previewCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.createdAt > CACHE_TTL_MS) {
    previewCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  previewCache.delete(key);
  previewCache.set(key, hit);
  return hit;
}

export function setCachedPreview(entry: CachedPreviewEntry): void {
  if (previewCache.has(entry.key)) {
    previewCache.delete(entry.key);
  } else if (previewCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey !== undefined) previewCache.delete(oldestKey);
  }
  previewCache.set(entry.key, entry);
}

export function clearPreviewCache(): void {
  previewCache.clear();
  inflightRequests.clear();
}

export async function getOrLoadPreview(
  key: string,
  loader: () => Promise<Omit<CachedPreviewEntry, "key" | "createdAt">>,
): Promise<CachedPreviewEntry> {
  const existing = getCachedPreview(key);
  if (existing) return existing;

  const inflight = inflightRequests.get(key);
  if (inflight) return inflight;

  const promise = (async () => {
    try {
      const data = await loader();
      const entry: CachedPreviewEntry = {
        ...data,
        key,
        createdAt: Date.now(),
      };
      setCachedPreview(entry);
      return entry;
    } finally {
      inflightRequests.delete(key);
    }
  })();

  inflightRequests.set(key, promise);
  return promise;
}
