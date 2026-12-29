import { addDays, nextWeekday, startOfDay, toDateInputValue } from "./dates";

export const QUICK_DATE_SHORTCUTS = [
  { id: "today", label: "Today" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "next-monday", label: "Next Monday" },
  { id: "in-a-week", label: "In a week" },
] as const;

export type QuickDateShortcut = (typeof QUICK_DATE_SHORTCUTS)[number]["id"];

/** Local date for a quick due-date chip. Next Monday always means a later Monday. */
export function quickDateShortcutDate(shortcut: QuickDateShortcut, now: Date): Date {
  const today = startOfDay(now);
  if (shortcut === "today") return today;
  if (shortcut === "tomorrow") return addDays(today, 1);
  if (shortcut === "next-monday") return nextWeekday(today, 1, false);
  return addDays(today, 7);
}

/** The yyyy-mm-dd value for a date input after picking a quick due-date chip. */
export function quickDateShortcutKey(shortcut: QuickDateShortcut, now: Date): string {
  return toDateInputValue(quickDateShortcutDate(shortcut, now));
}
