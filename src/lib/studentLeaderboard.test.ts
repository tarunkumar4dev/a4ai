import { describe, expect, it } from "vitest";
import {
  LEADERBOARD_CLASSES, LEADERBOARD_TIMEFRAMES, isMissingLeaderboardRpcError, parseLeaderboardResponse,
} from "./studentLeaderboard";

describe("studentLeaderboard", () => {
  it("exposes expected class and timeframe options", () => {
    expect(LEADERBOARD_CLASSES.map((c) => c.value)).toEqual(["all", "9", "10", "11", "12"]);
    expect(LEADERBOARD_TIMEFRAMES.map((t) => t.value)).toEqual(["all_time", "month", "week"]);
  });

  it("parses valid RPC responses cleanly and sanitizes missing values", () => {
    const res = parseLeaderboardResponse({
      class_filter: "10",
      timeframe: "week",
      total_ranked: 2,
      total_matching: 2,
      limit: 25,
      offset: 0,
      podium: [
        { rank: 1, student_ref: "abc123", display_name: "Meera Nair", class_grade: "10", coins: 15, solved_count: 15, accuracy: 93.8, streak: 4, is_me: false },
      ],
      items: [
        { rank: 1, student_ref: "abc123", display_name: "Meera Nair", class_grade: "10", coins: 15, solved_count: 15, accuracy: 93.8, streak: 4, is_me: false },
        { rank: 2, student_ref: "def456", display_name: "   ", class_grade: null, coins: 8, solved_count: 8, accuracy: null, streak: 1, is_me: true },
      ],
      me: { rank: null, student_ref: "def456", display_name: "Asha Verma", class_grade: "10", coins: 0, solved_count: 0, accuracy: null, streak: 0, is_ranked: false, is_me: true, unranked_reason: "zero_coins" },
    });

    expect(res.class_filter).toBe("10");
    expect(res.timeframe).toBe("week");
    expect(res.podium[0].accuracy).toBe(93.8);
    expect(res.items[1].display_name).toBe("Student");
    expect(res.items[1].is_me).toBe(true);
    expect(res.me?.is_ranked).toBe(false);
    expect(res.me?.unranked_reason).toBe("zero_coins");
  });

  it("parses achievement badge_tier and classifies missing-migration RPC errors cleanly", () => {
    const res = parseLeaderboardResponse({
      podium: [
        { rank: 1, student_ref: "m1", display_name: "Meera", class_grade: "10", coins: 1200, badge_tier: "gold", solved_count: 1050, streak: 9, is_me: true },
      ],
      items: [],
      me: null,
    });
    expect(res.podium[0].badge_tier).toBe("gold");
    expect(isMissingLeaderboardRpcError({ code: "PGRST202", message: "Could not find the function" })).toBe(true);
    expect(isMissingLeaderboardRpcError({ status: 404 })).toBe(true);
    expect(isMissingLeaderboardRpcError({ status: 500, message: "Internal error" })).toBe(false);
  });

  it("handles malformed or empty payloads gracefully", () => {
    const empty = parseLeaderboardResponse(null);
    expect(empty).toEqual({
      class_filter: "all",
      timeframe: "all_time",
      total_ranked: 0,
      total_matching: 0,
      limit: 25,
      offset: 0,
      podium: [],
      items: [],
      me: null,
    });
  });
});
