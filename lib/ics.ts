import type { Item } from "./types";
import {
  addDays,
  formatMinutes,
  formatMoney,
  parseIso,
  startOfWeek,
  toDateInputValue,
} from "./dates";
import { isItemActive } from "./stack";

export type CalendarEventKind = "due" | "expiry";

export interface CalendarEvent {
  uid: string;
  itemId: string;
  title: string;
  kind: CalendarEventKind;
  /** Local calendar day of the event, formatted as YYYYMMDD. */
  dateKey: string;
  /** Local midnight of the event day. */
  date: Date;
  summary: string;
  description: string;
  category: string;
}

export type IcsScope =
  | { kind: "card"; item: Item }
  | { kind: "day"; date: Date }
  | { kind: "week"; date: Date };

export interface IcsExport {
  filename: string;
  calendarName: string;
  content: string;
  eventCount: number;
  events: CalendarEvent[];
}

/** Escapes a value for an iCalendar TEXT property (RFC 5545 section 3.3.11). */
export function escapeIcsText(value: string): string {
  return String(value)
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/**
 * Folds a content line to 75 octets or fewer, using CRLF + a single space for
 * continuation lines. Multi-byte UTF-8 characters are never split.
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  let result = "";
  let current = "";
  let currentBytes = 0;
  let limit = 75;
  for (const char of line) {
    const charBytes = encoder.encode(char).length;
    if (currentBytes + charBytes > limit) {
      result += `${current}\r\n `;
      current = char;
      currentBytes = charBytes;
      // Continuation lines include the leading space in the 75-octet limit.
      limit = 74;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }
  return `${result}${current}`;
}

function formatIcsDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

function formatIcsStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function localDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function safeUidPart(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "item";
}

export function slugifyIcsName(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || "card";
}

function eventDescription(item: Item, kind: CalendarEventKind): string {
  const lines = [
    `Next step: ${item.nextAction}`,
    `Category: ${item.category}`,
    `Effort: ${formatMinutes(item.effortMins)}`,
  ];
  if (item.amount !== null && item.amount > 0) lines.push(`Amount: ${formatMoney(item.amount)}`);
  if (item.locationHint) lines.push(`Where: ${item.locationHint}`);
  lines.push(kind === "due" ? "Daystack due date" : "Daystack expiry date");
  return lines.join("\n");
}

/** Builds calendar events for a card: one for its due date and one for its expiry date, when set. */
export function calendarEventsForItem(item: Item): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const baseId = `daystack-${safeUidPart(item.id)}`;

  if (due) {
    const day = localDay(due);
    events.push({
      uid: `${baseId}-due@daystack.local`,
      itemId: item.id,
      title: item.title,
      kind: "due",
      dateKey: formatIcsDate(day),
      date: day,
      summary: `Due: ${item.title}`,
      description: eventDescription(item, "due"),
      category: item.category,
    });
  }
  if (expires) {
    const day = localDay(expires);
    events.push({
      uid: `${baseId}-expires@daystack.local`,
      itemId: item.id,
      title: item.title,
      kind: "expiry",
      dateKey: formatIcsDate(day),
      date: day,
      summary: `Expires: ${item.title}`,
      description: eventDescription(item, "expiry"),
      category: item.category,
    });
  }
  return events;
}

function compareCalendarEvents(a: CalendarEvent, b: CalendarEvent): number {
  if (a.dateKey !== b.dateKey) return a.dateKey.localeCompare(b.dateKey);
  if (a.title !== b.title) return a.title.localeCompare(b.title);
  if (a.kind === b.kind) return 0;
  return a.kind === "due" ? -1 : 1;
}

/**
 * Collects events for one scope:
 * - card: the item's due and expiry dates (active or not).
 * - day: active cards with a due date or expiry on that calendar day.
 * - week: active cards with a due date or expiry in the Monday–Sunday week around scope.date.
 */
export function collectCalendarEvents(items: Item[], scope: IcsScope, now: Date): CalendarEvent[] {
  if (scope.kind === "card") {
    return calendarEventsForItem(scope.item).sort(compareCalendarEvents);
  }
  const active = items.filter((item) => isItemActive(item, now));
  const events = active.flatMap((item) => calendarEventsForItem(item));
  if (scope.kind === "day") {
    const dayKey = formatIcsDate(localDay(scope.date));
    return events.filter((event) => event.dateKey === dayKey).sort(compareCalendarEvents);
  }
  const weekStart = startOfWeek(scope.date);
  const weekEnd = addDays(weekStart, 6);
  const startKey = formatIcsDate(weekStart);
  const endKey = formatIcsDate(weekEnd);
  return events
    .filter((event) => event.dateKey >= startKey && event.dateKey <= endKey)
    .sort(compareCalendarEvents);
}

function eventLines(event: CalendarEvent, now: Date): string[] {
  return [
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(event.uid)}`,
    `DTSTAMP:${formatIcsStamp(now)}`,
    `DTSTART;VALUE=DATE:${formatIcsDate(event.date)}`,
    `DTEND;VALUE=DATE:${formatIcsDate(addDays(event.date, 1))}`,
    `SUMMARY:${escapeIcsText(event.summary)}`,
    `DESCRIPTION:${escapeIcsText(event.description)}`,
    `CATEGORIES:${escapeIcsText(event.category)}`,
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
  ];
}

/** Builds a complete RFC 5545 iCalendar document with CRLF line endings and folded lines. */
export function buildIcs(events: CalendarEvent[], now: Date, calendarName = "Daystack"): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Daystack//Daystack 1.0//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
    ...events.flatMap((event) => eventLines(event, now)),
    "END:VCALENDAR",
  ];
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

export function buildIcsForScope(items: Item[], scope: IcsScope, now: Date): IcsExport {
  const events = collectCalendarEvents(items, scope, now);
  let filename: string;
  let calendarName: string;

  if (scope.kind === "card") {
    filename = `daystack-card-${slugifyIcsName(scope.item.title)}.ics`;
    calendarName = "Daystack card";
  } else if (scope.kind === "day") {
    filename = `daystack-day-${toDateInputValue(scope.date)}.ics`;
    calendarName = "Daystack day";
  } else {
    filename = `daystack-week-${toDateInputValue(startOfWeek(scope.date))}.ics`;
    calendarName = "Daystack week";
  }

  return {
    filename,
    calendarName,
    content: buildIcs(events, now, calendarName),
    eventCount: events.length,
    events,
  };
}
