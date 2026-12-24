import {
  dueLabel,
  endOfDay,
  endOfWeek,
  expiryLabel,
  fromDateInputValue,
  parseIso,
  startOfDay,
  startOfWeek,
} from "./dates";
import { isItemActive, isOverdue } from "./stack";
import type { Item } from "./types";

export interface WeekReview {
  /** Active cards whose due or expiry date is before today. */
  overdue: Item[];
  /** Active, not overdue cards with a due or expiry date from today to Sunday. */
  dueThisWeek: Item[];
  /** Done cards completed this Monday–Sunday week, newest first. */
  done: Item[];
}

function earliestTime(dates: Array<Date | null>, from: number, to: number): number {
  let earliest = Number.POSITIVE_INFINITY;
  for (const date of dates) {
    if (!date) continue;
    const time = date.getTime();
    if (time >= from && time <= to && time < earliest) earliest = time;
  }
  return earliest;
}

/** Splits the stack into what is overdue, what is due this week, and what was done. */
export function buildWeekReview(items: Item[], now: Date): WeekReview {
  const todayStart = startOfDay(now).getTime();
  const weekStart = startOfWeek(now).getTime();
  const weekEnd = endOfWeek(now).getTime();
  const overdue: Item[] = [];
  const dueThisWeek: Item[] = [];
  const done: Item[] = [];

  for (const item of items) {
    if (item.status === "done") {
      const completed = parseIso(item.completedAt);
      if (completed && completed.getTime() >= weekStart && completed.getTime() <= weekEnd) done.push(item);
      continue;
    }
    if (!isItemActive(item, now)) continue;
    if (isOverdue(item, now)) overdue.push(item);
    // A card can be overdue on one date and still land later this week on the other.
    const dates = [parseIso(item.dueAt), parseIso(item.expiresAt)];
    if (earliestTime(dates, todayStart, weekEnd) !== Number.POSITIVE_INFINITY) dueThisWeek.push(item);
  }

  overdue.sort((a, b) => {
    const aTime = earliestTime([parseIso(a.dueAt), parseIso(a.expiresAt)], 0, todayStart - 1);
    const bTime = earliestTime([parseIso(b.dueAt), parseIso(b.expiresAt)], 0, todayStart - 1);
    if (aTime !== bTime) return aTime - bTime;
    return a.title.localeCompare(b.title);
  });
  dueThisWeek.sort((a, b) => {
    const aTime = earliestTime([parseIso(a.dueAt), parseIso(a.expiresAt)], todayStart, weekEnd);
    const bTime = earliestTime([parseIso(b.dueAt), parseIso(b.expiresAt)], todayStart, weekEnd);
    if (aTime !== bTime) return aTime - bTime;
    return a.title.localeCompare(b.title);
  });
  done.sort((a, b) => {
    const aTime = parseIso(a.completedAt)?.getTime() ?? 0;
    const bTime = parseIso(b.completedAt)?.getTime() ?? 0;
    return bTime - aTime;
  });

  return { overdue, dueThisWeek, done };
}

/** Short label for an overdue card, such as "Overdue by 2 days" or "Expired yesterday". */
export function overdueReason(item: Item, now: Date): string {
  const todayStart = startOfDay(now).getTime();
  const parts: string[] = [];
  const due = parseIso(item.dueAt);
  if (due && due.getTime() < todayStart) parts.push(dueLabel(due, now));
  const expires = parseIso(item.expiresAt);
  if (expires && expires.getTime() < todayStart) parts.push(expiryLabel(expires, now));
  return parts.join(" · ");
}

/** Short label for a card in the due-this-week list, using its earliest in-week date. */
export function dueThisWeekLabel(item: Item, now: Date): string {
  const todayStart = startOfDay(now).getTime();
  const weekEnd = endOfWeek(now).getTime();
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const inWeek = (date: Date | null): date is Date =>
    Boolean(date) && date!.getTime() >= todayStart && date!.getTime() <= weekEnd;
  const dueInWeek = inWeek(due);
  const expiresInWeek = inWeek(expires);
  if (dueInWeek && expiresInWeek) {
    return due!.getTime() <= expires!.getTime() ? dueLabel(due!, now) : expiryLabel(expires!, now);
  }
  if (dueInWeek) return dueLabel(due!, now);
  if (expiresInWeek) return expiryLabel(expires!, now);
  return "";
}

/** Returns an inline error for a reschedule date, or null when it is valid. */
export function rescheduleDateError(dateKey: string, now: Date): string | null {
  const parsed = fromDateInputValue(dateKey);
  if (!parsed) return "Pick a valid date like 2026-12-31.";
  if (parsed.getTime() < startOfDay(now).getTime()) return "Pick today or a later date.";
  return null;
}

function moveOverdueDates(item: Item, targetEnd: Date, now: Date): Item {
  if (item.status === "done") return item;
  const todayStart = startOfDay(now).getTime();
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const overdueDue = Boolean(due && due.getTime() < todayStart);
  const overdueExpires = Boolean(expires && expires.getTime() < todayStart);
  if (!overdueDue && !overdueExpires) return item;
  const wasSnoozed = item.status === "snoozed";
  return {
    ...item,
    dueAt: overdueDue ? targetEnd.toISOString() : item.dueAt,
    expiresAt: overdueExpires ? targetEnd.toISOString() : item.expiresAt,
    ...(wasSnoozed ? { status: "open" as const, snoozedUntil: null } : {}),
  };
}

/** Moves every overdue due or expiry date on the card to the end of today. */
export function moveOverdueToToday(item: Item, now: Date): Item {
  return moveOverdueDates(item, endOfDay(now), now);
}

/**
 * Moves every overdue due or expiry date on the card to the picked day.
 * Returns null when the date is invalid or before today.
 */
export function rescheduleOverdueItemToDateKey(item: Item, dateKey: string, now: Date): Item | null {
  if (rescheduleDateError(dateKey, now)) return null;
  const target = fromDateInputValue(dateKey);
  if (!target) return null;
  return moveOverdueDates(item, target, now);
}
