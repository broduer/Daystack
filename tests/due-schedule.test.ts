import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ActionType,
  LocalNotificationSchema,
  PendingLocalNotificationSchema,
} from "@capacitor/local-notifications";
import { fromDateInputValue, toDateInputValue } from "../lib/dates";
import {
  DUE_REMINDER_ACTION_DONE,
  DUE_REMINDER_ACTION_SNOOZE,
  DUE_REMINDER_ACTION_SNOOZE_60,
  DUE_REMINDER_ACTION_SNOOZE_TOMORROW,
  DUE_REMINDER_NOTIFICATION_TYPE,
  DUE_REMINDER_SNOOZE_OPTIONS,
  buildDueReminder,
  snoozeDueReminderItem,
  dueReminderTime,
} from "../lib/due-reminders";
import {
  DUE_SCHEDULE_ACTION_TYPE_ID,
  DUE_SCHEDULE_LIMIT,
  DUE_SCHEDULE_MAX_NOTIFICATION_ID,
  DUE_SCHEDULE_STORAGE_KEY,
  buildDueScheduleEntry,
  buildNativeReminderActionType,
  buildNativeReminderNotification,
  collectFiredDueScheduleEntries,
  dueScheduleId,
  firedDueScheduleEvents,
  parseDueScheduleState,
  parseNativeReminderActionEvent,
  planDueNowSchedule,
  planDueSchedule,
  planNativeScheduleSync,
  serializeDueScheduleState,
  type DueScheduleEntry,
} from "../lib/due-schedule";
import {
  getNativeReminderPermission,
  getNativeReminderPlatform,
  nativePermissionToFocusPermission,
  requestNativeReminderPermission,
  syncNativeDueReminders,
  type NativeLocalNotificationsAdapter,
} from "../lib/native-reminders";
import {
  reminderOccurrenceId,
  recordReminderEvent,
  type ReminderHistoryEntry,
} from "../lib/reminder-history";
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

function billEntry(): DueScheduleEntry {
  const reminder = buildDueReminder(makeItem("bill-1"));
  if (!reminder) throw new Error("Missing bill reminder");
  return buildDueScheduleEntry(reminder);
}

describe("closed-app reminder schedule plan", () => {
  it("schedules only future timed open cards, soonest first", () => {
    const call = makeItem("call-1", { title: "Call the dentist", dueTime: "18:00" });
    const earlier = makeItem("gym-1", { title: "Gym class", category: "People", dueTime: "17:30" });
    const items: Item[] = [
      call,
      makeItem("done-1", { status: "done" }),
      makeItem("snoozed-1", { status: "snoozed" }),
      makeItem("no-time", { dueTime: null }),
      makeItem("no-date", { dueAt: null }),
      makeItem("past", { dueTime: "16:00" }),
      makeItem("exact-now", { dueTime: "16:55" }),
      makeItem("bill-1"),
      earlier,
    ];
    const plan = planDueSchedule(items, NOW, { notify: true });
    expect(plan.map((entry) => entry.itemId)).toEqual(["bill-1", "gym-1", "call-1"]);
    expect(plan.map((entry) => entry.scheduledAt)).toEqual([
      new Date(2026, 11, 24, 17, 0, 0).getTime(),
      new Date(2026, 11, 24, 17, 30, 0).getTime(),
      new Date(2026, 11, 24, 18, 0, 0).getTime(),
    ]);
    expect(plan[0]).toMatchObject({
      itemId: "bill-1",
      itemTitle: "Electric bill",
      title: "5:00 PM · Electric bill",
      body: "Due now. Tap to open this card.",
      url: "/?card=bill-1",
    });
    expect(plan[0].id).toBe(dueScheduleId(plan[0].key));

    expect(planDueSchedule(items, NOW, { notify: false })).toEqual([]);
    expect(planDueSchedule(items, NOW, { notify: true, limit: 2 }).map((entry) => entry.itemId)).toEqual([
      "bill-1",
      "gym-1",
    ]);
    expect(planDueSchedule(items, NOW, { notify: true, limit: 0 })).toEqual([]);
    expect(
      planDueSchedule(items, NOW, {
        notify: true,
        sentKeys: [plan[0].key],
      }).map((entry) => entry.itemId),
    ).toEqual(["gym-1", "call-1"]);
  });

  it("plans immediate phone alerts only for unscheduled dues inside the grace window", () => {
    expect(planDueNowSchedule([makeItem("bill-1")], NOW)).toEqual([]);
    const dueSoon = new Date(2026, 11, 24, 17, 5, 0);
    const graceEdge = new Date(2026, 11, 24, 18, 0, 0);
    const late = new Date(2026, 11, 24, 18, 0, 1);
    expect(planDueNowSchedule([makeItem("bill-1")], dueSoon).map((entry) => entry.itemId)).toEqual([
      "bill-1",
    ]);
    expect(planDueNowSchedule([makeItem("bill-1")], graceEdge)).toHaveLength(1);
    expect(planDueNowSchedule([makeItem("bill-1")], late)).toEqual([]);
    expect(
      planDueNowSchedule(
        [
          makeItem("bill-1"),
          makeItem("call-1", { dueTime: "16:30" }),
          makeItem("done-1", { status: "done" }),
          makeItem("future", { dueTime: "17:30" }),
        ],
        dueSoon,
        { limit: 2 },
      ).map((entry) => entry.itemId),
    ).toEqual(["call-1", "bill-1"]);
    const bill = makeItem("bill-1");
    const billKey = buildDueReminder(bill)?.key ?? "";
    expect(
      planDueNowSchedule([bill], dueSoon, { sentKeys: [billKey], limit: 0 }),
    ).toEqual([]);
    expect(planDueNowSchedule([bill], dueSoon, { limit: 0 })).toEqual([]);
  });

  it("handles duplicate cards and keeps at most sixty upcoming timers", () => {
    const items: Item[] = [];
    for (let index = 0; index < 65; index += 1) {
      const minutes = index;
      const hours = 17 + Math.floor(minutes / 60);
      const dueTime = `${String(hours).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
      items.push(makeItem(`card-${index}`, { title: `Card ${index}`, dueTime }));
    }
    expect(DUE_SCHEDULE_LIMIT).toBe(60);
    const plan = planDueSchedule(items, NOW, { notify: true });
    expect(plan).toHaveLength(60);
    expect(plan[0].itemId).toBe("card-0");
    expect(plan[59].itemId).toBe("card-59");
    const duplicate = planDueSchedule([items[0], { ...items[0] }], NOW, { notify: true });
    expect(duplicate).toHaveLength(1);
    expect(duplicate[0].id).toBe(dueScheduleId(duplicate[0].key));
  });

  it("derives stable 32-bit notification ids per card and due time", () => {
    expect(dueScheduleId("bill-1:1000")).toBe(dueScheduleId("bill-1:1000"));
    expect(dueScheduleId("bill-1:1000")).not.toBe(dueScheduleId("bill-1:2000"));
    for (const key of ["a", "bill-1:1766600000000", "call-1:999", "x".repeat(300)]) {
      const id = dueScheduleId(key);
      expect(Number.isInteger(id)).toBe(true);
      expect(id).toBeGreaterThanOrEqual(1);
      expect(id).toBeLessThanOrEqual(DUE_SCHEDULE_MAX_NOTIFICATION_ID);
    }
    const id = dueScheduleId("bill-1:1766600000000");
    expect(id).toBeLessThanOrEqual(2147483647);
  });

  it("replans a snoozed card at its new due time and stops the old schedule", () => {
    const bill = makeItem("bill-1");
    const snoozed = snoozeDueReminderItem(bill, NOW, DUE_REMINDER_ACTION_SNOOZE);
    expect(snoozed).not.toBeNull();
    if (!snoozed) return;
    expect(toDateInputValue(new Date(snoozed.dueAt ?? ""))).toBe("2026-12-24");
    expect(snoozed.dueTime).toBe("17:10");
    expect(dueReminderTime(snoozed)).toBe(new Date(2026, 11, 24, 17, 10, 0).getTime());

    const before = planDueSchedule([bill], NOW, { notify: true, sentKeys: [] });
    const after = planDueSchedule([snoozed], NOW, { notify: true, sentKeys: [] });
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    expect(after[0].scheduledAt).toBe(new Date(2026, 11, 24, 17, 10, 0).getTime());
    expect(after[0].title).toBe("5:10 PM · Electric bill");
    expect(after[0].key).not.toBe(before[0].key);
    expect(after[0].id).not.toBe(before[0].id);

    const later = snoozeDueReminderItem(bill, NOW, DUE_REMINDER_ACTION_SNOOZE_60);
    const tomorrow = snoozeDueReminderItem(bill, NOW, DUE_REMINDER_ACTION_SNOOZE_TOMORROW);
    expect(planDueSchedule(later ? [later] : [], NOW, { notify: true })[0].title).toBe(
      "5:55 PM · Electric bill",
    );
    expect(planDueSchedule(tomorrow ? [tomorrow] : [], NOW, { notify: true })[0].title).toBe(
      "8:00 AM · Electric bill",
    );
    expect(DUE_REMINDER_SNOOZE_OPTIONS.map((option) => option.action)).toEqual([
      "snooze-15",
      "snooze-60",
      "snooze-tomorrow",
    ]);
  });
});

describe("native due reminder payloads and actions", () => {
  it("builds OS notifications with the same time, title, body, and deep link", () => {
    const entry = billEntry();
    const notification = buildNativeReminderNotification(entry);
    expect(notification).toEqual({
      id: entry.id,
      title: "5:00 PM · Electric bill",
      body: "Due now. Tap to open this card.",
      sound: "default",
      schedule: { at: new Date(2026, 11, 24, 17, 0, 0), allowWhileIdle: true },
      actionTypeId: DUE_SCHEDULE_ACTION_TYPE_ID,
      foreground: true,
      extra: {
        type: DUE_REMINDER_NOTIFICATION_TYPE,
        itemId: "bill-1",
        itemTitle: "Electric bill",
        url: "/?card=bill-1",
        reminderKey: entry.key,
        dueAt: new Date(2026, 11, 24, 17, 0, 0).toISOString(),
      },
    });
    expect(notification.schedule.at.getTime()).toBe(entry.scheduledAt);
  });

  it("registers Done and all three snooze actions for OS notifications", () => {
    const actionType = buildNativeReminderActionType();
    expect(actionType).toEqual({
      id: DUE_SCHEDULE_ACTION_TYPE_ID,
      actions: [
        { id: DUE_REMINDER_ACTION_DONE, title: "Done", foreground: true },
        { id: DUE_REMINDER_ACTION_SNOOZE, title: "Snooze 15 min", foreground: true },
        { id: DUE_REMINDER_ACTION_SNOOZE_60, title: "Snooze 1 hour", foreground: true },
        { id: DUE_REMINDER_ACTION_SNOOZE_TOMORROW, title: "Tomorrow 8 AM", foreground: true },
      ],
    });
  });

  it("reads native Done, snooze, tap, and dismiss events", () => {
    const entry = billEntry();
    const extra = buildNativeReminderNotification(entry).extra;
    const done = parseNativeReminderActionEvent("done", extra);
    expect(done).toEqual({
      action: "done",
      itemId: "bill-1",
      itemTitle: "Electric bill",
      url: "/?card=bill-1",
      reminderKey: entry.key,
      dueAt: new Date(2026, 11, 24, 17, 0, 0).toISOString(),
    });
    expect(parseNativeReminderActionEvent("snooze-15", extra)?.action).toBe("snooze-15");
    expect(parseNativeReminderActionEvent("snooze-60", extra)?.action).toBe("snooze-60");
    expect(parseNativeReminderActionEvent("snooze-tomorrow", extra)?.action).toBe(
      "snooze-tomorrow",
    );
    expect(parseNativeReminderActionEvent("tap", extra)?.action).toBeNull();
    expect(parseNativeReminderActionEvent("archive", extra)?.action).toBeNull();
    expect(parseNativeReminderActionEvent("dismiss", extra)).toBeNull();
    expect(parseNativeReminderActionEvent("done", { ...extra, type: "other" })).toBeNull();
    expect(parseNativeReminderActionEvent("done", null)).toBeNull();
    expect(parseNativeReminderActionEvent("done", { ...extra, itemId: "" })).toBeNull();
    expect(
      parseNativeReminderActionEvent("tap", {
        ...extra,
        url: "https://elsewhere.test/",
        dueAt: "not-a-date",
        reminderKey: null,
      }),
    ).toMatchObject({ action: null, url: null, dueAt: null, reminderKey: null });
  });
});

describe("native schedule reconciliation", () => {
  it("keeps matching pending notifications and cancels changed or stale ones", () => {
    const bill = billEntry();
    const call = buildDueScheduleEntry(buildDueReminder(makeItem("call-1", { dueTime: "18:00" }))!);
    const pending = [
      { id: bill.id, title: bill.title, body: bill.body, key: bill.key },
      { id: call.id, title: "Old title", body: call.body, key: call.key },
      { id: 999, title: "Removed card", body: "Due now.", key: "gone:1" },
    ];
    const plan = planNativeScheduleSync([bill, call], pending);
    expect(plan.toCancelIds).toEqual([call.id, 999]);
    expect(plan.toSchedule).toEqual([call]);

    const allPending = [
      { id: bill.id, title: bill.title, body: bill.body, key: bill.key },
      { id: call.id, title: call.title, body: call.body, key: call.key },
    ];
    expect(planNativeScheduleSync([bill, call], allPending)).toEqual({
      toCancelIds: [],
      toSchedule: [],
    });

    const emptyDesired = planNativeScheduleSync([], allPending);
    expect(emptyDesired.toCancelIds).toEqual([bill.id, call.id]);
    expect(emptyDesired.toSchedule).toEqual([]);

    const keyCollision = planNativeScheduleSync([bill], [
      { id: bill.id, title: bill.title, body: bill.body, key: "other:1" },
    ]);
    expect(keyCollision.toCancelIds).toEqual([bill.id]);
    expect(keyCollision.toSchedule).toEqual([bill]);
  });

  it("finds reminders that fired while closed and skips recorded ones", () => {
    const bill = billEntry();
    const call = buildDueScheduleEntry(buildDueReminder(makeItem("call-1", { dueTime: "18:00" }))!);
    const evening = buildDueScheduleEntry(
      buildDueReminder(makeItem("late-1", { dueTime: "19:00" }))!,
    );
    const now = new Date(2026, 11, 24, 18, 5, 0);
    const shownHistory: ReminderHistoryEntry[] = [
      {
        id: reminderOccurrenceId(call.itemId, call.scheduledAt),
        itemId: call.itemId,
        itemTitle: call.itemTitle,
        dueAt: new Date(call.scheduledAt).toISOString(),
        outcome: "shown",
        snoozedTo: null,
        occurredAt: new Date(call.scheduledAt).toISOString(),
      },
    ];
    expect(collectFiredDueScheduleEntries([bill, call, evening], now, shownHistory, [])).toEqual([
      bill,
    ]);
    expect(
      collectFiredDueScheduleEntries([bill, call, evening], now, shownHistory, [bill.key]),
    ).toEqual([]);
    expect(
      collectFiredDueScheduleEntries([bill, call, evening], new Date(2026, 11, 24, 18, 0, 0), [], []),
    ).toEqual([bill, call]);
  });

  it("records shown history for fired reminders, then lets Done update the same row", () => {
    const bill = billEntry();
    const now = new Date(2026, 11, 24, 17, 20, 0);
    const fired = collectFiredDueScheduleEntries([bill], now, [], []);
    expect(fired).toEqual([bill]);
    const events = firedDueScheduleEvents(fired);
    expect(events).toEqual([
      {
        itemId: "bill-1",
        itemTitle: "Electric bill",
        dueAt: new Date(2026, 11, 24, 17, 0, 0).toISOString(),
        outcome: "shown",
        occurredAt: new Date(2026, 11, 24, 17, 0, 0).toISOString(),
      },
    ]);
    let history = events.reduce((current, event) => recordReminderEvent(current, event), [] as ReminderHistoryEntry[]);
    expect(history).toHaveLength(1);
    expect(history[0].outcome).toBe("shown");
    expect(history[0].occurredAt).toBe(new Date(2026, 11, 24, 17, 0, 0).toISOString());

    // Once shown, a second sync or open-app pass does not record it again.
    expect(collectFiredDueScheduleEntries([bill], now, history, [])).toEqual([]);

    history = recordReminderEvent(history, {
      itemId: "bill-1",
      itemTitle: "Electric bill",
      dueAt: new Date(2026, 11, 24, 17, 0, 0).toISOString(),
      outcome: "done",
      occurredAt: new Date(2026, 11, 24, 17, 20, 0).toISOString(),
    });
    expect(history).toHaveLength(1);
    expect(history[0].outcome).toBe("done");
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function installMemoryStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => store.clear(),
    },
  });
  return store;
}

interface FakeNativeState {
  display: "granted" | "denied" | "prompt";
  pending: PendingLocalNotificationSchema[];
  scheduled: LocalNotificationSchema[];
  canceledIds: number[];
  actionTypes: ActionType[];
  registrations: number;
}

function makeFakeNativePlugin(
  display: FakeNativeState["display"] = "granted",
): { plugin: NativeLocalNotificationsAdapter; state: FakeNativeState } {
  const state: FakeNativeState = {
    display,
    pending: [],
    scheduled: [],
    canceledIds: [],
    actionTypes: [],
    registrations: 0,
  };
  const plugin: NativeLocalNotificationsAdapter = {
    checkPermissions: async () => ({ display: state.display }),
    requestPermissions: async () => {
      state.display = "granted";
      return { display: state.display };
    },
    registerActionTypes: async ({ types }) => {
      state.registrations += 1;
      state.actionTypes.push(...types);
    },
    getPending: async () => ({ notifications: state.pending.map((entry) => ({ ...entry })) }),
    cancel: async ({ notifications }) => {
      const ids = notifications.map((entry) => entry.id);
      state.canceledIds.push(...ids);
      state.pending = state.pending.filter((entry) => !ids.includes(entry.id));
    },
    schedule: async ({ notifications }) => {
      state.scheduled.push(...notifications);
      for (const notification of notifications) {
        state.pending = state.pending.filter((entry) => entry.id !== notification.id);
        state.pending.push({
          id: notification.id,
          title: notification.title,
          body: notification.body,
          extra: notification.extra,
        });
      }
      return { notifications: notifications.map((entry) => ({ id: entry.id })) };
    },
    addListener: async () => ({ remove: async () => undefined }),
  };
  return { plugin, state };
}

describe("native schedule sync", () => {
  it("schedules future cards once, registers actions, and keeps matching pending ones", async () => {
    installMemoryStorage();
    const { plugin, state } = makeFakeNativePlugin();
    const call = makeItem("call-1", { title: "Call the dentist", dueTime: "18:00" });
    const first = await syncNativeDueReminders({
      items: [makeItem("bill-1"), call],
      now: NOW,
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(first).toMatchObject({ platform: "ios", ready: true, permission: "granted", fired: [] });
    expect(state.registrations).toBe(1);
    expect(state.actionTypes[0].id).toBe(DUE_SCHEDULE_ACTION_TYPE_ID);
    expect(state.actionTypes[0].actions?.map((action) => action.id)).toEqual([
      "done",
      "snooze-15",
      "snooze-60",
      "snooze-tomorrow",
    ]);
    expect(state.scheduled.map((entry) => entry.id)).toEqual([
      dueScheduleId(billEntry().key),
      dueScheduleId(`${call.id}:${new Date(2026, 11, 24, 18, 0, 0).getTime()}`),
    ]);
    expect(state.scheduled[0].schedule?.at?.getTime()).toBe(
      new Date(2026, 11, 24, 17, 0, 0).getTime(),
    );
    expect(state.scheduled[0].extra).toMatchObject({
      type: DUE_REMINDER_NOTIFICATION_TYPE,
      itemId: "bill-1",
      url: "/?card=bill-1",
    });

    const second = await syncNativeDueReminders({
      items: [makeItem("bill-1"), call],
      now: new Date(2026, 11, 24, 16, 56, 0),
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(second.ready).toBe(true);
    expect(state.registrations).toBe(1);
    expect(state.scheduled).toHaveLength(2);
    expect(state.canceledIds).toEqual([]);
  });

  it("reschedules a snoozed card, reports reminders that fired, and clears on off", async () => {
    installMemoryStorage();
    const { plugin, state } = makeFakeNativePlugin();
    const bill = makeItem("bill-1");
    const call = makeItem("call-1", { title: "Call the dentist", dueTime: "18:00" });
    await syncNativeDueReminders({ items: [bill, call], now: NOW, notify: true, platform: "ios", plugin });
    const oldBillId = dueScheduleId(billEntry().key);

    const snoozed = snoozeDueReminderItem(bill, NOW, DUE_REMINDER_ACTION_SNOOZE);
    expect(snoozed).not.toBeNull();
    const afterSnooze = await syncNativeDueReminders({
      items: snoozed ? [snoozed, call] : [call],
      now: new Date(2026, 11, 24, 16, 56, 0),
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(afterSnooze.ready).toBe(true);
    expect(state.canceledIds).toContain(oldBillId);
    expect(state.scheduled).toHaveLength(3);
    expect(state.scheduled[2].title).toBe("5:10 PM · Electric bill");
    expect(state.scheduled[2].schedule?.at?.getTime()).toBe(
      new Date(2026, 11, 24, 17, 10, 0).getTime(),
    );

    // The OS delivers the snoozed bill reminder while the app is closed.
    const snoozedEntry = buildDueScheduleEntry(buildDueReminder(snoozed!)!);
    state.pending = state.pending.filter((entry) => entry.id !== snoozedEntry.id);
    const afterFire = await syncNativeDueReminders({
      items: [snoozed!, call],
      now: new Date(2026, 11, 24, 17, 10, 30),
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(afterFire.ready).toBe(true);
    expect(afterFire.fired.map((entry) => entry.key)).toEqual([snoozedEntry.key]);
    expect(state.pending.map((entry) => entry.id)).toEqual([
      dueScheduleId(`${call.id}:${new Date(2026, 11, 24, 18, 0, 0).getTime()}`),
    ]);

    const off = await syncNativeDueReminders({
      items: [snoozed!, call],
      now: new Date(2026, 11, 24, 17, 11, 0),
      notify: false,
      platform: "ios",
      plugin,
    });
    expect(off.ready).toBe(false);
    expect(state.pending).toEqual([]);
    expect(parseDueScheduleState(localStorageValue()).entries).toEqual([]);
  });

  it("keeps a due notification that is still pending and waits for the OS to deliver it", async () => {
    installMemoryStorage();
    const { plugin, state } = makeFakeNativePlugin();
    const bill = makeItem("bill-1");
    const call = makeItem("call-1", { title: "Call the dentist", dueTime: "18:00" });
    await syncNativeDueReminders({ items: [bill, call], now: NOW, notify: true, platform: "ios", plugin });
    const billEntryValue = billEntry();

    // The app opens right at the due time while the OS still holds the timer.
    const atOpen = await syncNativeDueReminders({
      items: [bill, call],
      now: new Date(2026, 11, 24, 17, 0, 0),
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(atOpen.ready).toBe(true);
    expect(atOpen.fired).toEqual([]);
    expect(state.canceledIds).toEqual([]);
    expect(state.scheduled).toHaveLength(2);
    expect(state.pending.map((entry) => entry.id)).toContain(billEntryValue.id);
    expect(parseDueScheduleState(localStorageValue()).entries.map((entry) => entry.key)).toContain(
      billEntryValue.key,
    );

    // Once the OS removes the pending timer, the next sync reports it as fired.
    state.pending = state.pending.filter((entry) => entry.id !== billEntryValue.id);
    const afterDelivery = await syncNativeDueReminders({
      items: [bill, call],
      now: new Date(2026, 11, 24, 17, 0, 5),
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(afterDelivery.ready).toBe(true);
    expect(afterDelivery.fired.map((entry) => entry.key)).toEqual([billEntryValue.key]);
    expect(state.scheduled).toHaveLength(2);
    expect(state.pending.map((entry) => entry.id)).toEqual([
      dueScheduleId(`${call.id}:${new Date(2026, 11, 24, 18, 0, 0).getTime()}`),
    ]);
  });

  it("schedules an immediate alert for a card due inside the grace window that was never scheduled", async () => {
    installMemoryStorage();
    const { plugin, state } = makeFakeNativePlugin();
    const bill = makeItem("bill-1");
    const call = makeItem("call-1", { title: "Call the dentist", dueTime: "18:00" });
    const lateOpen = new Date(2026, 11, 24, 17, 5, 0);

    const result = await syncNativeDueReminders({
      items: [bill, call],
      now: lateOpen,
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(result.ready).toBe(true);
    expect(result.fired).toEqual([]);
    expect(state.scheduled.map((entry) => entry.id)).toEqual([
      billEntry().id,
      dueScheduleId(`${call.id}:${new Date(2026, 11, 24, 18, 0, 0).getTime()}`),
    ]);
    expect(state.scheduled[0].schedule?.at?.getTime()).toBe(
      new Date(2026, 11, 24, 17, 0, 0).getTime(),
    );
    expect(state.pending).toHaveLength(2);

    // If the open-app runner already recorded this occurrence, it is not shown twice.
    const stored = parseDueScheduleState(localStorageValue());
    expect(stored.entries.map((entry) => entry.key)).toContain(billEntry().key);
    state.pending = state.pending.filter((entry) => entry.id !== billEntry().id);
    const runnerHandled = await syncNativeDueReminders({
      items: [bill, call],
      now: new Date(2026, 11, 24, 17, 5, 10),
      notify: true,
      platform: "ios",
      plugin,
      sentKeys: [billEntry().key],
    });
    expect(runnerHandled.ready).toBe(true);
    expect(
      collectFiredDueScheduleEntries(
        runnerHandled.fired,
        new Date(2026, 11, 24, 17, 5, 10),
        [],
        [billEntry().key],
      ),
    ).toEqual([]);
  });

  it("does not report old cards as shown when notification permission is denied", async () => {
    const storage = installMemoryStorage();
    const { plugin, state } = makeFakeNativePlugin();
    const bill = makeItem("bill-1");
    const call = makeItem("call-1", { title: "Call the dentist", dueTime: "18:00" });
    await syncNativeDueReminders({ items: [bill, call], now: NOW, notify: true, platform: "ios", plugin });
    expect(state.pending).toHaveLength(2);

    state.display = "denied";
    const denied = await syncNativeDueReminders({
      items: [bill, call],
      now: new Date(2026, 11, 24, 16, 56, 0),
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(denied).toMatchObject({ ready: false, permission: "denied", fired: [] });
    expect(state.pending).toEqual([]);
    expect(storage.get(DUE_SCHEDULE_STORAGE_KEY)).toContain('"entries":[]');

    // Permission comes back after the old due times passed: those cards were
    // never delivered, so they are not reported as fired.
    state.display = "granted";
    const restored = await syncNativeDueReminders({
      items: [bill, call],
      now: new Date(2026, 11, 24, 19, 30, 0),
      notify: true,
      platform: "ios",
      plugin,
    });
    expect(restored.ready).toBe(true);
    expect(restored.fired).toEqual([]);
    expect(state.pending).toEqual([]);

    const unsupported = await syncNativeDueReminders({
      items: [bill],
      now: NOW,
      notify: true,
      plugin,
    });
    expect(unsupported).toEqual({ platform: null, ready: false, permission: "unsupported", fired: [] });
  });
});

function localStorageValue(): string | null {
  try {
    return window.localStorage.getItem(DUE_SCHEDULE_STORAGE_KEY);
  } catch {
    return null;
  }
}

describe("due schedule storage and platform mapping", () => {
  it("round-trips schedule state, sorts by time, and rejects bad data", () => {
    expect(DUE_SCHEDULE_STORAGE_KEY).toBe("daystack:due-schedules:v1");
    const bill = billEntry();
    const call = buildDueScheduleEntry(buildDueReminder(makeItem("call-1", { dueTime: "18:00" }))!);
    const raw = serializeDueScheduleState({ version: 1, entries: [call, bill] });
    const parsed = parseDueScheduleState(raw);
    expect(parsed.entries.map((entry) => entry.key)).toEqual([bill.key, call.key]);
    expect(parseDueScheduleState(null)).toEqual({ version: 1, entries: [] });
    expect(parseDueScheduleState("not-json")).toEqual({ version: 1, entries: [] });
    expect(parseDueScheduleState(JSON.stringify({ version: 2, entries: [bill] }))).toEqual({
      version: 1,
      entries: [],
    });
    expect(parseDueScheduleState(JSON.stringify({ version: 1, entries: [{ id: 1 }] }))).toEqual({
      version: 1,
      entries: [],
    });
    const duplicate = parseDueScheduleState(
      JSON.stringify({
        version: 1,
        entries: [
          bill,
          { ...call, id: bill.id },
          { ...call, key: bill.key, id: call.id },
        ],
      }),
    );
    expect(duplicate.entries).toHaveLength(1);
    expect(duplicate.entries[0].key).toBe(bill.key);
  });

  it("maps native permissions and reports no native platform on the web", () => {
    expect(nativePermissionToFocusPermission("granted")).toBe("granted");
    expect(nativePermissionToFocusPermission("denied")).toBe("denied");
    expect(nativePermissionToFocusPermission("prompt")).toBe("default");
    expect(nativePermissionToFocusPermission("prompt-with-rationale")).toBe("default");
    expect(nativePermissionToFocusPermission("unexpected")).toBe("unsupported");
    expect(getNativeReminderPlatform()).toBeNull();
  });

  it("checks and requests native permission through the plugin", async () => {
    const pending = makeFakeNativePlugin("prompt");
    expect(await getNativeReminderPermission(pending.plugin)).toBe("default");
    expect(await requestNativeReminderPermission(pending.plugin)).toBe("granted");
    expect(await getNativeReminderPermission(pending.plugin)).toBe("granted");

    const denied = makeFakeNativePlugin("denied");
    expect(await requestNativeReminderPermission(denied.plugin)).toBe("denied");
    expect(denied.state.display).toBe("denied");
    expect(await getNativeReminderPermission()).toBe("unsupported");
    expect(await requestNativeReminderPermission()).toBe("unsupported");
  });
});
