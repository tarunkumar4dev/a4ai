export type BadgeTier = "bronze" | "silver" | "gold" | "platinum";

export interface AchievementBadge {
  badge_key: string;
  tier: BadgeTier;
  title: string;
  subtitle: string;
  milestone_count: number;
  sort_order: number;
  unlocked: boolean;
  unlocked_at: string | null;
  unlock_seen_at: string | null;
}

export interface AchievementsPayload {
  unique_correct_count: number;
  highest_tier: BadgeTier | null;
  unseen_count: number;
  badges: AchievementBadge[];
}

export interface NewlyUnlockedBadge {
  badge_key: string;
  tier: BadgeTier;
  title: string;
  subtitle: string;
  milestone_count: number;
}

export interface TierPalette {
  label: string;
  primary: string;
  highlight: string;
  shadow: string;
  rim: string;
  badgeBg: string;
  badgeText: string;
  badgeBorder: string;
}

export const BADGE_TIER_PALETTES: Record<BadgeTier, TierPalette> = {
  bronze: {
    label: "Bronze",
    primary: "#B87333",
    highlight: "#E6B17A",
    shadow: "#7C4716",
    rim: "#9A5B22",
    badgeBg: "#FFF7ED",
    badgeText: "#9A3412",
    badgeBorder: "#FDBA74",
  },
  silver: {
    label: "Silver",
    primary: "#94A3B8",
    highlight: "#E2E8F0",
    shadow: "#475569",
    rim: "#64748B",
    badgeBg: "#F8FAFC",
    badgeText: "#334155",
    badgeBorder: "#CBD5E1",
  },
  gold: {
    label: "Gold",
    primary: "#D4A017",
    highlight: "#FDE68A",
    shadow: "#92400E",
    rim: "#B45309",
    badgeBg: "#FEFCE8",
    badgeText: "#854D0E",
    badgeBorder: "#FDE047",
  },
  platinum: {
    label: "Platinum",
    primary: "#38BDF8",
    highlight: "#E0F2FE",
    shadow: "#1E293B",
    rim: "#0284C7",
    badgeBg: "#F0F9FF",
    badgeText: "#0F172A",
    badgeBorder: "#7DD3FC",
  },
};

export const ACHIEVEMENT_CATALOG: ReadonlyArray<
  Omit<AchievementBadge, "unlocked" | "unlocked_at" | "unlock_seen_at">
> = [
  {
    badge_key: "practice_bronze_100",
    tier: "bronze",
    title: "Bronze Scholar",
    subtitle: "Solve 100 unique verifiable NCERT questions correctly.",
    milestone_count: 100,
    sort_order: 1,
  },
  {
    badge_key: "practice_silver_500",
    tier: "silver",
    title: "Silver Solver",
    subtitle: "Solve 500 unique verifiable NCERT questions correctly.",
    milestone_count: 500,
    sort_order: 2,
  },
  {
    badge_key: "practice_gold_1000",
    tier: "gold",
    title: "Gold Master",
    subtitle: "Solve 1,000 unique verifiable NCERT questions correctly.",
    milestone_count: 1000,
    sort_order: 3,
  },
  {
    badge_key: "practice_platinum_2500",
    tier: "platinum",
    title: "Platinum Grandmaster",
    subtitle: "Solve 2,500 unique verifiable NCERT questions correctly.",
    milestone_count: 2500,
    sort_order: 4,
  },
];

export function buildAchievementsFromCount(uniqueCorrectCount: number): AchievementsPayload {
  const safeCount = Math.max(0, Math.floor(uniqueCorrectCount || 0));
  const badges: AchievementBadge[] = ACHIEVEMENT_CATALOG.map((def) => ({
    ...def,
    unlocked: safeCount >= def.milestone_count,
    unlocked_at: null,
    unlock_seen_at: null,
  }));
  const highest = [...badges].reverse().find((b) => b.unlocked)?.tier ?? null;
  return {
    unique_correct_count: safeCount,
    highest_tier: highest,
    unseen_count: 0,
    badges,
  };
}

export function getNextBadgeTarget(
  uniqueCorrectCount: number,
  badges: AchievementBadge[],
): {
  currentBadge: AchievementBadge | null;
  nextBadge: AchievementBadge | null;
  remaining: number;
  progressPct: number;
} {
  const sorted = [...badges].sort((a, b) => a.sort_order - b.sort_order);
  const currentBadge = [...sorted].reverse().find((b) => b.unlocked) ?? null;
  const nextBadge = sorted.find((b) => !b.unlocked) ?? null;
  if (!nextBadge) {
    return { currentBadge, nextBadge: null, remaining: 0, progressPct: 100 };
  }
  const prevMilestone = currentBadge?.milestone_count ?? 0;
  const span = Math.max(1, nextBadge.milestone_count - prevMilestone);
  const progress = Math.max(0, uniqueCorrectCount - prevMilestone);
  return {
    currentBadge,
    nextBadge,
    remaining: Math.max(0, nextBadge.milestone_count - uniqueCorrectCount),
    progressPct: Math.min(100, Math.round((progress / span) * 100)),
  };
}
