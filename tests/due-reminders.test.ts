import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fromDateInputValue, toDateInputValue } from "../lib/dates";
import {
  DUE_REMINDER_ACTION_DONE,
  DUE_REMINDER_ACTION_MESSAGE_TYPE,
  DUE_REMINDER_ACTION_SNOOZE,
  DUE_REMINDER_ACTION_SNOOZE_60,
  DUE_REMINDER_ACTION_SNOOZE_TOMORROW,
  DUE_REMINDER_GRACE_MS,
  DUE_REMINDER_KEY_LIMIT,
  DUE_REMINDER_KEYS_STORAGE_KEY,
  DUE_REMINDER_NOTIFICATION_ACTIONS,
  appendDueReminderKeys,
  buildDueReminder,
  buildDueReminderNotificationOptions,
  collectDueReminders,
  dueReminderActionFromLocation,
  dueReminderActionUrl,
  dueReminderCardIdFromLocation,
  dueReminderNotificationActions,
  dueReminderUrl,
  finishDueReminderItem,
  parseDueReminderAction,
  parseDueReminderKeys,
  serializeDueReminderKeys,
  snoozeDueReminderItem,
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

interface ServiceWorkerClient {
  url: string;
  focused?: boolean;
  focus: () => Promise<void>;
  postMessage: (message: unknown) => void;
}

interface NotificationClickTestEvent {
  action: string;
  notification: { data: Record<string, unknown>; close: () => void };
  waitUntil: (promise: Promise<unknown>) => void;
}

type ServiceWorkerListener = (event: NotificationClickTestEvent) => void;

function fakeClient(url: string, focused = false) {
  const messages: unknown[] = [];
  let focusCount = 0;
  const client: ServiceWorkerClient = {
    url,
    focused,
    focus: async () => {
      focusCount += 1;
    },
    postMessage: (message: unknown) => {
      messages.push(message);
    },
  };
  return { client, messages, focusCount: () => focusCount };
}

async function clickServiceWorkerNotification(
  windows: ServiceWorkerClient[],
  action: string,
  data: Record<string, unknown> = { type: "daystack-due-reminder", itemId: "bill-1", url: "/?card=bill-1" },
) {
  const listeners: Record<string, ServiceWorkerListener> = {};
  const opened: string[] = [];
  const fakeSelf = {
    location: { origin: "https://daystack.test" },
    addEventListener: (type: string, listener: ServiceWorkerListener) => {
      listeners[type] = listener;
    },
    clients: {
      matchAll: async () => windows,
      openWindow: async (url: string | URL) => {
        opened.push(new URL(String(url), "https://daystack.test").href);
        return null;
      },
    },
  };
  const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  new Function("self", source)(fakeSelf);
  const onClick = listeners.notificationclick;
  if (!onClick) throw new Error("Missing notificationclick handler");
  let closed = false;
  let pending: Promise<unknown> | undefined;
  onClick({
    action,
    notification: {
      data,
      close: () => {
        closed = true;
      },
    },
    waitUntil: (promise: Promise<unknown>) => {
      pending = promise;
    },
  });
  await pending;
  return { opened, closed };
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

  it("adds Done and three snooze actions only when the browser can show them", () => {
    expect(DUE_REMINDER_NOTIFICATION_ACTIONS).toEqual([
      { action: "done", title: "Done" },
      { action: "snooze-15", title: "Snooze 15 min" },
      { action: "snooze-60", title: "Snooze 1 hour" },
      { action: "snooze-tomorrow", title: "Tomorrow 8 AM" },
    ]);
    for (const limit of [0, null, undefined, Number.NaN, -1]) {
      expect(dueReminderNotificationActions(limit)).toEqual([]);
    }
    expect(dueReminderNotificationActions(2)).toEqual([
      { action: "done", title: "Done" },
      { action: "snooze-15", title: "Snooze 15 min" },
    ]);
    expect(dueReminderNotificationActions(3)).toEqual([
      { action: "done", title: "Done" },
      { action: "snooze-15", title: "Snooze 15 min" },
      { action: "snooze-60", title: "Snooze 1 hour" },
    ]);
    expect(dueReminderNotificationActions(4)).toHaveLength(4);
    expect(dueReminderNotificationActions(9)).toHaveLength(4);

    const reminder = buildDueReminder(makeItem("bill-1"));
    expect(reminder).not.toBeNull();
    if (!reminder) return;
    const withActions = buildDueReminderNotificationOptions(reminder, 4);
    expect(withActions.actions).toEqual([
      { action: "done", title: "Done" },
      { action: "snooze-15", title: "Snooze 15 min" },
      { action: "snooze-60", title: "Snooze 1 hour" },
      { action: "snooze-tomorrow", title: "Tomorrow 8 AM" },
    ]);
    const trimmed = buildDueReminderNotificationOptions(reminder, 2);
    expect(trimmed.actions?.map((entry) => entry.action)).toEqual(["done", "snooze-15"]);
    expect(withActions.body).toBe(reminder.body);
    expect(withActions.tag).toBe(reminder.tag);
    expect(withActions.data).toEqual({
      type: "daystack-due-reminder",
      itemId: "bill-1",
      url: "/?card=bill-1",
    });

    for (const limit of [0, null, undefined]) {
      const plain = buildDueReminderNotificationOptions(reminder, limit);
      expect("actions" in plain).toBe(false);
      expect(plain.actions).toBeUndefined();
      expect(plain.body).toBe(reminder.body);
      expect(plain.tag).toBe(reminder.tag);
      expect(plain.data.itemId).toBe("bill-1");
    }
  });

  it("marks a card done from the reminder and schedules a repeating next one", () => {
    const bill = makeItem("bill-1");
    const now = new Date(2026, 11, 24, 17, 0, 5);
    const done = finishDueReminderItem(bill, now, "next-bill");
    expect(done).not.toBeNull();
    expect(done?.completed.status).toBe("done");
    expect(done?.completed.completedAt).toBe(now.toISOString());
    expect(done?.completed.snoozedUntil).toBeNull();
    expect(done?.completed.title).toBe("Electric bill");
    expect(done?.completed.dueTime).toBe("17:00");
    expect(done?.next).toBeNull();

    const quietAfterDone = collectDueReminders({
      items: [done!.completed],
      now: new Date(2026, 11, 24, 17, 15, 5),
      sentKeys: [],
      notify: true,
      permission: "granted",
    });
    expect(quietAfterDone).toEqual([]);
    expect(finishDueReminderItem(done!.completed, now, "again")).toBeNull();

    const weekly = makeItem("rent-1", {
      title: "Rent",
      repeatCycle: "weekly",
      dueAt: date("2026-12-24"),
      dueTime: "17:00",
    });
    const repeatDone = finishDueReminderItem(weekly, now, "next-rent");
    expect(repeatDone?.completed.status).toBe("done");
    expect(repeatDone?.next?.id).toBe("next-rent");
    expect(repeatDone?.next?.status).toBe("open");
    expect(repeatDone?.next?.repeatCycle).toBe("weekly");
    expect(repeatDone?.next?.dueTime).toBe("17:00");
    expect(toDateInputValue(new Date(repeatDone?.next?.dueAt ?? ""))).toBe("2026-12-31");
    expect(repeatDone?.next?.completedAt).toBeNull();
  });

  it("snoozes 15 minutes and reminds again once at the new time", () => {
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
    const sent = [first[0].key];

    const snoozed = snoozeDueReminderItem(bill, dueNow);
    expect(snoozed).not.toBeNull();
    expect(snoozed?.status).toBe("open");
    expect(snoozed?.title).toBe("Electric bill");
    expect(toDateInputValue(new Date(snoozed?.dueAt ?? ""))).toBe("2026-12-24");
    expect(snoozed?.dueTime).toBe("17:15");
    expect(buildDueReminder(snoozed!)?.scheduledAt).toBe(new Date(2026, 11, 24, 17, 15, 0).getTime());

    const early = collectDueReminders({
      items: [snoozed!],
      now: new Date(2026, 11, 24, 17, 14, 59),
      sentKeys: sent,
      notify: true,
      permission: "granted",
    });
    expect(early).toEqual([]);

    const again = collectDueReminders({
      items: [snoozed!],
      now: new Date(2026, 11, 24, 17, 15, 5),
      sentKeys: sent,
      notify: true,
      permission: "granted",
    });
    expect(again).toHaveLength(1);
    expect(again[0].itemId).toBe("bill-1");
    expect(again[0].timeLabel).toBe("5:15 PM");
    expect(again[0].title).toBe("5:15 PM · Electric bill");
    expect(again[0].key).not.toBe(first[0].key);

    const sentBoth = appendDueReminderKeys(sent, [again[0].key]);
    const third = collectDueReminders({
      items: [snoozed!],
      now: new Date(2026, 11, 24, 17, 15, 20),
      sentKeys: sentBoth,
      notify: true,
      permission: "granted",
    });
    expect(third).toEqual([]);

    const late = makeItem("late-1", { title: "Late bill", dueAt: date("2026-12-24"), dueTime: "23:50" });
    const midnight = snoozeDueReminderItem(late, new Date(2026, 11, 24, 23, 50, 10));
    expect(midnight?.dueTime).toBe("00:05");
    expect(toDateInputValue(new Date(midnight?.dueAt ?? ""))).toBe("2026-12-25");

    expect(snoozeDueReminderItem(makeItem("closed", { status: "done" }), dueNow)).toBeNull();
    expect(snoozeDueReminderItem(makeItem("snoozed", { status: "snoozed" }), dueNow)).toBeNull();
    expect(snoozeDueReminderItem(makeItem("untimed", { dueTime: null }), dueNow)).toBeNull();
  });

  it("parses reminder actions and builds action links for a closed window", () => {
    expect(DUE_REMINDER_ACTION_MESSAGE_TYPE).toBe("daystack:due-reminder-action");
    expect(parseDueReminderAction(DUE_REMINDER_ACTION_DONE)).toBe("done");
    expect(parseDueReminderAction(DUE_REMINDER_ACTION_SNOOZE)).toBe("snooze-15");
    expect(parseDueReminderAction(DUE_REMINDER_ACTION_SNOOZE_60)).toBe("snooze-60");
    expect(parseDueReminderAction(DUE_REMINDER_ACTION_SNOOZE_TOMORROW)).toBe("snooze-tomorrow");
    expect(parseDueReminderAction("snooze")).toBeNull();
    expect(parseDueReminderAction("open")).toBeNull();
    expect(parseDueReminderAction(null)).toBeNull();

    expect(dueReminderActionUrl("bill-1", "done")).toBe("/?reminderAction=done&reminderItem=bill-1");
    expect(dueReminderActionUrl("bill & 1/2?", "snooze-15")).toBe(
      "/?reminderAction=snooze-15&reminderItem=bill%20%26%201%2F2%3F",
    );
    expect(dueReminderActionUrl("bill-1", "snooze-60")).toBe(
      "/?reminderAction=snooze-60&reminderItem=bill-1",
    );
    expect(dueReminderActionUrl("bill-1", "snooze-tomorrow")).toBe(
      "/?reminderAction=snooze-tomorrow&reminderItem=bill-1",
    );
    expect(dueReminderActionFromLocation(dueReminderActionUrl("bill-1", "snooze-tomorrow"))).toEqual({
      action: "snooze-tomorrow",
      itemId: "bill-1",
    });
    expect(dueReminderActionFromLocation(dueReminderActionUrl("bill-1", "done"))).toEqual({
      action: "done",
      itemId: "bill-1",
    });
    expect(dueReminderActionFromLocation(dueReminderActionUrl("bill & 1/2?", "snooze-15"))).toEqual({
      action: "snooze-15",
      itemId: "bill & 1/2?",
    });
    expect(
      dueReminderActionFromLocation(
        "https://daystack.example/?reminderAction=snooze-15&reminderItem=call-1",
      ),
    ).toEqual({ action: "snooze-15", itemId: "call-1" });
    expect(dueReminderActionFromLocation("/?reminderAction=other&reminderItem=bill-1")).toBeNull();
    expect(dueReminderActionFromLocation("/?reminderAction=done")).toBeNull();
    expect(dueReminderActionFromLocation("/?reminderItem=bill-1")).toBeNull();
    expect(dueReminderActionFromLocation("/?card=bill-1")).toBeNull();
    expect(dueReminderActionFromLocation("")).toBeNull();
  });

  it("routes service worker notification clicks for Done, Snooze, and plain taps", async () => {
    const focused = fakeClient("https://daystack.test/week", true);
    const done = await clickServiceWorkerNotification([focused.client], "done");
    expect(done.closed).toBe(true);
    expect(focused.focusCount()).toBe(1);
    expect(focused.messages).toEqual([
      { type: "daystack:due-reminder-action", action: "done", itemId: "bill-1" },
    ]);
    expect(done.opened).toEqual([]);

    const otherOrigin = fakeClient("https://elsewhere.test/");
    const fallback = fakeClient("https://daystack.test/");
    const snooze = await clickServiceWorkerNotification([otherOrigin.client, fallback.client], "snooze-15");
    expect(fallback.focusCount()).toBe(1);
    expect(fallback.messages).toEqual([
      { type: "daystack:due-reminder-action", action: "snooze-15", itemId: "bill-1" },
    ]);
    expect(otherOrigin.messages).toEqual([]);
    expect(snooze.opened).toEqual([]);

    const plain = await clickServiceWorkerNotification([focused.client], "");
    expect(focused.messages[focused.messages.length - 1]).toEqual({
      type: "daystack:open-card",
      itemId: "bill-1",
    });
    expect(plain.opened).toEqual([]);

    const unknown = await clickServiceWorkerNotification([focused.client], "archive");
    expect(focused.messages[focused.messages.length - 1]).toEqual({
      type: "daystack:open-card",
      itemId: "bill-1",
    });
    expect(unknown.opened).toEqual([]);

    const doneWithoutWindow = await clickServiceWorkerNotification([], "done");
    expect(doneWithoutWindow.opened).toEqual([
      "https://daystack.test/?reminderAction=done&reminderItem=bill-1",
    ]);

    const snoozeWithoutWindow = await clickServiceWorkerNotification([], "snooze-15");
    expect(snoozeWithoutWindow.opened).toEqual([
      "https://daystack.test/?reminderAction=snooze-15&reminderItem=bill-1",
    ]);

    const hour = await clickServiceWorkerNotification([focused.client], "snooze-60");
    expect(focused.messages[focused.messages.length - 1]).toEqual({
      type: "daystack:due-reminder-action",
      action: "snooze-60",
      itemId: "bill-1",
    });
    expect(hour.opened).toEqual([]);

    const tomorrow = await clickServiceWorkerNotification([], "snooze-tomorrow");
    expect(tomorrow.opened).toEqual([
      "https://daystack.test/?reminderAction=snooze-tomorrow&reminderItem=bill-1",
    ]);

    const tapWithoutWindow = await clickServiceWorkerNotification([], "");
    expect(tapWithoutWindow.opened).toEqual(["https://daystack.test/?card=bill-1"]);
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
