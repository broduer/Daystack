import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReminderHistoryList } from "@/components/reminder-history-list";
import { fromDateInputValue, toDateInputValue } from "../lib/dates";
import {
  DUE_REMINDER_ACTION_SNOOZE,
  DUE_REMINDER_ACTION_SNOOZE_60,
  DUE_REMINDER_ACTION_SNOOZE_TOMORROW,
  DUE_REMINDER_GRACE_MS,
  DUE_REMINDER_SNOOZE_OPTIONS,
  buildDueReminder,
  dueReminderSnoozeOption,
  parseDueReminderAction,
  snoozeDueReminderItem,
} from "../lib/due-reminders";
import {
  REMINDER_HISTORY_LIMIT,
  REMINDER_HISTORY_STORAGE_KEY,
  REMINDER_MISSED_WINDOW_MS,
  clearReminderHistory,
  collectMissedReminderEvents,
  normalizeReminderHistory,
  parseReminderHistory,
  recordReminderEvent,
  recordReminderEvents,
  reminderOccurrenceId,
  reminderOutcomeText,
  restoreReminderHistory,
  serializeReminderHistory,
  type ReminderHistoryEntry,
} from "../lib/reminder-history";
import type { Item } from "../lib/types";

// Thursday, December 24, 2026 at 5:00:05 PM local time.
const NOW = new Date(2026, 11, 24, 17, 0, 5);

function date(key: string): string {
  const parsed = fromDateInputValue(key);
  if (!parsed) throw new Error(`Bad test date: ${key}`);
  return parsed.toISOString();
}

function makeItem(id: string, overrides: Partial<Item> = {}): Item {
  return {
    id,
    title: "Electric bill",
    category: "Money",
    nextAction: "Pay it.",
    dueAt: date("2026-12-24"),
    dueTime: "17:00",
    expiresAt: null,
    amount: 142,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    ...overrides,
  };
}

function event(
  index: number,
  overrides: Partial<ReminderHistoryEntry> = {},
): ReminderHistoryEntry {
  const occurredAt = new Date(2026, 11, 24, 17, index, 0).toISOString();
  const dueAt = new Date(2026, 11, 24, 17, index, 0).toISOString();
  return {
    id: reminderOccurrenceId(`card-${index}`, dueAt),
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    dueAt,
    outcome: "shown",
    snoozedTo: null,
    occurredAt,
    ...overrides,
  };
}

describe("reminder snooze choices", () => {
  it("offers 15 min, 1 hour, and tomorrow 8 AM in notifications and toasts", () => {
    expect(DUE_REMINDER_SNOOZE_OPTIONS.map((option) => option.action)).toEqual([
      "snooze-15",
      "snooze-60",
      "snooze-tomorrow",
    ]);
    expect(DUE_REMINDER_SNOOZE_OPTIONS.map((option) => option.title)).toEqual([
      "Snooze 15 min",
      "Snooze 1 hour",
      "Tomorrow 8 AM",
    ]);
    expect(DUE_REMINDER_SNOOZE_OPTIONS.map((option) => option.confirmation)).toEqual([
      "Snoozed 15 min",
      "Snoozed 1 hour",
      "Snoozed to tomorrow 8 AM",
    ]);
    for (const option of DUE_REMINDER_SNOOZE_OPTIONS) {
      expect(parseDueReminderAction(option.action)).toBe(option.action);
      expect(dueReminderSnoozeOption(option.action)?.title).toBe(option.title);
    }
    expect(dueReminderSnoozeOption("done")).toBeNull();
  });

  it("snoozes 15 minutes and reminds again at the new time", () => {
    const bill = makeItem("bill-1");
    const snoozed = snoozeDueReminderItem(bill, NOW, DUE_REMINDER_ACTION_SNOOZE);
    expect(snoozed).not.toBeNull();
    expect(toDateInputValue(new Date(snoozed?.dueAt ?? ""))).toBe("2026-12-24");
    expect(snoozed?.dueTime).toBe("17:15");
    expect(buildDueReminder(snoozed!)?.scheduledAt).toBe(new Date(2026, 11, 24, 17, 15, 0).getTime());
  });

  it("snoozes 1 hour, clearing seconds and crossing midnight safely", () => {
    const bill = makeItem("bill-1");
    const snoozed = snoozeDueReminderItem(bill, NOW, DUE_REMINDER_ACTION_SNOOZE_60);
    expect(snoozed).not.toBeNull();
    expect(toDateInputValue(new Date(snoozed?.dueAt ?? ""))).toBe("2026-12-24");
    expect(snoozed?.dueTime).toBe("18:00");
    expect(buildDueReminder(snoozed!)?.scheduledAt).toBe(new Date(2026, 11, 24, 18, 0, 0).getTime());

    const late = makeItem("late-1", { title: "Late bill" });
    const midnight = snoozeDueReminderItem(late, new Date(2026, 11, 24, 23, 30, 45), "snooze-60");
    expect(midnight?.dueTime).toBe("00:30");
    expect(toDateInputValue(new Date(midnight?.dueAt ?? ""))).toBe("2026-12-25");
    expect(buildDueReminder(midnight!)?.scheduledAt).toBe(new Date(2026, 11, 25, 0, 30, 0).getTime());
  });

  it("snoozes to tomorrow 8:00 AM local time", () => {
    const bill = makeItem("bill-1");
    const snoozed = snoozeDueReminderItem(bill, NOW, DUE_REMINDER_ACTION_SNOOZE_TOMORROW);
    expect(snoozed).not.toBeNull();
    expect(snoozed?.status).toBe("open");
    expect(snoozed?.title).toBe("Electric bill");
    expect(toDateInputValue(new Date(snoozed?.dueAt ?? ""))).toBe("2026-12-25");
    expect(snoozed?.dueTime).toBe("08:00");
    const reminder = buildDueReminder(snoozed!);
    expect(reminder?.scheduledAt).toBe(new Date(2026, 11, 25, 8, 0, 0).getTime());
    expect(reminder?.timeLabel).toBe("8:00 AM");
    expect(reminder?.title).toBe("8:00 AM · Electric bill");
    expect(reminder?.key).not.toBe(buildDueReminder(bill)?.key);

    // The new time gets its own reminder, and the old key does not block it.
    const oldKey = buildDueReminder(bill)?.key ?? "";
    expect(reminder?.key).not.toBe(oldKey);
    expect(
      snoozeDueReminderItem(makeItem("done", { status: "done" }), NOW, "snooze-tomorrow"),
    ).toBeNull();
    expect(
      snoozeDueReminderItem(makeItem("untimed", { dueTime: null }), NOW, "snooze-60"),
    ).toBeNull();
  });
});

describe("reminder history", () => {
  it("keeps one row per reminder and records what happened to it", () => {
    const bill = makeItem("bill-1", { title: "Electric bill" });
    const dueAt = new Date(2026, 11, 24, 17, 0, 0).toISOString();
    const shownAt = new Date(2026, 11, 24, 17, 0, 5).toISOString();
    let history: ReminderHistoryEntry[] = [];
    history = recordReminderEvent(history, {
      itemId: "bill-1",
      itemTitle: bill.title,
      dueAt,
      outcome: "shown",
      occurredAt: shownAt,
    });
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      id: reminderOccurrenceId("bill-1", dueAt),
      itemTitle: "Electric bill",
      dueAt,
      outcome: "shown",
      snoozedTo: null,
    });
    expect(reminderOutcomeText(history[0])).toBe("Shown");

    // Done updates the same reminder row instead of adding a second one.
    history = recordReminderEvent(history, {
      itemId: "bill-1",
      itemTitle: bill.title,
      dueAt,
      outcome: "done",
      occurredAt: new Date(2026, 11, 24, 17, 1, 0).toISOString(),
    });
    expect(history).toHaveLength(1);
    expect(history[0].outcome).toBe("done");
    expect(reminderOutcomeText(history[0])).toBe("Done");

    // A late "shown" never downgrades a recorded outcome.
    const same = recordReminderEvent(history, {
      itemId: "bill-1",
      itemTitle: bill.title,
      dueAt,
      outcome: "shown",
      occurredAt: new Date(2026, 11, 24, 17, 2, 0).toISOString(),
    });
    expect(same).toBe(history);

    const snoozedTo = new Date(2026, 11, 24, 18, 0, 0).toISOString();
    const snoozed = recordReminderEvent([], {
      itemId: "bill-1",
      itemTitle: bill.title,
      dueAt,
      outcome: "snoozed",
      snoozedTo,
      occurredAt: new Date(2026, 11, 24, 17, 0, 10).toISOString(),
    });
    expect(snoozed[0].snoozedTo).toBe(snoozedTo);
    expect(reminderOutcomeText(snoozed[0])).toBe("Snoozed to 6:00 PM");

    const nextDay = recordReminderEvent([], {
      itemId: "bill-1",
      itemTitle: bill.title,
      dueAt,
      outcome: "snoozed",
      snoozedTo: new Date(2026, 11, 25, 8, 0, 0).toISOString(),
      occurredAt: new Date(2026, 11, 24, 17, 0, 10).toISOString(),
    });
    expect(reminderOutcomeText(nextDay[0])).toBe("Snoozed to Dec 25 · 8:00 AM");

    const missed = recordReminderEvent([], {
      itemId: "bill-1",
      itemTitle: bill.title,
      dueAt,
      outcome: "missed",
      occurredAt: new Date(2026, 11, 24, 18, 30, 0).toISOString(),
    });
    expect(missed[0].outcome).toBe("missed");
    expect(reminderOutcomeText(missed[0])).toBe("Missed");
  });

  it("orders newest first and keeps only the last twenty reminders", () => {
    let history: ReminderHistoryEntry[] = [];
    for (let index = 1; index <= 25; index += 1) {
      history = recordReminderEvent(history, event(index));
    }
    expect(REMINDER_HISTORY_LIMIT).toBe(20);
    expect(history).toHaveLength(20);
    expect(history[0].itemId).toBe("card-25");
    expect(history[1].itemId).toBe("card-24");
    expect(history[history.length - 1].itemId).toBe("card-6");
    expect(history.some((entry) => entry.itemId === "card-5")).toBe(false);

    // Updating an old reminder moves it to the top as the latest outcome.
    const updated = recordReminderEvent(history, {
      itemId: "card-6",
      itemTitle: "Card 6",
      dueAt: new Date(2026, 11, 24, 17, 6, 0).toISOString(),
      outcome: "done",
      occurredAt: new Date(2026, 11, 24, 19, 0, 0).toISOString(),
    });
    expect(updated).toHaveLength(20);
    expect(updated[0].itemId).toBe("card-6");
    expect(updated[0].outcome).toBe("done");
    expect(updated.some((entry) => entry.itemId === "card-7")).toBe(true);
    expect(updated.some((entry) => entry.itemId === "card-5")).toBe(false);

    const empty: ReminderHistoryEntry[] = [];
    expect(recordReminderEvents(empty, [])).toBe(empty);
  });

  it("round-trips through storage and drops bad data", () => {
    expect(REMINDER_HISTORY_STORAGE_KEY).toBe("daystack:reminder-history:v1");
    const entries = [event(1), event(2), event(2)];
    const normalized = normalizeReminderHistory(entries);
    expect(normalized.map((entry) => entry.itemId)).toEqual(["card-2", "card-1"]);
    // A reminder shown then snoozed keeps the snoozed target after reload.
    const snoozed = recordReminderEvent([], {
      itemId: "bill-1",
      itemTitle: "Electric bill",
      dueAt: new Date(2026, 11, 24, 17, 0, 0).toISOString(),
      outcome: "snoozed",
      snoozedTo: new Date(2026, 11, 24, 18, 0, 0).toISOString(),
      occurredAt: new Date(2026, 11, 24, 17, 0, 5).toISOString(),
    });
    const raw = serializeReminderHistory(snoozed);
    const parsed = parseReminderHistory(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toEqual(snoozed[0]);
    expect(parseReminderHistory(null)).toEqual([]);
    expect(parseReminderHistory("not-json")).toEqual([]);
    expect(parseReminderHistory(JSON.stringify({ version: 1, entries: [{ id: "" }] }))).toEqual([]);
    expect(parseReminderHistory(JSON.stringify({ version: 2, entries: snoozed }))).toEqual([]);
  });

  it("marks reminders missed once when the window passed with no shown reminder", () => {
    const bill = makeItem("bill-1");
    const missedAt = new Date(new Date(2026, 11, 24, 17, 0, 0).getTime() + DUE_REMINDER_GRACE_MS + 60_000);
    expect(collectMissedReminderEvents([bill], NOW, [], [])).toEqual([]);
    expect(
      collectMissedReminderEvents([bill], new Date(2026, 11, 24, 17, 30, 0), [], []),
    ).toEqual([]);

    const events = collectMissedReminderEvents([bill], missedAt, [], []);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      itemId: "bill-1",
      itemTitle: "Electric bill",
      outcome: "missed",
    });
    const history = recordReminderEvents([], events);
    expect(history).toHaveLength(1);
    expect(reminderOutcomeText(history[0])).toBe("Missed");

    // Never duplicate an occurrence that already has history or was sent.
    expect(collectMissedReminderEvents([bill], missedAt, history, [])).toEqual([]);
    const sentKey = buildDueReminder(bill)?.key ?? "";
    expect(collectMissedReminderEvents([bill], missedAt, [], [sentKey])).toEqual([]);

    // Reminders older than the missed window are left alone.
    const tooLate = new Date(missedAt.getTime() + REMINDER_MISSED_WINDOW_MS + 60_000);
    expect(collectMissedReminderEvents([bill], tooLate, [], [])).toEqual([]);
  });

  it("clears after confirmation and restores the cleared reminders with Undo", () => {
    const entries = [event(2), event(1)];
    const cancelled = clearReminderHistory(entries, false);
    expect(cancelled).toBe(entries);
    expect(cancelled).toHaveLength(2);
    expect(clearReminderHistory(entries, true)).toEqual([]);

    const restored = restoreReminderHistory([], entries);
    expect(restored.map((entry) => entry.itemId)).toEqual(["card-2", "card-1"]);

    // Newer reminders recorded while cleared stay on top after Undo.
    const newer = event(3);
    const withNewer = restoreReminderHistory([newer], entries);
    expect(withNewer.map((entry) => entry.itemId)).toEqual(["card-3", "card-2", "card-1"]);
    expect(withNewer[0]).toEqual(newer);

    // Restore still caps at twenty and ignores an empty clear snapshot.
    const full: ReminderHistoryEntry[] = [];
    for (let index = 1; index <= REMINDER_HISTORY_LIMIT; index += 1) {
      full.push(recordReminderEvent([], event(index))[0]);
    }
    const late = [event(102), event(101)];
    const capped = restoreReminderHistory(late, full);
    expect(capped).toHaveLength(REMINDER_HISTORY_LIMIT);
    expect(capped.slice(0, 2).map((entry) => entry.itemId)).toEqual(["card-102", "card-101"]);
    expect(restoreReminderHistory(late, [])).toBe(late);
  });

  it("renders the history list with card, due time, and outcome", () => {
    const dueAt = new Date(2026, 11, 24, 17, 0, 0).toISOString();
    const entries: ReminderHistoryEntry[] = [
      {
        id: reminderOccurrenceId("bill-1", dueAt),
        itemId: "bill-1",
        itemTitle: "Electric bill",
        dueAt,
        outcome: "snoozed",
        snoozedTo: new Date(2026, 11, 24, 18, 0, 0).toISOString(),
        occurredAt: new Date(2026, 11, 24, 17, 0, 5).toISOString(),
      },
      {
        id: reminderOccurrenceId("call-1", dueAt),
        itemId: "call-1",
        itemTitle: "Call the dentist",
        dueAt,
        outcome: "missed",
        snoozedTo: null,
        occurredAt: new Date(2026, 11, 24, 18, 30, 0).toISOString(),
      },
    ];
    const markup = renderToStaticMarkup(
      React.createElement(ReminderHistoryList, {
        entries,
        emptyText: "No reminders yet.",
        ariaLabel: "Reminder history",
      }),
    );
    expect(markup).toContain("Electric bill");
    expect(markup).toContain("Dec 24");
    expect(markup).toContain("5:00 PM");
    expect(markup).toContain("Snoozed to 6:00 PM");
    expect(markup).toContain("Call the dentist");
    expect(markup).toContain("Missed");
    expect(markup).toContain("Reminder history");

    const emptyMarkup = renderToStaticMarkup(
      React.createElement(ReminderHistoryList, {
        entries: [],
        emptyText: "No reminders yet.",
        ariaLabel: "Reminder history",
      }),
    );
    expect(emptyMarkup).toContain("No reminders yet.");
  });
});
