import {
  addDays,
  dueLabel,
  endOfDay,
  endOfWeek,
  expiryLabel,
  fromDateInputValue,
  nextWeekday,
  parseIso,
  startOfDay,
  startOfWeek,
  toDateInputValue,
} from "./dates";
import { isItemActive, isOverdue } from "./stack";
import type { ReviewBulkMoveUndoPayload } from "./kept-action-undo";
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

export const REVIEW_DATE_SHORTCUTS = [
  { id: "tomorrow", label: "Tomorrow" },
  { id: "next-monday", label: "Next Monday" },
  { id: "in-a-week", label: "In a week" },
] as const;

export type ReviewDateShortcut = (typeof REVIEW_DATE_SHORTCUTS)[number]["id"];

/** Local date for a Week review shortcut: tomorrow, the next Monday, or one week from today. */
export function reviewShortcutDate(shortcut: ReviewDateShortcut, now: Date): Date {
  const today = startOfDay(now);
  if (shortcut === "tomorrow") return addDays(today, 1);
  if (shortcut === "next-monday") return nextWeekday(today, 1, false);
  return addDays(today, 7);
}

/** The yyyy-mm-dd date key for a Week review shortcut. */
export function reviewShortcutDateKey(shortcut: ReviewDateShortcut, now: Date): string {
  return toDateInputValue(reviewShortcutDate(shortcut, now));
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

/** The old dates of one card moved during Week review, kept so Undo can restore them. */
export interface ReviewDateSnapshot {
  id: string;
  dueAt: string | null;
  expiresAt: string | null;
}

export interface ReviewMoveOutcome {
  items: Item[];
  /** One snapshot for each card that changed. Empty when nothing was picked or nothing moved. */
  moved: ReviewDateSnapshot[];
}

function movePickedOverdueItems(items: Item[], ids: string[], targetEnd: Date, now: Date): ReviewMoveOutcome {
  const picked = new Set(ids);
  if (picked.size === 0) return { items, moved: [] };
  const moved: ReviewDateSnapshot[] = [];
  const next = items.map((item) => {
    if (!picked.has(item.id)) return item;
    const changed = moveOverdueDates(item, targetEnd, now);
    if (changed === item) return item;
    moved.push({ id: item.id, dueAt: item.dueAt, expiresAt: item.expiresAt });
    return changed;
  });
  return moved.length === 0 ? { items, moved } : { items: next, moved };
}

/** Moves the picked overdue cards to today in one step. */
export function moveOverdueItemsToToday(items: Item[], ids: string[], now: Date): ReviewMoveOutcome {
  return movePickedOverdueItems(items, ids, endOfDay(now), now);
}

/** Moves the picked overdue cards to one new date, or returns null for a bad or past date. */
export function rescheduleOverdueItemsToDateKey(
  items: Item[],
  ids: string[],
  dateKey: string,
  now: Date,
): ReviewMoveOutcome | null {
  if (rescheduleDateError(dateKey, now)) return null;
  const target = fromDateInputValue(dateKey);
  if (!target) return null;
  return movePickedOverdueItems(items, ids, target, now);
}

/** Builds one kept bulk-move payload from the cards a Week review move changed. */
export function createReviewBulkMoveUndoPayload(
  beforeItems: Item[],
  afterItems: Item[],
  snapshots: ReviewDateSnapshot[],
): ReviewBulkMoveUndoPayload | null {
  const afterById = new Map(afterItems.map((item) => [item.id, item]));
  const entries: ReviewBulkMoveUndoPayload["entries"] = [];
  const seen = new Set<string>();
  for (const snapshot of snapshots) {
    if (seen.has(snapshot.id)) continue;
    seen.add(snapshot.id);
    const before = beforeItems.find((item) => item.id === snapshot.id);
    const after = afterById.get(snapshot.id);
    if (!before || !after) continue;
    entries.push({
      id: snapshot.id,
      before: { dueAt: snapshot.dueAt, expiresAt: snapshot.expiresAt },
      after,
    });
  }
  return entries.length > 0 ? { entries } : null;
}

/**
 * Puts the moved cards back on their old dates. Other edits made after the move,
 * such as a new title or status, stay intact.
 */
export function restoreReviewDates(items: Item[], snapshots: ReviewDateSnapshot[]): Item[] {
  if (snapshots.length === 0) return items;
  const byId = new Map(snapshots.map((snapshot) => [snapshot.id, snapshot]));
  let changed = false;
  const next = items.map((item) => {
    const snapshot = byId.get(item.id);
    if (!snapshot) return item;
    if (item.dueAt === snapshot.dueAt && item.expiresAt === snapshot.expiresAt) return item;
    changed = true;
    return { ...item, dueAt: snapshot.dueAt, expiresAt: snapshot.expiresAt };
  });
  return changed ? next : items;
}
