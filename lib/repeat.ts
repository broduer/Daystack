import type { Item, RepeatCycle } from "./types";
import { addDays, addMonths, endOfDay, parseIso } from "./dates";

export function addRepeatCycle(date: Date, cycle: RepeatCycle): Date {
  switch (cycle) {
    case "daily":
      return addDays(date, 1);
    case "weekly":
      return addDays(date, 7);
    case "biweekly":
      return addDays(date, 14);
    case "monthly":
      return addMonths(date, 1);
    case "quarterly":
      return addMonths(date, 3);
    case "biannual":
      return addMonths(date, 6);
    case "yearly":
      return addMonths(date, 12);
    default:
      return new Date(date);
  }
}

/** The next future occurrence of a date for a repeating item. */
export function nextRepeatDate(base: Date, cycle: RepeatCycle, now: Date): Date {
  if (cycle === "none") return new Date(base);
  let next = addRepeatCycle(base, cycle);
  let guard = 0;
  while (next.getTime() <= now.getTime() && guard < 500) {
    next = addRepeatCycle(next, cycle);
    guard += 1;
  }
  return next;
}

export interface NextRepeatDates {
  dueAt: string | null;
  expiresAt: string | null;
}

/**
 * The due and expiry dates for the next occurrence of a repeating card.
 * A due date advances by whole repeat cycles until it lands in the future;
 * an expiry date that is already past anchors from today, then adds one cycle.
 * Returns null for a card that does not repeat.
 */
export function nextRepeatDates(
  schedule: Pick<Item, "dueAt" | "expiresAt" | "repeatCycle">,
  now: Date,
): NextRepeatDates | null {
  const cycle = schedule.repeatCycle;
  if (cycle === "none") return null;
  let dueAt: string | null = null;
  let expiresAt: string | null = null;
  if (schedule.expiresAt) {
    const base = parseIso(schedule.expiresAt) ?? now;
    const anchor = base.getTime() > now.getTime() ? base : now;
    expiresAt = endOfDay(addRepeatCycle(anchor, cycle)).toISOString();
  }
  if (schedule.dueAt) {
    const base = parseIso(schedule.dueAt) ?? now;
    dueAt = nextRepeatDate(base, cycle, now).toISOString();
  }
  if (!schedule.dueAt && !schedule.expiresAt) {
    dueAt = endOfDay(addRepeatCycle(now, cycle)).toISOString();
  }
  return { dueAt, expiresAt };
}

/** True when completing the card should create its next repeat. */
export function shouldSpawnRepeat(item: Pick<Item, "repeatCycle" | "repeatPaused">): boolean {
  return item.repeatCycle !== "none" && item.repeatPaused !== true;
}
