// Unit tests for the modular DashboardLeaderboard component (podium, scrollable rows, sticky "You" row, filters & states).
// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardLeaderboard, type DashboardLeaderboardEntry } from "./DashboardLeaderboard";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const SAMPLE_ENTRIES: DashboardLeaderboardEntry[] = [
  {
    rank: 1,
    student_ref: "s-1",
    display_name: "Meera Nair",
    class_grade: "10",
    coins: 420,
    coin_balance: 420,
    solved_count: 42,
    attempted_count: 45,
    accuracy: 95,
    streak: 9,
    badge_tier: "gold",
    is_me: false,
    is_ranked: true,
    rank_delta: 2,
  },
  {
    rank: 2,
    student_ref: "s-2",
    display_name: "Ravi Kumar",
    class_grade: "10",
    coins: 360,
    coin_balance: 360,
    solved_count: 36,
    attempted_count: 40,
    accuracy: 90,
    streak: 5,
    badge_tier: "silver",
    is_me: false,
    is_ranked: true,
    rank_delta: -1,
  },
  {
    rank: 3,
    student_ref: "s-3",
    display_name: "Ananya Verma",
    class_grade: "9",
    coins: 310,
    coin_balance: 310,
    solved_count: 31,
    attempted_count: 36,
    accuracy: 86,
    streak: 4,
    badge_tier: "bronze",
    is_me: false,
    is_ranked: true,
  },
  {
    rank: 8,
    student_ref: "s-8",
    display_name: "Asha Verma",
    class_grade: "10",
    coins: 195,
    coin_balance: 195,
    solved_count: 24,
    attempted_count: 26,
    accuracy: 92,
    streak: 6,
    badge_tier: "bronze",
    is_me: true,
    is_ranked: true,
    rank_delta: 3,
  },
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function renderBoard(props: Partial<React.ComponentProps<typeof DashboardLeaderboard>> = {}) {
  const onTimeframeChange = vi.fn();
  const onScopeChange = vi.fn();
  act(() => {
    root.render(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(DashboardLeaderboard, {
          podium: SAMPLE_ENTRIES.slice(0, 3),
          items: SAMPLE_ENTRIES,
          me: SAMPLE_ENTRIES[3],
          totalRanked: 42,
          timeframe: "week",
          onTimeframeChange,
          scope: "global",
          onScopeChange,
          classGrade: "10",
          ...props,
        }),
      ),
    );
  });
  return { onTimeframeChange, onScopeChange };
}

describe("DashboardLeaderboard", () => {
  it("renders nested podium, initials avatars, accuracy/delta pills, list rows and sticky current user footer", () => {
    renderBoard();

    // Header & hierarchical tier breadcrumb
    expect(host.textContent).toContain("Leaderboard");
    expect(host.textContent).toContain("Global Rank");
    expect(host.textContent).toContain("Class 10");
    expect(host.textContent).toContain("42 ranked");

    // Top 3 podium + CSS initials avatars + rank deltas & accuracy pills
    const podium = host.querySelector('[aria-label="Top performers podium"]');
    expect(podium).not.toBeNull();
    expect(podium?.textContent).toContain("Meera Nair");
    expect(podium?.textContent).toContain("MN");
    expect(podium?.textContent).toContain("+2");
    expect(podium?.textContent).toContain("95% accuracy");

    // Scrollable list row + sticky "You" highlight
    const listItems = host.querySelectorAll("ul > li");
    expect(listItems).toHaveLength(4);
    expect(listItems[3].className).toContain("border-l-[#14243A]");
    expect(listItems[3].textContent).toContain("You");

    const sticky = host.querySelector('[data-testid="leaderboard-sticky-me"]');
    expect(sticky).not.toBeNull();
    expect(sticky?.textContent).toContain("#8");
    expect(sticky?.textContent).toContain("Asha Verma");
    expect(sticky?.textContent).toContain("You");
    expect(sticky?.textContent).toContain("195");
  });

  it("handles segmented timeframe tabs and Global vs Class scope switching", () => {
    const { onTimeframeChange, onScopeChange } = renderBoard();

    const monthlyBtn = Array.from(host.querySelectorAll('[role="tab"]')).find(
      (b) => b.textContent?.trim() === "Monthly",
    ) as HTMLButtonElement;
    expect(monthlyBtn).toBeDefined();
    act(() => monthlyBtn.click());
    expect(onTimeframeChange).toHaveBeenCalledWith("month");

    const classBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Class 10",
    ) as HTMLButtonElement;
    expect(classBtn).toBeDefined();
    act(() => classBtn.click());
    expect(onScopeChange).toHaveBeenCalledWith("class");
  });

  it("renders honest missing-backend, error retry, and empty states without fake rows", () => {
    const onRetry = vi.fn();
    renderBoard({ missingBackend: true, podium: [], items: [], totalRanked: 0, me: null });
    expect(host.textContent).toContain("Student rankings are syncing");

    renderBoard({ error: "Network failure", onRetry, podium: [], items: [], totalRanked: 0, me: null });
    expect(host.textContent).toContain("Network failure");
    const retryBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Try again") as HTMLButtonElement;
    act(() => retryBtn.click());
    expect(onRetry).toHaveBeenCalledTimes(1);

    renderBoard({ scope: "class", podium: [], items: [], totalRanked: 0, me: null });
    expect(host.textContent).toContain("No ranked students in Class 10 yet");
  });
});
