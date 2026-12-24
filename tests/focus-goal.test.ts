import { describe, expect, it } from "vitest";
import {
  DEFAULT_FOCUS_GOAL_MINS,
  MAX_FOCUS_GOAL_MINS,
  MIN_FOCUS_GOAL_MINS,
  focusWeekChart,
  normalizeFocusGoal,
  parseFocusGoal,
  serializeFocusGoal,
} from "../lib/focus-goal";
import { clearFocusHistory, type FocusLogEntry } from "../lib/focus-log";

// Wednesday, June 17, 2026. The week runs Monday June 15 to Sunday June 21.
const NOW = new Date(2026, 5, 17, 12, 0, 0);

function entry(id: string, minutes: number, finished: Date): FocusLogEntry {
  return {
    id,
    itemId: id,
    itemTitle: `Card ${id}`,
    minutes,
    finishedAt: finished.toISOString(),
  };
}

const ENTRIES: FocusLogEntry[] = [
  entry("mon", 20, new Date(2026, 5, 15, 9, 0, 0)),
  entry("wed-1", 45, new Date(2026, 5, 17, 9, 0, 0)),
  entry("wed-2", 15, new Date(2026, 5, 17, 11, 0, 0)),
  entry("sun", 30, new Date(2026, 5, 21, 16, 0, 0)),
  entry("last-week", 120, new Date(2026, 5, 14, 10, 0, 0)),
  entry("next-week", 50, new Date(2026, 5, 22, 10, 0, 0)),
];

describe("daily focus goal", () => {
  it("normalizes the goal minutes and saves it on this device", () => {
    expect(DEFAULT_FOCUS_GOAL_MINS).toBe(30);
    expect(normalizeFocusGoal(45)).toBe(45);
    expect(normalizeFocusGoal("60")).toBe(60);
    expect(normalizeFocusGoal(0)).toBe(MIN_FOCUS_GOAL_MINS);
    expect(normalizeFocusGoal(9999)).toBe(MAX_FOCUS_GOAL_MINS);
    expect(normalizeFocusGoal("not a number", 25)).toBe(25);
    expect(normalizeFocusGoal(12.6)).toBe(13);

    expect(parseFocusGoal(serializeFocusGoal(45))).toBe(45);
    expect(parseFocusGoal(null)).toBe(DEFAULT_FOCUS_GOAL_MINS);
    expect(parseFocusGoal("{broken")).toBe(DEFAULT_FOCUS_GOAL_MINS);
    expect(parseFocusGoal(JSON.stringify({ version: 1, goalMinutes: 9000 }))).toBe(MAX_FOCUS_GOAL_MINS);
  });

  it("builds seven Mon–Sun chart values for this week only", () => {
    const chart = focusWeekChart(ENTRIES, NOW, 30);
    expect(chart).toHaveLength(7);
    expect(chart.map((bar) => bar.weekday)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(chart.map((bar) => bar.weekdayLong)).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
    expect(chart.map((bar) => bar.key)).toEqual([
      "2026-06-15",
      "2026-06-16",
      "2026-06-17",
      "2026-06-18",
      "2026-06-19",
      "2026-06-20",
      "2026-06-21",
    ]);
    expect(chart.map((bar) => bar.minutes)).toEqual([20, 0, 60, 0, 0, 0, 30]);
    expect(chart.map((bar) => bar.isToday)).toEqual([false, false, true, false, false, false, false]);
    expect(chart.map((bar) => bar.goalMet)).toEqual([false, false, true, false, false, false, true]);
    expect(chart.map((bar) => bar.percent)).toEqual([67, 0, 100, 0, 0, 0, 100]);
  });

  it("recomputes the chart for a different goal and an empty week", () => {
    const chart = focusWeekChart(ENTRIES, NOW, 60);
    expect(chart[2].minutes).toBe(60);
    expect(chart[2].goalMet).toBe(true);
    expect(chart[6].goalMet).toBe(false);
    expect(chart[6].percent).toBe(50);

    const empty = focusWeekChart([], NOW, 30);
    expect(empty.map((bar) => bar.minutes)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(empty.every((bar) => !bar.goalMet && bar.percent === 0)).toBe(true);
    expect(empty[2].isToday).toBe(true);
  });

  it("keeps focus history when the clear confirmation is cancelled", () => {
    const kept = clearFocusHistory(ENTRIES, false);
    expect(kept).toBe(ENTRIES);
    expect(kept).toHaveLength(ENTRIES.length);
    expect(kept.map((item) => item.id)).toContain("wed-1");
  });

  it("clears focus history only after confirmation", () => {
    expect(clearFocusHistory(ENTRIES, true)).toEqual([]);
  });
});
