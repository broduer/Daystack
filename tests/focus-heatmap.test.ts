import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FocusHeatmap } from "@/components/focus-heatmap";
import {
  FOCUS_HEATMAP_DAYS,
  FOCUS_HEATMAP_STORAGE_KEY,
  buildFocusHeatmap,
  focusDayDetail,
  heatmapGoalCount,
  heatmapLevel,
  normalizeFocusHeatmapRange,
  parseFocusHeatmapRange,
  serializeFocusHeatmapRange,
  type FocusHeatmapRange,
} from "../lib/focus-heatmap";
import type { FocusLogEntry } from "../lib/focus-log";

// Wednesday, December 23, 2026 at 10:00 local time.
const NOW = new Date(2026, 11, 23, 10, 0, 0);

function entry(id: string, minutes: number, finishedAt: Date): FocusLogEntry {
  return {
    id,
    itemId: `item-${id}`,
    itemTitle: "Test focus",
    minutes,
    finishedAt: finishedAt.toISOString(),
  };
}

describe("focus heatmap", () => {
  it("returns 30 local days oldest first with minutes, sessions, and levels", () => {
    const entries: FocusLogEntry[] = [
      entry("today-1", 20, new Date(2026, 11, 23, 8, 30)),
      entry("today-2", 10, new Date(2026, 11, 23, 9, 15)),
      entry("yesterday", 45, new Date(2026, 11, 22, 12, 0)),
      entry("fifteen-days-ago", 60, new Date(2026, 11, 8, 18, 0)),
      entry("ten-minutes", 10, new Date(2026, 11, 21, 18, 0)),
      entry("before-window", 120, new Date(2026, 10, 23, 18, 0)),
      entry("tomorrow", 25, new Date(2026, 11, 24, 9, 0)),
    ];

    const days = buildFocusHeatmap(entries, NOW);
    expect(days).toHaveLength(FOCUS_HEATMAP_DAYS);
    expect(days[0].key).toBe("2026-11-24");
    expect(days[days.length - 1].key).toBe("2026-12-23");
    expect(days.filter((day) => day.isToday).map((day) => day.key)).toEqual(["2026-12-23"]);
    expect(days.map((day) => day.key)).toEqual([...days.map((day) => day.key)].sort());

    const today = days[days.length - 1];
    expect(today.minutes).toBe(30);
    expect(today.sessions).toBe(2);
    expect(today.level).toBe(3);

    const yesterday = days.find((day) => day.key === "2026-12-22");
    expect(yesterday?.minutes).toBe(45);
    expect(yesterday?.sessions).toBe(1);
    expect(yesterday?.level).toBe(3);

    const fifteenDaysAgo = days.find((day) => day.key === "2026-12-08");
    expect(fifteenDaysAgo?.minutes).toBe(60);
    expect(fifteenDaysAgo?.sessions).toBe(1);
    expect(fifteenDaysAgo?.level).toBe(4);

    const tenMinutes = days.find((day) => day.key === "2026-12-21");
    expect(tenMinutes?.minutes).toBe(10);
    expect(tenMinutes?.sessions).toBe(1);
    expect(tenMinutes?.level).toBe(1);
    expect(days.some((day) => day.key === "2026-11-23" || day.key === "2026-12-24")).toBe(false);
  });

  it("maps minute totals to the five heatmap levels", () => {
    expect(heatmapLevel(0)).toBe(0);
    expect(heatmapLevel(-5)).toBe(0);
    expect(heatmapLevel(1)).toBe(1);
    expect(heatmapLevel(14)).toBe(1);
    expect(heatmapLevel(15)).toBe(2);
    expect(heatmapLevel(29)).toBe(2);
    expect(heatmapLevel(30)).toBe(3);
    expect(heatmapLevel(59)).toBe(3);
    expect(heatmapLevel(60)).toBe(4);
    expect(heatmapLevel(240)).toBe(4);
  });

  it("includes empty days with zero minutes and sessions", () => {
    const days = buildFocusHeatmap([], NOW);
    expect(days).toHaveLength(30);
    expect(days.every((day) => day.minutes === 0 && day.sessions === 0 && day.level === 0)).toBe(true);
    expect(focusDayDetail([], "2026-12-20")).toEqual({
      key: "2026-12-20",
      minutes: 0,
      sessions: 0,
      level: 0,
    });

    const entries = [entry("today", 25, new Date(2026, 11, 23, 9, 0))];
    const emptyDay = days.find((day) => day.key === "2026-12-20");
    expect(emptyDay?.minutes).toBe(0);
    expect(emptyDay?.sessions).toBe(0);
    expect(focusDayDetail(entries, "2026-12-20")?.minutes).toBe(0);
    expect(focusDayDetail(entries, "2026-12-20")?.sessions).toBe(0);
  });

  it("builds each 7, 30, and 90 day range ending today", () => {
    const ranges: Array<[FocusHeatmapRange, string, number]> = [
      [7, "2026-12-17", 7],
      [30, "2026-11-24", 30],
      [90, "2026-09-25", 90],
    ];
    for (const [range, firstKey, length] of ranges) {
      const days = buildFocusHeatmap([], NOW, range);
      expect(days).toHaveLength(length);
      expect(days[0].key).toBe(firstKey);
      expect(days[days.length - 1].key).toBe("2026-12-23");
      expect(days.filter((day) => day.isToday)).toHaveLength(1);
      expect(days.map((day) => day.key)).toEqual([...days.map((day) => day.key)].sort());
    }
  });

  it("marks each day that reaches the daily goal with a goal dot flag", () => {
    const entries: FocusLogEntry[] = [
      entry("today", 30, new Date(2026, 11, 23, 9, 0)),
      entry("under", 29, new Date(2026, 11, 22, 9, 0)),
      entry("over", 45, new Date(2026, 11, 21, 9, 0)),
      entry("hour", 60, new Date(2026, 11, 20, 9, 0)),
    ];
    const days = buildFocusHeatmap(entries, NOW, 7, 30);
    expect(days.find((day) => day.key === "2026-12-23")?.goalMet).toBe(true);
    expect(days.find((day) => day.key === "2026-12-22")?.goalMet).toBe(false);
    expect(days.find((day) => day.key === "2026-12-21")?.goalMet).toBe(true);
    expect(days.find((day) => day.key === "2026-12-20")?.goalMet).toBe(true);
    expect(days.find((day) => day.key === "2026-12-19")?.goalMet).toBe(false);

    const highGoal = buildFocusHeatmap(entries, NOW, 7, 60);
    expect(highGoal.find((day) => day.key === "2026-12-23")?.goalMet).toBe(false);
    expect(highGoal.find((day) => day.key === "2026-12-20")?.goalMet).toBe(true);
  });

  it("counts the days that reached the goal in each range for the summary line", () => {
    const entries: FocusLogEntry[] = [
      entry("today", 30, new Date(2026, 11, 23, 9, 0)),
      entry("under", 29, new Date(2026, 11, 22, 9, 0)),
      entry("over", 45, new Date(2026, 11, 21, 9, 0)),
      entry("hour", 60, new Date(2026, 11, 20, 9, 0)),
      entry("old", 100, new Date(2026, 8, 30, 9, 0)),
    ];
    expect(heatmapGoalCount(buildFocusHeatmap(entries, NOW, 7, 30))).toBe(3);
    expect(heatmapGoalCount(buildFocusHeatmap(entries, NOW, 30, 30))).toBe(3);
    expect(heatmapGoalCount(buildFocusHeatmap(entries, NOW, 90, 30))).toBe(4);
    expect(heatmapGoalCount(buildFocusHeatmap(entries, NOW, 90, 60))).toBe(2);
    expect(heatmapGoalCount(buildFocusHeatmap([], NOW, 7, 30))).toBe(0);
  });

  it("renders a dot on each goal day and the goal summary line", () => {
    const entries: FocusLogEntry[] = [
      entry("today", 30, new Date(2026, 11, 23, 9, 0)),
      entry("under", 29, new Date(2026, 11, 22, 9, 0)),
      entry("over", 45, new Date(2026, 11, 21, 9, 0)),
      entry("hour", 60, new Date(2026, 11, 20, 9, 0)),
      entry("old", 100, new Date(2026, 8, 30, 9, 0)),
    ];
    const markup = renderToStaticMarkup(
      React.createElement(FocusHeatmap, { entries, now: NOW, goalMinutes: 30 }),
    );
    expect(markup.match(/focus-goal-dot/g) ?? []).toHaveLength(3);
    expect(markup.match(/data-goal-met="true"/g) ?? []).toHaveLength(3);
    expect(markup).toContain("3 of 30 days reached the 30 min goal.");
    expect(markup).toContain("7 days");
    expect(markup).toContain("30 days");
    expect(markup).toContain("90 days");

    const highGoal = renderToStaticMarkup(
      React.createElement(FocusHeatmap, { entries, now: NOW, goalMinutes: 60 }),
    );
    expect(highGoal.match(/focus-goal-dot/g) ?? []).toHaveLength(1);
    expect(highGoal).toContain("1 of 30 days reached the 60 min goal.");
  });

  it("remembers only valid heatmap ranges and falls back to 30 days", () => {
    expect(parseFocusHeatmapRange(null)).toBe(30);
    expect(parseFocusHeatmapRange(serializeFocusHeatmapRange(7))).toBe(7);
    expect(parseFocusHeatmapRange(serializeFocusHeatmapRange(30))).toBe(30);
    expect(parseFocusHeatmapRange(serializeFocusHeatmapRange(90))).toBe(90);
    expect(parseFocusHeatmapRange("not-json")).toBe(30);
    expect(parseFocusHeatmapRange(JSON.stringify({ version: 1, range: 14 }))).toBe(30);
    expect(normalizeFocusHeatmapRange("90")).toBe(90);
    expect(normalizeFocusHeatmapRange(7.5, 7)).toBe(7);
    expect(FOCUS_HEATMAP_STORAGE_KEY).toBe("daystack:focus-heatmap:v1");
  });

  it("shows one day's minutes and sessions and rejects bad keys", () => {
    const entries: FocusLogEntry[] = [
      entry("a", 15, new Date(2026, 11, 22, 8, 0)),
      entry("b", 10, new Date(2026, 11, 22, 14, 0)),
      entry("c", 25, new Date(2026, 11, 23, 9, 0)),
    ];
    expect(focusDayDetail(entries, "2026-12-22")).toEqual({
      key: "2026-12-22",
      minutes: 25,
      sessions: 2,
      level: 2,
    });
    expect(focusDayDetail(entries, "2026-12-23")).toEqual({
      key: "2026-12-23",
      minutes: 25,
      sessions: 1,
      level: 2,
    });
    expect(focusDayDetail(entries, "2026-02-31")).toBeNull();
    expect(focusDayDetail(entries, "not-a-date")).toBeNull();
  });
});
