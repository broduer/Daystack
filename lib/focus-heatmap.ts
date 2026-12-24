import { addDays, fromDateInputValue, parseIso, startOfDay, toDateInputValue } from "./dates";
import type { FocusLogEntry } from "./focus-log";

export const FOCUS_HEATMAP_DAYS = 30;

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
}

export interface FocusDayDetail {
  key: string;
  minutes: number;
  sessions: number;
  level: FocusHeatmapLevel;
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
 * Builds 30 local calendar days, oldest first and ending today, with focus
 * minutes, session counts, and a level for each square.
 */
export function buildFocusHeatmap(entries: FocusLogEntry[], now: Date): FocusHeatmapDay[] {
  const today = startOfDay(now);
  const todayKey = toDateInputValue(today);
  const start = addDays(today, -(FOCUS_HEATMAP_DAYS - 1));
  const days: FocusHeatmapDay[] = [];
  for (let index = 0; index < FOCUS_HEATMAP_DAYS; index += 1) {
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
    });
  }
  return days;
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
