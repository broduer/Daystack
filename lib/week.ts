import type { Item } from "./types";
import {
  addDays,
  calendarDayDiff,
  endOfWeek,
  isSameDay,
  parseIso,
  startOfDay,
  startOfWeek,
  toDateInputValue,
  WEEKDAY_SHORT,
} from "./dates";
import { isItemActive, isOverdue } from "./stack";

export interface WeekDay {
  date: Date;
  key: string;
  weekdayShort: string;
  weekdayLong: string;
  dayNumber: number;
  isToday: boolean;
}

export const SUNDAY_RESET_STEPS: Array<{ id: string; label: string; hint: string }> = [
  { id: "use-soon", label: "Use or freeze expiring food", hint: "Check the fridge before the week starts." },
  { id: "bills", label: "Glance at bills due this week", hint: "No surprises in the Vault." },
  { id: "meals", label: "Plan three easy meals", hint: "Pick from what you already have." },
  { id: "inbox", label: "Clear the dump box", hint: "Get loose notes out of your head." },
  { id: "trash", label: "Take out trash and recycling", hint: "A five-minute reset for the kitchen." },
  { id: "future", label: "Pick one thing for future you", hint: "Book it, pay it, or put it on the calendar." },
];

export const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export function getWeekDays(now: Date): WeekDay[] {
  const monday = startOfWeek(now);
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(monday, index);
    return {
      date,
      key: toDateInputValue(date),
      weekdayShort: WEEKDAY_SHORT[date.getDay()],
      weekdayLong: WEEKDAY_LONG[date.getDay()],
      dayNumber: date.getDate(),
      isToday: isSameDay(date, now),
    };
  });
}

/** Active items scheduled on a day. Done and still-snoozed cards stay hidden. Overdue items roll into today. */
export function agendaForDay(items: Item[], day: Date, now: Date): Item[] {
  const today = startOfDay(now);
  const dayStart = startOfDay(day);
  const isToday = isSameDay(dayStart, today);
  const result: Item[] = [];

  for (const item of items) {
    if (!isItemActive(item, now)) continue;
    const due = parseIso(item.dueAt);
    const expires = parseIso(item.expiresAt);
    const onThisDay = Boolean((due && isSameDay(due, dayStart)) || (expires && isSameDay(expires, dayStart)));
    const overdueRolledIn = isToday && isOverdue(item, today);
    if (onThisDay || overdueRolledIn) result.push(item);
  }

  return result.sort((a, b) => {
    const aDate = parseIso(a.dueAt) ?? parseIso(a.expiresAt);
    const bDate = parseIso(b.dueAt) ?? parseIso(b.expiresAt);
    const aTime = aDate?.getTime() ?? Number.POSITIVE_INFINITY;
    const bTime = bDate?.getTime() ?? Number.POSITIVE_INFINITY;
    if (aTime !== bTime) return aTime - bTime;
    return a.title.localeCompare(b.title);
  });
}

/** Completed items whose completion falls inside the current Monday–Sunday week. */
export function loopsClosedThisWeek(items: Item[], now: Date): Item[] {
  const start = startOfWeek(now).getTime();
  const end = endOfWeek(now).getTime();
  return items
    .filter((item) => {
      if (item.status !== "done" || !item.completedAt) return false;
      const completed = new Date(item.completedAt).getTime();
      return !Number.isNaN(completed) && completed >= start && completed <= end;
    })
    .sort((a, b) => new Date(b.completedAt as string).getTime() - new Date(a.completedAt as string).getTime());
}

function foodValue(item: Item): number {
  if (typeof item.estimatedValue === "number" && Number.isFinite(item.estimatedValue)) return item.estimatedValue;
  if (typeof item.amount === "number" && Number.isFinite(item.amount)) return item.amount;
  return 0;
}

/** Estimated value of food completed this week before it expired. */
export function foodSavedThisWeek(items: Item[], now: Date): number {
  const total = loopsClosedThisWeek(items, now)
    .filter((item) => item.category === "Food" && item.completedAt)
    .filter((item) => {
      const expires = parseIso(item.expiresAt);
      if (!expires) return true;
      return new Date(item.completedAt as string).getTime() <= expires.getTime();
    })
    .reduce((sum, item) => sum + foodValue(item), 0);
  return Math.round(total * 100) / 100;
}

/** Counts per week day, useful for the strip badges. */
export function weekCounts(items: Item[], days: WeekDay[], now: Date): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const day of days) {
    counts[day.key] = agendaForDay(items, day.date, now).length;
  }
  return counts;
}

export function relativeDayLabel(day: Date, now: Date): string {
  const diff = calendarDayDiff(day, now);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric" }).format(day);
}
