import { describe, expect, it } from "vitest";
import {
  FOCUS_HEATMAP_DAYS,
  buildFocusHeatmap,
  focusDayDetail,
  heatmapLevel,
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
