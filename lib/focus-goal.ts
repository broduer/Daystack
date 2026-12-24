import { z } from "zod";
import { addDays, isSameDay, parseIso, startOfWeek, toDateInputValue, WEEKDAY_NAMES, WEEKDAY_SHORT } from "./dates";
import type { FocusLogEntry } from "./focus-log";

export const FOCUS_GOAL_STORAGE_KEY = "daystack:focus-goal:v1";
export const DEFAULT_FOCUS_GOAL_MINS = 30;
export const MIN_FOCUS_GOAL_MINS = 1;
export const MAX_FOCUS_GOAL_MINS = 720;

/** Clamps a daily focus goal to a whole number of minutes between 1 and 720. */
export function normalizeFocusGoal(value: unknown, fallback = DEFAULT_FOCUS_GOAL_MINS): number {
  const numeric =
    typeof value === "string" && value.trim() !== ""
      ? Number(value)
      : typeof value === "number"
        ? value
        : Number.NaN;
  const safeFallback =
    typeof fallback === "number" && Number.isFinite(fallback) ? fallback : DEFAULT_FOCUS_GOAL_MINS;
  const picked = Number.isFinite(numeric) ? numeric : safeFallback;
  return Math.min(MAX_FOCUS_GOAL_MINS, Math.max(MIN_FOCUS_GOAL_MINS, Math.round(picked)));
}

export const focusGoalBackupSchema = z.number().int().min(MIN_FOCUS_GOAL_MINS).max(MAX_FOCUS_GOAL_MINS);

const goalFileSchema = z.object({
  version: z.literal(1),
  goalMinutes: z.number().finite(),
});

export function parseFocusGoal(raw: string | null): number {
  if (!raw) return DEFAULT_FOCUS_GOAL_MINS;
  try {
    const parsed = goalFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return DEFAULT_FOCUS_GOAL_MINS;
    return normalizeFocusGoal(parsed.data.goalMinutes);
  } catch {
    return DEFAULT_FOCUS_GOAL_MINS;
  }
}

export function serializeFocusGoal(goalMinutes: number): string {
  return JSON.stringify({ version: 1, goalMinutes: normalizeFocusGoal(goalMinutes) });
}

export interface FocusWeekBar {
  /** Local calendar day key (yyyy-mm-dd). */
  key: string;
  weekday: string;
  weekdayLong: string;
  minutes: number;
  isToday: boolean;
  goalMet: boolean;
  /** Bar height share from 0 to 100, capped once the daily goal is met. */
  percent: number;
}

/** Seven bars, Monday through Sunday, with focus minutes for each day of the current week. */
export function focusWeekChart(entries: FocusLogEntry[], now: Date, goalMinutes: number): FocusWeekBar[] {
  const goal = normalizeFocusGoal(goalMinutes);
  const monday = startOfWeek(now);
  const bars = Array.from({ length: 7 }, (_, offset) => {
    const date = addDays(monday, offset);
    return {
      key: toDateInputValue(date),
      weekday: WEEKDAY_SHORT[date.getDay()],
      weekdayLong: WEEKDAY_NAMES[date.getDay()],
      minutes: 0,
      isToday: isSameDay(date, now),
      goalMet: false,
      percent: 0,
    };
  });
  const indexByKey = new Map(bars.map((bar, index) => [bar.key, index]));
  for (const entry of entries) {
    const finished = parseIso(entry.finishedAt);
    if (!finished) continue;
    const index = indexByKey.get(toDateInputValue(finished));
    if (index === undefined) continue;
    bars[index].minutes += entry.minutes;
  }
  return bars.map((bar) => ({
    ...bar,
    goalMet: bar.minutes >= goal,
    percent: Math.min(100, Math.round((bar.minutes / goal) * 100)),
  }));
}
