// src/lib/performanceBand.ts — how a percentage is coloured on the teacher Home: under 60 red, 60 to under 80 amber,
// 80 and above green.

export type Band = "low" | "fair" | "good";

export function performanceBand(pct: number): Band {
  if (pct >= 80) return "good";
  return pct >= 60 ? "fair" : "low";
}
