import type { RepeatCycle } from "./types";
import { addDays, addMonths } from "./dates";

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
