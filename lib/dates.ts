const DAY_MS = 86_400_000;

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function endOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

/** Adds calendar months and clamps the day (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: Date, months: number): Date {
  const day = date.getDate();
  const next = new Date(date);
  next.setDate(1);
  next.setMonth(next.getMonth() + months);
  const daysInMonth = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
  next.setDate(Math.min(day, daysInMonth));
  return next;
}

/** Whole calendar days between two dates, ignoring time of day and DST shifts. */
export function calendarDayDiff(target: Date, from: Date): number {
  const a = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
  const b = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  return Math.round((a - b) / DAY_MS);
}

export function hoursUntil(target: Date, from: Date): number {
  return (target.getTime() - from.getTime()) / 3_600_000;
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  );
}

export function isSameMonth(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

/** Monday 00:00 of the week that contains the given date. */
export function startOfWeek(date: Date): Date {
  const day = startOfDay(date);
  const offset = (day.getDay() + 6) % 7;
  return addDays(day, -offset);
}

export function endOfWeek(date: Date): Date {
  return endOfDay(addDays(startOfWeek(date), 6));
}

export function weekKey(date: Date): string {
  return toDateInputValue(startOfWeek(date));
}

/** The next date on which the given weekday occurs. `includeToday` allows a delta of 0. */
export function nextWeekday(date: Date, weekday: number, includeToday = true): Date {
  const today = startOfDay(date);
  const delta = (weekday - today.getDay() + 7) % 7;
  if (delta === 0 && !includeToday) return addDays(today, 7);
  return addDays(today, delta);
}

/** The given weekday in the next Monday-based calendar week. */
export function weekdayNextWeek(date: Date, weekday: number): Date {
  const monday = addDays(startOfWeek(date), 7);
  const offset = (weekday + 6) % 7;
  return addDays(monday, offset);
}

/** Converts a Date into a local yyyy-mm-dd string for date inputs and week keys. */
export function toDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Parses a yyyy-mm-dd input value as the end of that local day. */
export function fromDateInputValue(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return null;
  if (date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) return null;
  return endOfDay(date);
}

export function parseIso(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatShortDate(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date);
}

export function formatLongDate(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(date);
}

export function formatMonthYear(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(date);
}

export function formatTime(date: Date): string {
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(date);
}

/**
 * Cleans a due time into 24-hour "HH:mm", accepting "5pm", "5:30 pm", "17:00", or "9:05".
 * Returns null for blank or invalid input.
 */
export function normalizeDueTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const clock = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (clock) return `${clock[1].padStart(2, "0")}:${clock[2]}`;
  const meridiem = /^(\d{1,2})(?::([0-5]\d))?\s*(am|pm)$/i.exec(trimmed);
  if (!meridiem) return null;
  let hour = Number(meridiem[1]);
  if (hour < 1 || hour > 12) return null;
  const suffix = meridiem[3].toLowerCase();
  if (suffix === "am" && hour === 12) hour = 0;
  if (suffix === "pm" && hour !== 12) hour += 12;
  return `${String(hour).padStart(2, "0")}:${meridiem[2] ?? "00"}`;
}

/** Combines the local calendar day of `date` with an "HH:mm" time. */
export function combineDateAndTime(date: Date, time: string): Date | null {
  const normalized = normalizeDueTime(time);
  if (!normalized) return null;
  const [hours, minutes] = normalized.split(":").map(Number);
  const result = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hours, minutes, 0, 0);
  return Number.isNaN(result.getTime()) ? null : result;
}

/** Formats an "HH:mm" due time for display, such as "5:00 PM". */
export function formatDueTime(value: string | null | undefined): string | null {
  const normalized = normalizeDueTime(value);
  if (!normalized) return null;
  const [hours, minutes] = normalized.split(":").map(Number);
  return formatTime(new Date(2000, 0, 1, hours, minutes));
}

/** Returns "Friday" for dates within the coming week, otherwise "Dec 31". */
export function dayLabel(target: Date, now: Date): string {
  const diff = calendarDayDiff(target, now);
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  if (diff === -1) return "yesterday";
  if (diff > 1 && diff <= 6) return WEEKDAY_NAMES[target.getDay()];
  return formatShortDate(target);
}

export function formatMoney(value: number): string {
  const hasCents = Math.abs(value % 1) > 0.001;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** "Overdue by 2 days", "Due today", "Due Friday". */
export function dueLabel(target: Date, now: Date): string {
  const diff = calendarDayDiff(target, now);
  if (diff < 0) return `Overdue by ${Math.abs(diff)} ${Math.abs(diff) === 1 ? "day" : "days"}`;
  return `Due ${dayLabel(target, now)}`;
}

/** "Expired yesterday", "Expires today", "Expires Friday". */
export function expiryLabel(target: Date, now: Date): string {
  const diff = calendarDayDiff(target, now);
  if (diff < 0) return `Expired ${dayLabel(target, now)}`;
  return `Expires ${dayLabel(target, now)}`;
}
