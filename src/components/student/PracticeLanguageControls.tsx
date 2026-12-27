import type { BookmarkLanguage, PracticeLanguage } from "@/lib/practiceApi";
import { FOCUS_RING } from "@/components/student/ui";
import { cn } from "@/lib/utils";

const LANG_OPTIONS: ReadonlyArray<{ id: PracticeLanguage; label: string }> = [
  { id: "en", label: "English" },
  { id: "hi", label: "हिन्दी (Hindi)" },
];

export function PracticeLanguageToggle({
  value,
  onChange,
  label = "Practice language",
  compact = false,
}: {
  value: PracticeLanguage;
  onChange: (next: PracticeLanguage) => void;
  label?: string;
  compact?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F5F6F8] p-1">
      {LANG_OPTIONS.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => { if (!active) onChange(opt.id); }}
            className={cn(
              "inline-flex items-center rounded-md font-semibold transition-colors",
              compact ? "h-7 px-2.5 text-[12px]" : "h-8 px-3 text-[12.5px]",
              active ? "bg-[#14243A] text-white shadow-xs" : "text-[#5D6570] hover:text-[#1B1B1B]",
              FOCUS_RING,
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function PracticeLanguageBadge({
  lang,
  rawLanguage,
}: {
  lang: BookmarkLanguage | PracticeLanguage;
  rawLanguage?: string | null;
}) {
  if (lang === "hi") {
    return (
      <span className="inline-flex items-center rounded-full border border-[#BFD6F6] bg-[#EEF4FD] px-2 py-0.5 text-[11px] font-semibold text-[#1D4F99]">
        हिन्दी (Hindi)
      </span>
    );
  }
  if (lang === "unknown") {
    return (
      <span className="inline-flex items-center rounded-full border border-[#F1C4C9] bg-[#FBEBED] px-2 py-0.5 text-[11px] font-semibold text-[#A92532]">
        Unsupported ({rawLanguage || "unknown"})
      </span>
    );
  }
  if (lang === "legacy") {
    return (
      <span className="inline-flex items-center rounded-full border border-[#E5E7EB] bg-[#F5F6F8] px-2 py-0.5 text-[11px] font-semibold text-[#5D6570]">
        English (Legacy)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-[#E5E7EB] bg-[#F5F6F8] px-2 py-0.5 text-[11px] font-semibold text-[#5D6570]">
      English
    </span>
  );
}
