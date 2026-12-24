import { describe, expect, it } from "vitest";
import {
  REMINDER_LABELS,
  REMINDER_OFFSETS,
  buildIcs,
  buildIcsForScope,
  calendarEventsForItem,
  collectCalendarEvents,
  escapeIcsText,
  foldIcsLine,
  formatReminderTrigger,
  isReminderOffset,
  normalizeReminderMinutes,
  slugifyIcsName,
} from "../lib/ics";
import {
  CALENDAR_STORAGE_KEY,
  defaultCalendarSettings,
  parseCalendarSettings,
  serializeCalendarSettings,
} from "../lib/ics-settings";
import { agendaForDay } from "../lib/week";
import { addDays, endOfDay } from "../lib/dates";
import type { Item } from "../lib/types";

// Monday, June 15, 2026. The week runs Mon Jun 15 to Sun Jun 21.
const now = new Date(2026, 5, 15, 9, 0, 0);
const encoder = new TextEncoder();

function makeItem(overrides: Partial<Item> & { id: string; title: string }): Item {
  return {
    category: "Errand",
    nextAction: "Do the next small step.",
    dueAt: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: now.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    ...overrides,
  };
}

function onDay(offset: number): string {
  return endOfDay(addDays(now, offset)).toISOString();
}

function sampleItems(): Item[] {
  return [
    makeItem({
      id: "water-plants",
      title: "Water plants",
      category: "Home",
      effortMins: 2,
      dueAt: onDay(0),
    }),
    makeItem({
      id: "milk",
      title: "Milk",
      category: "Food",
      effortMins: 2,
      expiresAt: onDay(1),
      amount: 4.5,
    }),
    makeItem({
      id: "electric-bill",
      title: 'Electric bill, "final"',
      category: "Money",
      effortMins: 5,
      amount: 142,
      dueAt: onDay(2),
      nextAction: "Pay before 5pm; avoid fees\nUse autopay \\ check",
      locationHint: "City Power, online",
    }),
    makeItem({
      id: "spinach",
      title: "Spinach",
      category: "Food",
      effortMins: 5,
      expiresAt: onDay(2),
    }),
    makeItem({
      id: "lease",
      title: "Lease renewal",
      category: "Home",
      effortMins: 15,
      dueAt: onDay(3),
      expiresAt: onDay(6),
      nextAction: "Sign and send the copy.",
      amount: 1200,
    }),
    makeItem({
      id: "car-registration",
      title: "Car registration",
      category: "Money",
      effortMins: 15,
      amount: 89,
      dueAt: onDay(4),
    }),
    makeItem({
      id: "next-week",
      title: "Furnace filter",
      category: "Home",
      effortMins: 10,
      dueAt: onDay(8),
    }),
    makeItem({
      id: "done-today",
      title: "Done card",
      category: "Errand",
      status: "done",
      completedAt: now.toISOString(),
      dueAt: onDay(0),
    }),
    makeItem({
      id: "snoozed-today",
      title: "Snoozed card",
      category: "Errand",
      status: "snoozed",
      snoozedUntil: addDays(now, 1).toISOString(),
      dueAt: onDay(0),
    }),
    makeItem({
      id: "no-date",
      title: "No date card",
      category: "Other",
    }),
  ];
}

function unfoldIcs(content: string): string {
  return content.replace(/\r\n[ \t]/g, "");
}

function linesOf(content: string): string[] {
  return unfoldIcs(content).split("\r\n");
}

function physicalLinesOf(content: string): string[] {
  return content.split("\r\n");
}

function countEvents(content: string): number {
  return (content.match(/BEGIN:VEVENT\r\n/g) ?? []).length;
}

function dtstamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

describe("ICS text helpers", () => {
  it("escapes backslashes, newlines, semicolons, and commas", () => {
    expect(escapeIcsText("a,b;c\\d\ne\r\nf")).toBe("a\\,b\\;c\\\\d\\ne\\nf");
    expect(escapeIcsText("plain title")).toBe("plain title");
  });

  it("folds long lines at 75 octets with CRLF and a leading space", () => {
    const longLine = `DESCRIPTION:${"x".repeat(200)}`;
    const folded = foldIcsLine(longLine);
    const physical = folded.split("\r\n");
    expect(physical.length).toBeGreaterThan(2);
    expect(physical.every((line) => encoder.encode(line).length <= 75)).toBe(true);
    expect(physical.slice(1).every((line) => line.startsWith(" "))).toBe(true);
    expect(folded.replace(/\r\n /g, "")).toBe(longLine);
    expect(foldIcsLine("SUMMARY:Short")).toBe("SUMMARY:Short");
  });

  it("does not split multi-byte UTF-8 characters when folding", () => {
    const line = `SUMMARY:${"Café crème ".repeat(12)}🥛 brûlée`;
    const folded = foldIcsLine(line);
    const physical = folded.split("\r\n");
    expect(physical.every((part) => encoder.encode(part).length <= 75)).toBe(true);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (const part of physical) {
      expect(() => decoder.decode(encoder.encode(part))).not.toThrow();
    }
    expect(folded.replace(/\r\n /g, "")).toBe(line);
  });

  it("builds readable file slugs and falls back for symbol-only titles", () => {
    expect(slugifyIcsName('Electric bill, "final"')).toBe("electric-bill-final");
    expect(slugifyIcsName("Café crème brûlée")).toBe("cafe-creme-brulee");
    expect(slugifyIcsName("!!!")).toBe("card");
  });
});

describe("ICS card scope", () => {
  it("exports due and expiry events with a next-day DTEND", () => {
    const item = makeItem({
      id: "lease-1",
      title: "Lease renewal",
      category: "Home",
      effortMins: 15,
      amount: 1200,
      dueAt: onDay(3), // Thu Jun 18
      expiresAt: onDay(15), // Tue Jun 30 (DTEND crosses into July)
      nextAction: "Sign and send the copy.",
    });
    const file = buildIcsForScope([], { kind: "card", item }, now);
    expect(file.filename).toBe("daystack-card-lease-renewal.ics");
    expect(file.calendarName).toBe("Daystack card");
    expect(file.eventCount).toBe(2);
    expect(file.content.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(file.content.endsWith("END:VCALENDAR\r\n")).toBe(true);

    const lines = linesOf(file.content);
    expect(lines).toContain("VERSION:2.0");
    expect(lines).toContain("PRODID:-//Daystack//Daystack 1.0//EN");
    expect(lines).toContain("CALSCALE:GREGORIAN");
    expect(lines).toContain("X-WR-CALNAME:Daystack card");
    expect(lines).toContain("UID:daystack-lease-1-due@daystack.local");
    expect(lines).toContain("UID:daystack-lease-1-expires@daystack.local");
    expect(lines).toContain("DTSTART;VALUE=DATE:20260618");
    expect(lines).toContain("DTEND;VALUE=DATE:20260619");
    expect(lines).toContain("DTSTART;VALUE=DATE:20260630");
    expect(lines).toContain("DTEND;VALUE=DATE:20260701");
    expect(lines).toContain("SUMMARY:Due: Lease renewal");
    expect(lines).toContain("SUMMARY:Expires: Lease renewal");
    expect(lines).toContain(`DTSTAMP:${dtstamp(now)}`);
    expect(lines).toContain("CATEGORIES:Home");
    expect(lines).toContain("TRANSP:TRANSPARENT");
    expect(lines).toContain("DESCRIPTION:Next step: Sign and send the copy.\\nCategory: Home\\nEffort: 15 min\\nAmount: $1\\,200\\nDaystack due date");
    expect(lines).toContain("DESCRIPTION:Next step: Sign and send the copy.\\nCategory: Home\\nEffort: 15 min\\nAmount: $1\\,200\\nDaystack expiry date");
    expect(countEvents(file.content)).toBe(2);
  });

  it("escapes commas, quotes, semicolons, and line breaks in the card file", () => {
    const items = sampleItems();
    const item = items.find((entry) => entry.id === "electric-bill")!;
    const file = buildIcsForScope([], { kind: "card", item }, now);
    expect(file.filename).toBe("daystack-card-electric-bill-final.ics");
    const lines = linesOf(file.content);
    expect(lines).toContain('SUMMARY:Due: Electric bill\\, "final"');
    expect(lines).toContain("UID:daystack-electric-bill-due@daystack.local");
    expect(lines).toContain("DTSTART;VALUE=DATE:20260617");
    expect(lines).toContain("DTEND;VALUE=DATE:20260618");
    expect(lines).toContain(
      "DESCRIPTION:Next step: Pay before 5pm\\; avoid fees\\nUse autopay \\\\ check\\nCategory: Money\\nEffort: 5 min\\nAmount: $142\\nWhere: City Power\\, online\\nDaystack due date",
    );
    expect(file.eventCount).toBe(1);
  });

  it("returns a valid empty calendar for a card with no due or expiry date", () => {
    const item = makeItem({ id: "dateless", title: "Someday" });
    const file = buildIcsForScope([], { kind: "card", item }, now);
    expect(file.eventCount).toBe(0);
    expect(file.events).toEqual([]);
    expect(file.content).toContain("BEGIN:VCALENDAR\r\n");
    expect(file.content).toContain("END:VCALENDAR\r\n");
    expect(file.content).not.toContain("BEGIN:VEVENT");
    expect(file.filename).toBe("daystack-card-someday.ics");
  });

  it("uses CRLF everywhere, folds long lines, and never exceeds 75 octets per physical line", () => {
    const item = makeItem({
      id: "folding",
      title: "A very long card title that needs folding because it keeps going and going past seventy-five octets",
      category: "Other",
      nextAction: "Café crème brûlée — ".repeat(8),
      dueAt: onDay(0),
    });
    const file = buildIcsForScope([], { kind: "card", item }, now);
    expect(file.content.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
    expect(file.content.endsWith("\r\n")).toBe(true);
    const physical = physicalLinesOf(file.content).filter((line) => line.length > 0);
    expect(physical.some((line) => line.startsWith(" "))).toBe(true);
    expect(physical.every((line) => encoder.encode(line).length <= 75)).toBe(true);
    const unfolded = unfoldIcs(file.content).split("\r\n");
    expect(unfolded.some((line) => line.startsWith("SUMMARY:Due: A very long card title"))).toBe(true);
    expect(unfolded.some((line) => line.startsWith("DESCRIPTION:Next step: Café crème brûlée"))).toBe(true);
  });
});

describe("ICS day scope", () => {
  it("exports only active due and expiry events on the selected day", () => {
    const items = sampleItems();
    const wednesday = new Date(2026, 5, 17);
    const file = buildIcsForScope(items, { kind: "day", date: wednesday }, now);
    expect(file.filename).toBe("daystack-day-2026-06-17.ics");
    expect(file.calendarName).toBe("Daystack day");
    expect(file.eventCount).toBe(2);
    expect(countEvents(file.content)).toBe(2);

    const lines = linesOf(file.content);
    expect(lines).toContain("X-WR-CALNAME:Daystack day");
    expect(lines).toContain('SUMMARY:Due: Electric bill\\, "final"');
    expect(lines).toContain("DTSTART;VALUE=DATE:20260617");
    expect(lines).toContain("DTEND;VALUE=DATE:20260618");
    expect(lines).toContain("SUMMARY:Expires: Spinach");
    expect(lines).toContain("DTSTART;VALUE=DATE:20260617");
    expect(lines).toContain("UID:daystack-spinach-expires@daystack.local");
    expect(file.content).not.toContain("Lease renewal");
    expect(file.content).not.toContain("Milk");
    expect(file.content).not.toContain("Car registration");
    expect(file.content).not.toContain("Furnace filter");
  });

  it("hides done and snoozed cards, and ignores cards without dates", () => {
    const items = sampleItems();
    const monday = new Date(2026, 5, 15);
    const file = buildIcsForScope(items, { kind: "day", date: monday }, now);
    expect(file.eventCount).toBe(1);
    expect(file.content).toContain("SUMMARY:Due: Water plants");
    expect(file.content).not.toContain("Done card");
    expect(file.content).not.toContain("Snoozed card");
    expect(file.content).not.toContain("No date card");
    expect(file.filename).toBe("daystack-day-2026-06-15.ics");
  });

  it("includes only the matching event when a card has both a due date and an expiry", () => {
    const items = sampleItems();
    const thursday = new Date(2026, 5, 18);
    const dueOnly = buildIcsForScope(items, { kind: "day", date: thursday }, now);
    expect(dueOnly.eventCount).toBe(1);
    expect(dueOnly.content).toContain("SUMMARY:Due: Lease renewal");
    expect(dueOnly.content).not.toContain("Expires: Lease renewal");

    const sunday = new Date(2026, 5, 21);
    const expiryOnly = buildIcsForScope(items, { kind: "day", date: sunday }, now);
    expect(expiryOnly.eventCount).toBe(1);
    expect(expiryOnly.content).toContain("SUMMARY:Expires: Lease renewal");
    expect(expiryOnly.content).not.toContain("Due: Lease renewal");
  });

  it("returns an empty calendar and eventCount 0 on a day with no events", () => {
    const items = sampleItems();
    const noEventsDay = new Date(2026, 5, 20);
    const file = buildIcsForScope(items, { kind: "day", date: noEventsDay }, now);
    expect(file.eventCount).toBe(0);
    expect(file.content).not.toContain("BEGIN:VEVENT");
    expect(file.content.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(file.content.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(file.filename).toBe("daystack-day-2026-06-20.ics");
  });
});

describe("ICS week scope", () => {
  it("exports every active due date and expiry in the Monday–Sunday week", () => {
    const items = sampleItems();
    const anchor = new Date(2026, 5, 17); // Wednesday mid-week
    const file = buildIcsForScope(items, { kind: "week", date: anchor }, now);
    expect(file.filename).toBe("daystack-week-2026-06-15.ics");
    expect(file.calendarName).toBe("Daystack week");
    expect(file.eventCount).toBe(7);
    expect(countEvents(file.content)).toBe(7);

    const lines = linesOf(file.content);
    expect(lines).toContain("X-WR-CALNAME:Daystack week");
    expect(lines).toContain("SUMMARY:Due: Water plants");
    expect(lines).toContain("SUMMARY:Expires: Milk");
    expect(lines).toContain('SUMMARY:Due: Electric bill\\, "final"');
    expect(lines).toContain("SUMMARY:Expires: Spinach");
    expect(lines).toContain("SUMMARY:Due: Lease renewal");
    expect(lines).toContain("SUMMARY:Expires: Lease renewal");
    expect(lines).toContain("SUMMARY:Due: Car registration");
    expect(lines).toContain("UID:daystack-lease-due@daystack.local");
    expect(lines).toContain("UID:daystack-lease-expires@daystack.local");

    const starts = lines.filter((line) => line.startsWith("DTSTART;VALUE=DATE:")).map((line) => line.slice(-8));
    expect(starts).toEqual([
      "20260615",
      "20260616",
      "20260617",
      "20260617",
      "20260618",
      "20260619",
      "20260621",
    ]);
    const ends = lines.filter((line) => line.startsWith("DTEND;VALUE=DATE:")).map((line) => line.slice(-8));
    expect(ends).toEqual([
      "20260616",
      "20260617",
      "20260618",
      "20260618",
      "20260619",
      "20260620",
      "20260622",
    ]);
    for (const start of starts) {
      expect(start >= "20260615" && start <= "20260621").toBe(true);
    }
  });

  it("leaves out next week, done, snoozed, and dateless cards", () => {
    const items = sampleItems();
    const file = buildIcsForScope(items, { kind: "week", date: new Date(2026, 5, 17) }, now);
    expect(file.content).not.toContain("Furnace filter");
    expect(file.content).not.toContain("Done card");
    expect(file.content).not.toContain("Snoozed card");
    expect(file.content).not.toContain("No date card");
  });

  it("uses the week containing the given anchor date, including Sunday anchors", () => {
    const items = sampleItems();
    const sunday = new Date(2026, 5, 21, 20, 0, 0);
    const file = buildIcsForScope(items, { kind: "week", date: sunday }, now);
    expect(file.filename).toBe("daystack-week-2026-06-15.ics");
    expect(file.eventCount).toBe(7);

    const nextWeekAnchor = new Date(2026, 5, 22); // Monday Jun 22
    const nextFile = buildIcsForScope(items, { kind: "week", date: nextWeekAnchor }, now);
    expect(nextFile.filename).toBe("daystack-week-2026-06-22.ics");
    expect(nextFile.eventCount).toBe(1);
    expect(nextFile.content).toContain("SUMMARY:Due: Furnace filter");
    expect(nextFile.content).toContain("DTSTART;VALUE=DATE:20260623");
    expect(nextFile.content).not.toContain("Lease renewal");
  });

  it("collects the same events as the scope helpers and sorts them by date, title, and kind", () => {
    const items = sampleItems();
    const events = collectCalendarEvents(items, { kind: "week", date: now }, now);
    expect(events).toHaveLength(7);
    const keys = events.map((event) => `${event.dateKey}:${event.kind}:${event.title}`);
    expect(keys).toEqual([
      "20260615:due:Water plants",
      "20260616:expiry:Milk",
      "20260617:expiry:Spinach",
      "20260617:due:Electric bill, \"final\"",
      "20260618:due:Lease renewal",
      "20260619:due:Car registration",
      "20260621:expiry:Lease renewal",
    ].sort((a, b) => {
      const [aDate, aKind, ...aTitle] = a.split(":");
      const [bDate, bKind, ...bTitle] = b.split(":");
      if (aDate !== bDate) return aDate.localeCompare(bDate);
      const titleCompare = aTitle.join(":").localeCompare(bTitle.join(":"));
      if (titleCompare !== 0) return titleCompare;
      return aKind === bKind ? 0 : aKind === "due" ? -1 : 1;
    }));
    expect(events.every((event) => event.uid && event.summary && event.description)).toBe(true);
  });

  it("keeps buildIcs deterministic for the same events and timestamp", () => {
    const events = calendarEventsForItem(sampleItems().find((item) => item.id === "lease")!);
    const first = buildIcs(events, now, "Daystack test");
    const second = buildIcs(events, now, "Daystack test");
    expect(first).toBe(second);
    expect(first).toContain(`DTSTAMP:${dtstamp(now)}`);
    expect(first).toContain("X-WR-CALNAME:Daystack test");
  });
});

describe("ICS everywhere and reminders", () => {
  it("exports a Vault bill card with amount, repeat cycle, and due date", () => {
    const bill = makeItem({
      id: "electric-bill-vault",
      title: "Electric bill",
      category: "Money",
      nextAction: "Pay electric bill before the due date.",
      amount: 142,
      effortMins: 4,
      repeatCycle: "monthly",
      dueAt: onDay(2),
      locationHint: "City Power, online",
    });
    const file = buildIcsForScope([], { kind: "card", item: bill }, now);
    expect(file.filename).toBe("daystack-card-electric-bill.ics");
    expect(file.eventCount).toBe(1);
    const lines = linesOf(file.content);
    expect(lines).toContain("UID:daystack-electric-bill-vault-due@daystack.local");
    expect(lines).toContain("DTSTART;VALUE=DATE:20260617");
    expect(lines).toContain("DTEND;VALUE=DATE:20260618");
    expect(lines).toContain("SUMMARY:Due: Electric bill");
    expect(lines).toContain("CATEGORIES:Money");
    expect(lines).toContain(
      "DESCRIPTION:Next step: Pay electric bill before the due date.\\nCategory: Money\\nEffort: 4 min\\nAmount: $142\\nWhere: City Power\\, online\\nDaystack due date",
    );
    expect(file.content).not.toContain("BEGIN:VALARM");
  });

  it("adds a display alarm at the chosen offset before due and expiry events", () => {
    const item = makeItem({
      id: "lease-remind",
      title: "Lease renewal",
      dueAt: onDay(3),
      expiresAt: onDay(15),
    });
    const dayBefore = buildIcsForScope([], { kind: "card", item }, now, 1440);
    expect(dayBefore.eventCount).toBe(2);
    expect((dayBefore.content.match(/BEGIN:VALARM\r\n/g) ?? []).length).toBe(2);
    const lines = linesOf(dayBefore.content);
    expect(lines.filter((line) => line === "ACTION:DISPLAY").length).toBe(2);
    expect(lines.filter((line) => line === "TRIGGER:-P1D").length).toBe(2);
    expect(lines).toContain("DESCRIPTION:Reminder: Due: Lease renewal");
    expect(lines).toContain("DESCRIPTION:Reminder: Expires: Lease renewal");
    expect(dayBefore.content.indexOf("BEGIN:VALARM")).toBeGreaterThan(dayBefore.content.indexOf("BEGIN:VEVENT"));
    expect(dayBefore.content.indexOf("END:VALARM")).toBeLessThan(dayBefore.content.indexOf("END:VEVENT"));

    expect(linesOf(buildIcsForScope([], { kind: "card", item }, now, 60).content)).toContain("TRIGGER:-PT1H");
    expect(linesOf(buildIcsForScope([], { kind: "card", item }, now, 4320).content)).toContain("TRIGGER:-P3D");
    expect(linesOf(buildIcsForScope([], { kind: "card", item }, now, 10080).content)).toContain("TRIGGER:-P1W");
    expect(buildIcsForScope([], { kind: "card", item }, now, 0).content).not.toContain("BEGIN:VALARM");
    expect(buildIcsForScope([], { kind: "card", item }, now, 999).content).not.toContain("BEGIN:VALARM");
  });

  it("formats reminder triggers and restores calendar settings safely", () => {
    expect(REMINDER_OFFSETS).toEqual([0, 60, 1440, 4320, 10080]);
    expect(REMINDER_LABELS[1440]).toBe("1 day before");
    expect(formatReminderTrigger(60)).toBe("-PT1H");
    expect(formatReminderTrigger(1440)).toBe("-P1D");
    expect(formatReminderTrigger(4320)).toBe("-P3D");
    expect(formatReminderTrigger(10080)).toBe("-P1W");
    expect(formatReminderTrigger(90)).toBe("-PT90M");
    expect(normalizeReminderMinutes(1440)).toBe(1440);
    expect(normalizeReminderMinutes("60")).toBe(60);
    expect(normalizeReminderMinutes(120, 1440)).toBe(1440);
    expect(normalizeReminderMinutes("nope")).toBe(0);
    expect(isReminderOffset(4320)).toBe(true);
    expect(isReminderOffset(120)).toBe(false);

    expect(CALENDAR_STORAGE_KEY).toBe("daystack:ics:v1");
    const raw = serializeCalendarSettings({ version: 1, reminderMinutes: 4320 });
    expect(parseCalendarSettings(raw)).toEqual({ version: 1, reminderMinutes: 4320 });
    expect(parseCalendarSettings(JSON.stringify({ version: 1, reminderMinutes: 999 }))).toEqual({
      version: 1,
      reminderMinutes: 0,
    });
    expect(parseCalendarSettings("broken")).toEqual(defaultCalendarSettings());
    expect(parseCalendarSettings(null)).toEqual({ version: 1, reminderMinutes: 0 });
  });
});

describe("ICS day scope overdue parity with Week agenda", () => {
  function overdueItems(): Item[] {
    return [
      makeItem({
        id: "overdue-rent",
        title: "Rent receipt",
        category: "Money",
        dueAt: onDay(-2),
      }),
      makeItem({
        id: "overdue-and-future-expiry",
        title: "Car insurance",
        category: "Money",
        dueAt: onDay(-3),
        expiresAt: onDay(4),
      }),
      makeItem({
        id: "due-today",
        title: "Water plants",
        category: "Home",
        dueAt: onDay(0),
      }),
      makeItem({
        id: "future-only",
        title: "Furnace filter",
        category: "Home",
        dueAt: onDay(2),
      }),
      makeItem({
        id: "done-overdue",
        title: "Old done card",
        category: "Home",
        status: "done",
        completedAt: now.toISOString(),
        dueAt: onDay(-2),
      }),
      makeItem({
        id: "snoozed-overdue",
        title: "Snoozed overdue card",
        category: "Home",
        status: "snoozed",
        snoozedUntil: addDays(now, 1).toISOString(),
        dueAt: onDay(-2),
      }),
    ];
  }

  it("includes overdue cards in today's day export to match the Week agenda", () => {
    const items = overdueItems();
    const agenda = agendaForDay(items, now, now);
    expect(agenda.map((item) => item.id).sort()).toEqual(["due-today", "overdue-and-future-expiry", "overdue-rent"]);

    const todayExport = buildIcsForScope(items, { kind: "day", date: now }, now);
    const exportedIds = [...new Set(todayExport.events.map((event) => event.itemId))].sort();
    expect(exportedIds).toEqual(agenda.map((item) => item.id).sort());
    expect(todayExport.eventCount).toBe(3);
    expect(todayExport.content).toContain("SUMMARY:Due: Rent receipt");
    expect(todayExport.content).toContain("DTSTART;VALUE=DATE:20260613");
    expect(todayExport.content).toContain("SUMMARY:Due: Car insurance");
    expect(todayExport.content).not.toContain("Expires: Car insurance");
    expect(todayExport.content).toContain("SUMMARY:Due: Water plants");
    expect(todayExport.content).not.toContain("Furnace filter");
    expect(todayExport.content).not.toContain("Old done card");
    expect(todayExport.content).not.toContain("Snoozed overdue card");

    // Other days keep the exact-date rule and do not pull in overdue cards.
    const yesterdayExport = buildIcsForScope(items, { kind: "day", date: addDays(now, -1) }, now);
    expect(yesterdayExport.eventCount).toBe(0);
    expect(yesterdayExport.content).not.toContain("BEGIN:VEVENT");
    const wednesdayExport = buildIcsForScope(items, { kind: "day", date: addDays(now, 2) }, now);
    expect(wednesdayExport.events.map((event) => event.title)).toEqual(["Furnace filter"]);
  });

  it("carries the reminder offset into today's overdue export", () => {
    const items = [makeItem({ id: "overdue-remind", title: "Late bill", category: "Money", dueAt: onDay(-1) })];
    const file = buildIcsForScope(items, { kind: "day", date: now }, now, 1440);
    expect(file.eventCount).toBe(1);
    expect(linesOf(file.content)).toContain("TRIGGER:-P1D");
  });
});

describe("ICS due times and timed alarms", () => {
  it("exports a timed due event with a 30-minute UTC block while expiry stays all-day", () => {
    const item = makeItem({
      id: "dentist-time",
      title: "Dentist visit",
      category: "Errand",
      dueAt: onDay(2), // Wed Jun 17
      dueTime: "17:00",
      expiresAt: onDay(4), // Fri Jun 19
      nextAction: "Bring the insurance card.",
    });
    const file = buildIcsForScope([], { kind: "card", item }, now);
    expect(file.eventCount).toBe(2);
    const dueEvent = file.events.find((event) => event.kind === "due")!;
    expect(dueEvent.time).toBe("17:00");
    expect(file.events.find((event) => event.kind === "expiry")!.time).toBeNull();

    const start = dtstamp(new Date(2026, 5, 17, 17, 0, 0));
    const end = dtstamp(new Date(2026, 5, 17, 17, 30, 0));
    const lines = linesOf(file.content);
    expect(lines).toContain(`DTSTART:${start}`);
    expect(lines).toContain(`DTEND:${end}`);
    expect(lines).not.toContain("DTSTART;VALUE=DATE:20260617");
    // The expiry event stays an all-day event on its own day.
    expect(lines).toContain("DTSTART;VALUE=DATE:20260619");
    expect(lines).toContain("DTEND;VALUE=DATE:20260620");
    expect(lines).toContain(
      "DESCRIPTION:Next step: Bring the insurance card.\\nCategory: Errand\\nEffort: 5 min\\nDue time: 5:00 PM\\nDaystack due date",
    );
  });

  it("sets the alarm offset from the due time instead of midnight", () => {
    const item = makeItem({
      id: "timed-alarm",
      title: "Call the plumber",
      category: "Home",
      dueAt: onDay(2), // Wed Jun 17
      dueTime: "09:30",
    });
    const oneHourBefore = buildIcsForScope([], { kind: "card", item }, now, 60);
    const start = dtstamp(new Date(2026, 5, 17, 9, 30, 0));
    const lines = linesOf(oneHourBefore.content);
    expect(lines).toContain(`DTSTART:${start}`);
    expect(lines).not.toContain("DTSTART;VALUE=DATE:20260617");
    expect(lines).toContain("TRIGGER:-PT1H");
    expect(lines).toContain("DESCRIPTION:Reminder: Due: Call the plumber");
    // A day-before alarm is also relative to the timed start (09:30 the day before).
    expect(linesOf(buildIcsForScope([], { kind: "card", item }, now, 1440).content)).toContain("TRIGGER:-P1D");
    // The alarm sits inside the timed event, after its DTSTART.
    const content = oneHourBefore.content;
    expect(content.indexOf("BEGIN:VALARM")).toBeGreaterThan(content.indexOf(`DTSTART:${start}`));
    expect(content.indexOf("END:VALARM")).toBeLessThan(content.indexOf("END:VEVENT"));
  });

  it("keeps cards without a due time as all-day events with day-based alarms", () => {
    const noTime = makeItem({
      id: "no-time",
      title: "Pay rent",
      category: "Money",
      dueAt: onDay(2), // Wed Jun 17
    });
    const file = buildIcsForScope([], { kind: "card", item: noTime }, now, 60);
    expect(file.events).toHaveLength(1);
    expect(file.events[0].time).toBeNull();
    const lines = linesOf(file.content);
    expect(lines).toContain("DTSTART;VALUE=DATE:20260617");
    expect(lines).toContain("DTEND;VALUE=DATE:20260618");
    expect(lines).toContain("TRIGGER:-PT1H");
    expect(lines.some((line) => line.startsWith("DTSTART:"))).toBe(false);
    expect(lines.some((line) => line.includes("Due time:"))).toBe(false);

    // An invalid time is ignored and the event falls back to all-day.
    const badTime = makeItem({
      id: "bad-time",
      title: "Pay water",
      category: "Money",
      dueAt: onDay(2),
      dueTime: "25:99",
    });
    const badFile = buildIcsForScope([], { kind: "card", item: badTime }, now, 60);
    expect(badFile.events[0].time).toBeNull();
    expect(linesOf(badFile.content)).toContain("DTSTART;VALUE=DATE:20260617");
  });

  it("exports several picked cards into one calendar file with mixed timed and all-day events", () => {
    const items = [
      makeItem({
        id: "timed-pick",
        title: "Dentist",
        category: "Errand",
        dueAt: onDay(2),
        dueTime: "17:00",
      }),
      makeItem({ id: "day-pick", title: "Milk", category: "Food", expiresAt: onDay(1) }),
      makeItem({ id: "undated-pick", title: "Someday", category: "Other" }),
    ];
    const file = buildIcsForScope([], { kind: "cards", items }, now, 60);
    expect(file.filename).toBe("daystack-cards-2026-06-15.ics");
    expect(file.calendarName).toBe("Daystack cards");
    expect(file.eventCount).toBe(2);
    const lines = linesOf(file.content);
    expect(lines).toContain("X-WR-CALNAME:Daystack cards");
    expect(lines).toContain(`DTSTART:${dtstamp(new Date(2026, 5, 17, 17, 0, 0))}`);
    expect(lines).toContain("DTSTART;VALUE=DATE:20260616");
    expect(file.content).not.toContain("Someday");
    expect(lines.filter((line) => line === "TRIGGER:-PT1H")).toHaveLength(2);
  });
});
