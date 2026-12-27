import { useId } from "react";
import { Lock, Sparkles, CheckCircle2, X } from "lucide-react";
import {
  AchievementBadge as AchievementBadgeItem,
  BADGE_TIER_PALETTES,
  BadgeTier,
  NewlyUnlockedBadge,
  getNextBadgeTarget,
} from "@/lib/achievements";
import { S } from "@/components/student/ui";
import { cn } from "@/lib/utils";

const CREST_SIZE_PX = {
  xs: 18,
  sm: 24,
  md: 44,
  lg: 64,
} as const;

function thresholdLabel(count: number): string {
  if (count >= 2500) return "2.5K";
  if (count >= 1000) return "1K";
  return String(count);
}

export function BadgeCrestSvg({
  tier,
  milestoneCount,
  unlocked = true,
  size = "md",
  className,
}: {
  tier: BadgeTier;
  milestoneCount?: number;
  unlocked?: boolean;
  size?: keyof typeof CREST_SIZE_PX;
  className?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const px = CREST_SIZE_PX[size];
  const palette = BADGE_TIER_PALETTES[tier];
  const label = milestoneCount
    ? thresholdLabel(milestoneCount)
    : tier === "bronze"
      ? "100"
      : tier === "silver"
        ? "500"
        : tier === "gold"
          ? "1K"
          : "2.5K";

  // Octagonal / hexagonal faceted shield silhouettes inspired by competitive coding badges
  const isShield = tier === "silver" || tier === "gold";
  const outerPath = isShield
    ? "M24 2.5L42 10.5V26C42 35.5 33.8 42.5 24 46C14.2 42.5 6 35.5 6 26V10.5L24 2.5Z"
    : tier === "platinum"
      ? "M24 2L44 16L37 42H11L4 16L24 2Z"
      : "M24 2.5L42.5 13.25V34.75L24 45.5L5.5 34.75V13.25L24 2.5Z";

  const innerPath = isShield
    ? "M24 6.5L38 12.8V25.5C38 32.8 31.6 38.4 24 41.3C16.4 38.4 10 32.8 10 25.5V12.8L24 6.5Z"
    : tier === "platinum"
      ? "M24 6.5L39.2 17.2L33.8 37.8H14.2L8.8 17.2L24 6.5Z"
      : "M24 6.8L38.6 15.2V32.8L24 41.2L9.4 32.8V15.2L24 6.8Z";

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn("inline-block shrink-0 select-none", className)}
    >
      <defs>
        <linearGradient id={`metal-${uid}`} x1="6" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={unlocked ? palette.highlight : "#E2E8F0"} />
          <stop offset="50%" stopColor={unlocked ? palette.primary : "#94A3B8"} />
          <stop offset="100%" stopColor={unlocked ? palette.shadow : "#64748B"} />
        </linearGradient>
        <linearGradient id={`core-${uid}`} x1="10" y1="8" x2="38" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={unlocked ? "#1E293B" : "#475569"} />
          <stop offset="100%" stopColor={unlocked ? "#0F172A" : "#334155"} />
        </linearGradient>
      </defs>

      <path
        d={outerPath}
        fill={`url(#metal-${uid})`}
        stroke={unlocked ? palette.rim : "#94A3B8"}
        strokeWidth="1.6"
        strokeLinejoin="round"
        opacity={unlocked ? 1 : 0.45}
      />
      <path
        d={innerPath}
        fill={`url(#core-${uid})`}
        stroke={unlocked ? palette.highlight : "#CBD5E1"}
        strokeWidth="1"
        strokeOpacity={unlocked ? 0.65 : 0.3}
        strokeLinejoin="round"
        opacity={unlocked ? 1 : 0.55}
      />

      {/* Crown accent star for Gold & Platinum */}
      {(tier === "gold" || tier === "platinum") && size !== "xs" ? (
        <path
          d="M24 10.5L25.4 13.8L29 14.2L26.2 16.6L27 20.1L24 18.2L21 20.1L21.8 16.6L19 14.2L22.6 13.8L24 10.5Z"
          fill={unlocked ? palette.highlight : "#CBD5E1"}
          opacity={unlocked ? 0.95 : 0.4}
        />
      ) : null}

      {size !== "xs" ? (
        <text
          x="24"
          y={tier === "gold" || tier === "platinum" ? "31.5" : "27.5"}
          textAnchor="middle"
          fill={unlocked ? "#F8FAFC" : "#CBD5E1"}
          fontSize={label.length >= 4 ? "9.5" : "11.5"}
          fontWeight="800"
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
          letterSpacing="-0.03em"
        >
          {label}
        </text>
      ) : (
        <circle
          cx="24"
          cy="24"
          r="5"
          fill={unlocked ? palette.highlight : "#E2E8F0"}
          opacity={unlocked ? 0.9 : 0.4}
        />
      )}
    </svg>
  );
}

export function BadgeTierPill({
  tier,
  className,
}: {
  tier: BadgeTier | null | undefined;
  className?: string;
}) {
  if (!tier || !(tier in BADGE_TIER_PALETTES)) return null;
  const palette = BADGE_TIER_PALETTES[tier];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold",
        className,
      )}
      style={{
        backgroundColor: palette.badgeBg,
        color: palette.badgeText,
        borderColor: palette.badgeBorder,
      }}
      title={`${palette.label} achievement tier unlocked`}
    >
      <BadgeCrestSvg tier={tier} unlocked size="xs" />
      <span>{palette.label}</span>
    </span>
  );
}

export function BadgeShowcase({
  uniqueCorrectCount,
  badges,
  compact = false,
}: {
  uniqueCorrectCount: number;
  badges: AchievementBadgeItem[];
  compact?: boolean;
}) {
  const { nextBadge, remaining, progressPct } = getNextBadgeTarget(uniqueCorrectCount, badges);
  const unlockedCount = badges.filter((b) => b.unlocked).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold" style={{ color: S.navy }}>
            Practice Milestone Badges
          </p>
          <p className="text-xs" style={{ color: S.muted }}>
            Earned strictly on unique verified correct NCERT questions ({uniqueCorrectCount.toLocaleString("en-IN")} solved)
          </p>
        </div>
        <span
          className="rounded-full border px-2.5 py-0.5 text-xs font-semibold tabular-nums"
          style={{ borderColor: S.line, backgroundColor: S.soft, color: S.ink }}
        >
          {unlockedCount} / {badges.length} unlocked
        </span>
      </div>

      {nextBadge ? (
        <div
          className="rounded-xl border p-3"
          style={{ borderColor: S.line, backgroundColor: "#FAFAF9" }}
        >
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium" style={{ color: S.ink }}>
              Next milestone: <strong>{nextBadge.title}</strong> ({nextBadge.milestone_count.toLocaleString("en-IN")} unique solves)
            </span>
            <span className="font-semibold tabular-nums" style={{ color: S.navy }}>
              {remaining.toLocaleString("en-IN")} to go
            </span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${progressPct}%`,
                backgroundColor: BADGE_TIER_PALETTES[nextBadge.tier].primary,
              }}
            />
          </div>
        </div>
      ) : (
        <div
          className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium"
          style={{ borderColor: "#BBF7D0", backgroundColor: "#F0FDF4", color: S.emeraldDark }}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>All NCERT milestone tiers unlocked. Exceptional mastery!</span>
        </div>
      )}

      <div className={cn("grid gap-3", compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4")}>
        {badges.map((badge) => {
          const palette = BADGE_TIER_PALETTES[badge.tier];
          const pct = Math.min(100, Math.round((uniqueCorrectCount / badge.milestone_count) * 100));
          return (
            <div
              key={badge.badge_key}
              className={cn(
                "flex min-w-0 flex-col justify-between rounded-xl border p-3.5 transition-colors",
                badge.unlocked ? "bg-white" : "bg-slate-50/70",
              )}
              style={{
                borderColor: badge.unlocked ? palette.badgeBorder : S.line,
              }}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <BadgeCrestSvg
                  tier={badge.tier}
                  milestoneCount={badge.milestone_count}
                  unlocked={badge.unlocked}
                  size={compact ? "sm" : "md"}
                />
                {badge.unlocked ? (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: palette.badgeBg,
                      color: palette.badgeText,
                      borderColor: palette.badgeBorder,
                    }}
                  >
                    <CheckCircle2 className="h-3 w-3" /> Unlocked
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500">
                    <Lock className="h-3 w-3" /> {pct}%
                  </span>
                )}
              </div>

              <div className="mt-3">
                <p className="text-sm font-semibold" style={{ color: badge.unlocked ? S.ink : "#475569" }}>
                  {badge.title}
                </p>
                <p className="mt-0.5 text-xs leading-relaxed" style={{ color: S.muted }}>
                  {badge.subtitle}
                </p>
              </div>

              <div className="mt-3 border-t pt-2 text-[11px]" style={{ borderColor: "#F1F5F9", color: S.muted }}>
                {badge.unlocked && badge.unlocked_at ? (
                  <span>
                    Earned{" "}
                    {new Date(badge.unlocked_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}
                  </span>
                ) : (
                  <span className="tabular-nums">
                    {Math.min(uniqueCorrectCount, badge.milestone_count).toLocaleString("en-IN")} /{" "}
                    {badge.milestone_count.toLocaleString("en-IN")} unique solved
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function BadgeUnlockBanner({
  badges,
  onDismiss,
}: {
  badges: NewlyUnlockedBadge[];
  onDismiss: () => void;
}) {
  if (!badges.length) return null;
  const primary = badges[badges.length - 1];
  const palette = BADGE_TIER_PALETTES[primary.tier];

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 shadow-sm"
      style={{
        backgroundColor: palette.badgeBg,
        borderColor: palette.badgeBorder,
      }}
    >
      <div className="flex items-center gap-3">
        <BadgeCrestSvg
          tier={primary.tier}
          milestoneCount={primary.milestone_count}
          unlocked
          size="md"
        />
        <div>
          <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide" style={{ color: palette.badgeText }}>
            <Sparkles className="h-3.5 w-3.5" />
            New Achievement Unlocked
          </p>
          <p className="text-sm font-semibold" style={{ color: S.ink }}>
            {primary.title} — {primary.milestone_count.toLocaleString("en-IN")} Unique NCERT Solves
          </p>
          <p className="text-xs" style={{ color: S.muted }}>
            {primary.subtitle}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="inline-flex items-center gap-1 rounded-lg border bg-white px-3 py-1.5 text-xs font-semibold hover:bg-slate-50"
        style={{ borderColor: palette.badgeBorder, color: S.ink }}
      >
        <X className="h-3.5 w-3.5" /> Dismiss
      </button>
    </div>
  );
}
