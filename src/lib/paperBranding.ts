import { supabase } from "@/integrations/supabase/client";

export const MAX_WATERMARK_TEXT_LEN = 60;
export const MAX_WATERMARK_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
export const ALLOWED_WATERMARK_IMAGE_TYPES = [
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
] as const;

export const BRANDING_STORAGE_KEY = "a4ai.paperBranding.v1";
export const LEGACY_BUILDER_BRANDING_KEY = "a4ai.testBuilder.logo";

export type PdfFontOption = "arial" | "times_new_roman";

export const PDF_FONT_OPTIONS: readonly { id: PdfFontOption; label: string }[] = [
  { id: "arial", label: "CBSE Style (Arial)" },
  { id: "times_new_roman", label: "Times New Roman" },
] as const;

export function normalizePdfFont(raw?: string | null): PdfFontOption {
  return String(raw || "").trim().toLowerCase() === "times_new_roman" ? "times_new_roman" : "arial";
}

export interface PaperBrandingState {
  logoBase64: string;
  watermarkEnabled: boolean;
  watermarkText: string;
  watermarkLogo: boolean;
  instituteName: string;
  teacherName: string;
  compactLayout: boolean;
  pdfFont: PdfFontOption;
}

const DEFAULT_BRANDING: PaperBrandingState = {
  logoBase64: "",
  watermarkEnabled: false,
  watermarkText: "",
  watermarkLogo: true,
  instituteName: "",
  teacherName: "",
  compactLayout: false,
  pdfFont: "arial",
};

export function clampWatermarkText(text: string): { value: string; truncated: boolean } {
  const cleaned = String(text || "").replace(/[\r\n\t]+/g, " ");
  if (cleaned.length <= MAX_WATERMARK_TEXT_LEN) {
    return { value: cleaned, truncated: false };
  }
  return { value: cleaned.slice(0, MAX_WATERMARK_TEXT_LEN), truncated: true };
}

export function validateWatermarkImageFile(file: File): string | null {
  const mime = (file.type || "").toLowerCase();
  const isImageType =
    (ALLOWED_WATERMARK_IMAGE_TYPES as readonly string[]).includes(mime) ||
    /\.(png|jpe?g|webp)$/i.test(file.name || "");
  if (!isImageType) {
    return "Only PNG, JPG, or WEBP images are allowed for logo/watermark.";
  }
  if (file.size > MAX_WATERMARK_IMAGE_BYTES) {
    return "Logo/watermark image must be 2 MB or smaller.";
  }
  return null;
}

export function loadBrandingPrefs(): PaperBrandingState {
  if (typeof window === "undefined") return { ...DEFAULT_BRANDING };
  try {
    const raw = window.localStorage.getItem(BRANDING_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        logoBase64: typeof parsed.logoBase64 === "string" ? parsed.logoBase64 : "",
        watermarkEnabled: Boolean(parsed.watermarkEnabled),
        watermarkText: clampWatermarkText(typeof parsed.watermarkText === "string" ? parsed.watermarkText : "").value,
        watermarkLogo: parsed.watermarkLogo !== undefined ? Boolean(parsed.watermarkLogo) : true,
        instituteName: typeof parsed.instituteName === "string" ? parsed.instituteName.slice(0, 120) : "",
        teacherName: typeof parsed.teacherName === "string" ? parsed.teacherName.slice(0, 80) : "",
        compactLayout: Boolean(parsed.compactLayout),
        pdfFont: normalizePdfFont(parsed.pdfFont),
      };
    }
    const legacy = window.localStorage.getItem(LEGACY_BUILDER_BRANDING_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy);
      return {
        logoBase64: typeof parsed.logoBase64 === "string" ? parsed.logoBase64 : "",
        watermarkEnabled: Boolean(parsed.watermarkOn),
        watermarkText: clampWatermarkText(typeof parsed.watermarkText === "string" ? parsed.watermarkText : "").value,
        watermarkLogo: parsed.watermarkLogo !== undefined ? Boolean(parsed.watermarkLogo) : true,
        instituteName: typeof parsed.instituteName === "string" ? parsed.instituteName.slice(0, 120) : "",
        teacherName: "",
        compactLayout: false,
        pdfFont: "arial",
      };
    }
  } catch {
    // Ignore storage corruption
  }
  return { ...DEFAULT_BRANDING };
}

export function saveBrandingPrefs(patch: Partial<PaperBrandingState>): PaperBrandingState {
  const next: PaperBrandingState = {
    ...loadBrandingPrefs(),
    ...patch,
  };
  next.watermarkText = clampWatermarkText(next.watermarkText).value;
  next.instituteName = String(next.instituteName || "").slice(0, 120);
  next.teacherName = String(next.teacherName || "").slice(0, 80);
  next.compactLayout = Boolean(next.compactLayout);
  next.pdfFont = normalizePdfFont(next.pdfFont);

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(BRANDING_STORAGE_KEY, JSON.stringify(next));
      // Keep Builder's legacy storage key synchronized for seamless compatibility
      window.localStorage.setItem(
        LEGACY_BUILDER_BRANDING_KEY,
        JSON.stringify({
          logoBase64: next.logoBase64,
          watermarkOn: next.watermarkEnabled,
          watermarkText: next.watermarkText,
          watermarkLogo: next.watermarkLogo,
          instituteName: next.instituteName,
        }),
      );
    } catch {
      // Ignore QuotaExceededError on large logos
    }
  }
  return next;
}

export interface TeacherProfileBranding {
  instituteName: string;
  teacherName: string;
}

let cachedUserId: string | null = null;
let cachedProfilePromise: Promise<TeacherProfileBranding | null> | null = null;

/** Clear cache (for tests or sign-out). */
export function resetTeacherBrandingProfileCache(): void {
  cachedUserId = null;
  cachedProfilePromise = null;
}

/**
 * Fetch institute/teacher names from Supabase profiles ONCE per user session.
 */
export async function fetchTeacherBrandingProfile(userId?: string | null): Promise<TeacherProfileBranding | null> {
  if (!userId) return null;
  if (cachedUserId === userId && cachedProfilePromise) {
    return cachedProfilePromise;
  }
  cachedUserId = userId;
  cachedProfilePromise = (async () => {
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("full_name, school_name")
        .eq("id", userId)
        .maybeSingle();
      if (error || !data) return null;
      return {
        instituteName: typeof data.school_name === "string" ? data.school_name.trim() : "",
        teacherName: typeof data.full_name === "string" ? data.full_name.trim() : "",
      };
    } catch {
      return null;
    }
  })();
  return cachedProfilePromise;
}

/** Resolve active watermark strings/logo consistently across preview, API and client PDF export. */
export function resolveActiveWatermark(prefs: {
  watermarkEnabled?: boolean;
  watermarkText?: string;
  watermarkLogo?: boolean;
  logoBase64?: string;
  instituteName?: string;
}): {
  watermarkText?: string;
  watermarkLogo: boolean;
  logoBase64?: string;
} {
  const cleanLogo = (prefs.logoBase64 || "").trim() || undefined;
  if (!prefs.watermarkEnabled) {
    return {
      watermarkText: undefined,
      watermarkLogo: false,
      logoBase64: cleanLogo,
    };
  }
  const fallbackText = (prefs.instituteName || "").trim();
  const rawText = (prefs.watermarkText || "").trim() || fallbackText;
  const clamped = rawText ? clampWatermarkText(rawText).value.trim() : undefined;
  return {
    watermarkText: clamped || undefined,
    watermarkLogo: Boolean((prefs.watermarkLogo ?? true) && cleanLogo),
    logoBase64: cleanLogo,
  };
}
