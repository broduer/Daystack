import { describe, expect, it } from "vitest";
import { fromDateInputValue } from "../lib/dates";
import {
  DUE_REMINDER_GRACE_MS,
  DUE_REMINDER_KEY_LIMIT,
  DUE_REMINDER_KEYS_STORAGE_KEY,
  appendDueReminderKeys,
  buildDueReminder,
  collectDueReminders,
  dueReminderCardIdFromLocation,
  dueReminderUrl,
  parseDueReminderKeys,
  serializeDueReminderKeys,
} from "../lib/due-reminders";
import type { FocusNotificationPermission } from "../lib/focus";
import type { Item } from "../lib/types";

// Thursday, December 24, 2026 at 4:55 PM local time.
const NOW = new Date(2026, 11, 24, 16, 55, 0);

function date(key: string): string {
  const parsed = fromDateInputValue(key);
  if (!parsed) throw new Error(`Bad test date: ${key}`);
  return parsed.toISOString();
}

function makeItem(id: string, overrides: Partial<Item> = {}): Item {
  return {
    id,
    title: id === "bill-1" ? "Electric bill" : "Call the dentist",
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

describe("due-time reminders", () => {
  it("builds the local due time, card title, tag, and deep link", () => {
    const bill = makeItem("bill-1");
    const reminder = buildDueReminder(bill);
    expect(reminder).not.toBeNull();
    expect(reminder?.scheduledAt).toBe(new Date(2026, 11, 24, 17, 0, 0).getTime());
    expect(reminder?.timeLabel).toBe("5:00 PM");
    expect(reminder?.title).toBe("5:00 PM · Electric bill");
    expect(reminder?.body).toContain("open this card");
    expect(reminder?.itemTitle).toBe("Electric bill");
    expect(reminder?.tag).toBe(`daystack-due-bill-1-${reminder?.scheduledAt}`);
    expect(reminder?.url).toBe("/?card=bill-1");
    expect(reminder?.key).toBe(`bill-1:${reminder?.scheduledAt}`);

    expect(buildDueReminder(makeItem("no-time", { dueTime: null }))).toBeNull();
    expect(buildDueReminder(makeItem("done", { status: "done" }))).toBeNull();
    expect(buildDueReminder(makeItem("snoozed", { status: "snoozed" }))).toBeNull();
    expect(buildDueReminder(makeItem("bad-time", { dueTime: "25:00" }))).toBeNull();
    expect(buildDueReminder(makeItem("bad-date", { dueAt: "not-a-date" }))).toBeNull();
  });

  it("shows one reminder per card and time, then stays quiet for that time", () => {
    const bill = makeItem("bill-1");
    const scheduledAt = new Date(2026, 11, 24, 17, 0, 0).getTime();
    const dueNow = new Date(scheduledAt + 5_000);
    const first = collectDueReminders({
      items: [bill],
      now: dueNow,
      sentKeys: [],
      notify: true,
      permission: "granted",
    });
    expect(first).toHaveLength(1);
    expect(first[0].itemId).toBe("bill-1");
    expect(first[0].title).toBe("5:00 PM · Electric bill");

    const duplicatePass = collectDueReminders({
      items: [bill, { ...bill }],
      now: new Date(scheduledAt + 15_000),
      sentKeys: [],
      notify: true,
      permission: "granted",
    });
    expect(duplicatePass).toHaveLength(1);

    const secondPass = collectDueReminders({
      items: [bill],
      now: new Date(scheduledAt + 25_000),
      sentKeys: [first[0].key],
      notify: true,
      permission: "granted",
    });
    expect(secondPass).toEqual([]);

    const movedTime = makeItem("bill-1", { dueTime: "17:30" });
    const nextTime = collectDueReminders({
      items: [movedTime],
      now: new Date(2026, 11, 24, 17, 30, 5),
      sentKeys: [first[0].key],
      notify: true,
      permission: "granted",
    });
    expect(nextTime).toHaveLength(1);
    expect(nextTime[0].key).not.toBe(first[0].key);
    expect(nextTime[0].timeLabel).toBe("5:30 PM");

    const tomorrow = makeItem("bill-1", { dueAt: date("2026-12-25") });
    const nextDay = collectDueReminders({
      items: [tomorrow],
      now: new Date(2026, 11, 25, 17, 0, 5),
      sentKeys: [first[0].key],
      notify: true,
      permission: "granted",
    });
    expect(nextDay).toHaveLength(1);
    expect(nextDay[0].key).not.toBe(first[0].key);
  });

  it("finds each timed card once and waits for its own due time", () => {
    const bill = makeItem("bill-1");
    const call = makeItem("call-1", { dueTime: "17:10" });
    const early = collectDueReminders({
      items: [bill, call],
      now: new Date(2026, 11, 24, 16, 59, 59),
      sentKeys: [],
      notify: true,
      permission: "granted",
    });
    expect(early).toEqual([]);

    const billDue = collectDueReminders({
      items: [bill, call],
      now: new Date(2026, 11, 24, 17, 0, 5),
      sentKeys: [],
      notify: true,
      permission: "granted",
    });
    expect(billDue.map((reminder) => reminder.itemId)).toEqual(["bill-1"]);

    const bothDue = collectDueReminders({
      items: [bill, call],
      now: new Date(2026, 11, 24, 17, 10, 5),
      sentKeys: [billDue[0].key],
      notify: true,
      permission: "granted",
    });
    expect(bothDue.map((reminder) => reminder.itemId)).toEqual(["call-1"]);

    const stale = collectDueReminders({
      items: [bill],
      now: new Date(new Date(2026, 11, 24, 17, 0, 0).getTime() + DUE_REMINDER_GRACE_MS + 1_000),
      sentKeys: [],
      notify: true,
      permission: "granted",
    });
    expect(stale).toEqual([]);
  });

  it("shows no reminder when the toggle is off or permission is missing", () => {
    const items = [makeItem("bill-1")];
    const now = new Date(2026, 11, 24, 17, 0, 5);
    expect(
      collectDueReminders({ items, now, sentKeys: [], notify: false, permission: "granted" }),
    ).toEqual([]);
    for (const permission of ["default", "denied", "unsupported"] as FocusNotificationPermission[]) {
      expect(
        collectDueReminders({ items, now, sentKeys: [], notify: true, permission }),
      ).toEqual([]);
    }
  });

  it("opens the right card from a reminder tap and ignores other links", () => {
    const bill = makeItem("bill-1");
    const call = makeItem("call-1", { title: "Call the dentist" });
    const items = [bill, call];
    const reminder = buildDueReminder(bill);
    expect(reminder).not.toBeNull();
    if (!reminder) return;

    const findCard = (url: string) => {
      const id = dueReminderCardIdFromLocation(url);
      return id ? (items.find((item) => item.id === id) ?? null) : null;
    };
    expect(dueReminderUrl("bill-1")).toBe("/?card=bill-1");
    expect(dueReminderCardIdFromLocation(reminder.url)).toBe("bill-1");
    expect(findCard(reminder.url)?.id).toBe("bill-1");
    expect(findCard(reminder.url)?.title).toBe("Electric bill");
    expect(findCard("/?card=call-1")?.title).toBe("Call the dentist");
    expect(findCard("/?card=missing")).toBeNull();
    expect(findCard("/")).toBeNull();
    expect(findCard("/?card=")).toBeNull();

    const oddId = "bill & 1/2?";
    const oddTarget = makeItem(oddId, { title: "Odd bill" });
    const oddUrl = dueReminderUrl(oddId);
    expect(dueReminderCardIdFromLocation(oddUrl)).toBe(oddId);
    const oddIdFromLink = dueReminderCardIdFromLocation(oddUrl);
    expect([oddTarget, bill].find((item) => item.id === oddIdFromLink)?.id).toBe(oddId);
    expect(dueReminderCardIdFromLocation("https://daystack.example/?card=bill-1") ).toBe("bill-1");
  });

  it("remembers sent reminder keys across reloads, dedupes, and caps the list", () => {
    expect(DUE_REMINDER_KEYS_STORAGE_KEY).toBe("daystack:due-reminders:v1");
    expect(DUE_REMINDER_KEY_LIMIT).toBe(200);
    const raw = serializeDueReminderKeys(["bill-1:1000", "call-1:2000", "bill-1:1000"]);
    expect(parseDueReminderKeys(raw)).toEqual(["bill-1:1000", "call-1:2000"]);
    expect(parseDueReminderKeys(null)).toEqual([]);
    expect(parseDueReminderKeys("not-json")).toEqual([]);
    expect(parseDueReminderKeys(JSON.stringify({ version: 2, keys: ["a"] }))).toEqual([]);
    expect(parseDueReminderKeys(JSON.stringify({ version: 1, keys: ["a", 3, "", "b"] }))).toEqual([
      "a",
      "b",
    ]);

    const first = ["bill-1:1000"];
    const same = appendDueReminderKeys(first, []);
    expect(same).toBe(first);
    expect(appendDueReminderKeys(first, ["bill-1:1000", "call-1:2000"])).toEqual([
      "bill-1:1000",
      "call-1:2000",
    ]);
    let keys: string[] = [];
    for (let index = 1; index <= 205; index += 1) {
      keys = appendDueReminderKeys(keys, [`card:${index}`]);
    }
    expect(keys).toHaveLength(200);
    expect(keys[0]).toBe("card:6");
    expect(keys[keys.length - 1]).toBe("card:205");
    expect(parseDueReminderKeys(serializeDueReminderKeys(keys))).toEqual(keys);
  });
});
