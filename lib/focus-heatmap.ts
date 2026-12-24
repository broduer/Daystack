import { z } from "zod";
import { addDays, fromDateInputValue, parseIso, startOfDay, toDateInputValue } from "./dates";
import { DEFAULT_FOCUS_GOAL_MINS, normalizeFocusGoal } from "./focus-goal";
import type { FocusLogEntry } from "./focus-log";

export const FOCUS_HEATMAP_DAYS = 30;
export const FOCUS_HEATMAP_RANGES = [7, 30, 90] as const;
export type FocusHeatmapRange = (typeof FOCUS_HEATMAP_RANGES)[number];
export const DEFAULT_FOCUS_HEATMAP_RANGE: FocusHeatmapRange = 30;
export const FOCUS_HEATMAP_STORAGE_KEY = "daystack:focus-heatmap:v1";
export const focusHeatmapRangeBackupSchema = z.union([z.literal(7), z.literal(30), z.literal(90)]);

export type FocusHeatmapLevel = 0 | 1 | 2 | 3 | 4;

export interface FocusHeatmapDay {
  /** Local date key such as 2026-12-23. */
  key: string;
  date: Date;
  minutes: number;
  sessions: number;
  /** 0 for none, then darker steps for 1–14, 15–29, 30–59, and 60+ minutes. */
  level: FocusHeatmapLevel;
  isToday: boolean;
  /** True when total focus minutes on this day reached the daily goal. */
  goalMet: boolean;
}

export interface FocusDayDetail {
  key: string;
  minutes: number;
  sessions: number;
  level: FocusHeatmapLevel;
}

/** Accepts 7, 30, or 90 and falls back to 30 (or a valid fallback) for other values. */
export function normalizeFocusHeatmapRange(
  value: unknown,
  fallback: FocusHeatmapRange = DEFAULT_FOCUS_HEATMAP_RANGE,
): FocusHeatmapRange {
  const numeric =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if ((FOCUS_HEATMAP_RANGES as readonly number[]).includes(numeric)) {
    return numeric as FocusHeatmapRange;
  }
  return (FOCUS_HEATMAP_RANGES as readonly number[]).includes(fallback)
    ? fallback
    : DEFAULT_FOCUS_HEATMAP_RANGE;
}

export function parseFocusHeatmapRange(raw: string | null): FocusHeatmapRange {
  if (!raw) return DEFAULT_FOCUS_HEATMAP_RANGE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "range" in parsed) {
      return normalizeFocusHeatmapRange((parsed as { range?: unknown }).range);
    }
    return DEFAULT_FOCUS_HEATMAP_RANGE;
  } catch {
    return DEFAULT_FOCUS_HEATMAP_RANGE;
  }
}

export function serializeFocusHeatmapRange(range: FocusHeatmapRange): string {
  return JSON.stringify({ version: 1, range: normalizeFocusHeatmapRange(range) });
}

/** Maps focus minutes to one of the five heatmap levels. */
export function heatmapLevel(minutes: number): FocusHeatmapLevel {
  if (!Number.isFinite(minutes) || minutes <= 0) return 0;
  if (minutes < 15) return 1;
  if (minutes < 30) return 2;
  if (minutes < 60) return 3;
  return 4;
}

function sumEntries(entries: FocusLogEntry[], key: string): { minutes: number; sessions: number } {
  let minutes = 0;
  let sessions = 0;
  for (const entry of entries) {
    const finished = parseIso(entry.finishedAt);
    if (!finished || toDateInputValue(finished) !== key) continue;
    if (!Number.isFinite(entry.minutes) || entry.minutes <= 0) continue;
    minutes += entry.minutes;
    sessions += 1;
  }
  return { minutes, sessions };
}

/**
 * Builds the chosen local calendar window (7, 30, or 90 days), oldest first
 * and ending today, with focus minutes, session counts, levels, and a goal dot flag.
 */
export function buildFocusHeatmap(
  entries: FocusLogEntry[],
  now: Date,
  range: FocusHeatmapRange = DEFAULT_FOCUS_HEATMAP_RANGE,
  goalMinutes: number = DEFAULT_FOCUS_GOAL_MINS,
): FocusHeatmapDay[] {
  const windowDays = normalizeFocusHeatmapRange(range);
  const goal = normalizeFocusGoal(goalMinutes);
  const today = startOfDay(now);
  const todayKey = toDateInputValue(today);
  const start = addDays(today, -(windowDays - 1));
  const days: FocusHeatmapDay[] = [];
  for (let index = 0; index < windowDays; index += 1) {
    const date = addDays(start, index);
    const key = toDateInputValue(date);
    const totals = sumEntries(entries, key);
    days.push({
      key,
      date,
      minutes: totals.minutes,
      sessions: totals.sessions,
      level: heatmapLevel(totals.minutes),
      isToday: key === todayKey,
      goalMet: totals.minutes >= goal,
    });
  }
  return days;
}

/** Number of days in the heatmap that reached the daily focus goal. */
export function heatmapGoalCount(days: Array<Pick<FocusHeatmapDay, "goalMet">>): number {
  return days.reduce((count, day) => count + (day.goalMet ? 1 : 0), 0);
}

/** Focus minutes, sessions, and level for one local day key. Returns null for a bad key. */
export function focusDayDetail(entries: FocusLogEntry[], key: string): FocusDayDetail | null {
  const date = fromDateInputValue(key);
  if (!date) return null;
  const normalizedKey = toDateInputValue(date);
  const totals = sumEntries(entries, normalizedKey);
  return {
    key: normalizedKey,
    minutes: totals.minutes,
    sessions: totals.sessions,
    level: heatmapLevel(totals.minutes),
  };
}
