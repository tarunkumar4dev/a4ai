import { createContext, useContext, useEffect, useMemo, useState } from "react";

export type FontSize = "small" | "medium" | "large";

export const FONT_SIZE_OPTIONS: { value: FontSize; label: string; px: number }[] = [
  { value: "small", label: "Small", px: 14 },
  { value: "medium", label: "Medium", px: 16 },
  { value: "large", label: "Large", px: 18 },
];

// Keep in sync with the inline boot script in index.html (applies before first paint).
const STORAGE_KEY = "font-size";

type FontSizeContextValue = {
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
};

const FontSizeContext = createContext<FontSizeContextValue | undefined>(undefined);

const isFontSize = (v: unknown): v is FontSize =>
  v === "small" || v === "medium" || v === "large";

const getInitialFontSize = (): FontSize => {
  if (typeof window === "undefined") return "medium";
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isFontSize(saved)) return saved;
  } catch {
    // storage blocked (private mode etc.) — fall back to default
  }
  return "medium";
};

export function FontSizeProvider({ children }: { children: React.ReactNode }) {
  const [fontSize, setFontSizeState] = useState<FontSize>(getInitialFontSize);

  useEffect(() => {
    // Root font-size drives every rem-based size (all Tailwind text/spacing), see src/index.css.
    document.documentElement.setAttribute("data-font-size", fontSize);
    try {
      localStorage.setItem(STORAGE_KEY, fontSize);
    } catch {
      // ignore
    }
  }, [fontSize]);

  const value = useMemo<FontSizeContextValue>(
    () => ({
      fontSize,
      setFontSize: (size) => {
        if (isFontSize(size)) setFontSizeState(size);
      },
    }),
    [fontSize]
  );

  return <FontSizeContext.Provider value={value}>{children}</FontSizeContext.Provider>;
}

export function useFontSize() {
  const ctx = useContext(FontSizeContext);
  if (!ctx) throw new Error("useFontSize must be used within FontSizeProvider");
  return ctx;
}
