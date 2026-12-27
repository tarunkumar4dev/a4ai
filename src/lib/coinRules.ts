// Shared coin economy constants and transaction event metadata.
// Note: actual coin awarding happens strictly on the server (Postgres SECURITY DEFINER RPCs).
// Contest rewards (+10 per correct contest question) are documented for future activation and remain INACTIVE.

export type CoinEventType =
  | "PRACTICE_CORRECT"
  | "CONTEST_CORRECT"
  | "BONUS"
  | "ADJUSTMENT"
  | "REVERSAL";

export interface CoinRuleSpec {
  key: "PRACTICE_CORRECT" | "CONTEST_CORRECT";
  coins: number;
  active: boolean;
  label: string;
  summary: string;
}

export const COIN_RULES: Record<"PRACTICE_CORRECT" | "CONTEST_CORRECT", CoinRuleSpec> = {
  PRACTICE_CORRECT: {
    key: "PRACTICE_CORRECT",
    coins: 1,
    active: true,
    label: "Practice question solved",
    summary: "+1 coin for each uniquely solved verifiable practice question (once per question).",
  },
  CONTEST_CORRECT: {
    key: "CONTEST_CORRECT",
    coins: 10,
    active: false,
    label: "Contest question solved (Upcoming)",
    summary: "Future rule: +10 coins per correctly solved contest question — not active yet.",
  },
};

export const PRACTICE_NON_REWARD_RULES = [
  { label: "Incorrect answer", coins: 0, note: "0 coins — review the answer and keep learning." },
  { label: "Skipped question", coins: 0, note: "0 coins — skipped questions earn nothing." },
  { label: "Reattempting an already-rewarded question", coins: 0, note: "0 additional coins — each question rewards at most once." },
] as const;

export const COIN_EVENT_LABEL: Record<CoinEventType, { title: string; badge: string; tone: string }> = {
  PRACTICE_CORRECT: {
    title: "Practice solved",
    badge: "Practice",
    tone: "bg-[#E7F6EE] text-[#0E6B43]",
  },
  CONTEST_CORRECT: {
    title: "Contest reward",
    badge: "Contest",
    tone: "bg-[#EAF1FB] text-[#1D4F99]",
  },
  BONUS: {
    title: "Bonus",
    badge: "Bonus",
    tone: "bg-[#FFF8E8] text-[#7A5200]",
  },
  ADJUSTMENT: {
    title: "Adjustment",
    badge: "Adjustment",
    tone: "bg-[#F1F2F4] text-[#4B5563]",
  },
  REVERSAL: {
    title: "Reversal",
    badge: "Reversal",
    tone: "bg-[#FBEBED] text-[#A92532]",
  },
};

export function normalizeEventType(eventType?: string | null, legacyType?: string | null, amount?: number): CoinEventType {
  const upper = (eventType || "").toUpperCase();
  if (upper === "PRACTICE_CORRECT" || upper === "CONTEST_CORRECT" || upper === "BONUS" || upper === "ADJUSTMENT" || upper === "REVERSAL") {
    return upper;
  }
  if (legacyType === "spend" || legacyType === "redeem" || (typeof amount === "number" && amount < 0)) {
    return "ADJUSTMENT";
  }
  return "BONUS";
}
