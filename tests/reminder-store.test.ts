import { describe, expect, it, vi } from "vitest";
import {
  REMINDER_HISTORY_STORAGE_KEY,
  REMINDER_STORE_SAVE_MESSAGE,
  createReminderStore,
} from "../lib/reminder-store";
import {
  reminderOccurrenceId,
  serializeReminderHistory,
  type ReminderHistoryEntry,
} from "../lib/reminder-history";

const DUE_AT = new Date(2026, 11, 24, 17, 0, 0).toISOString();

const ENTRIES: ReminderHistoryEntry[] = [
  {
    id: reminderOccurrenceId("bill-1", DUE_AT),
    itemId: "bill-1",
    itemTitle: "Electric bill",
    dueAt: DUE_AT,
    outcome: "shown",
    snoozedTo: null,
    occurredAt: new Date(2026, 11, 24, 17, 0, 5).toISOString(),
  },
];

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe("reminder history store", () => {
  it("hydrates once from storage and falls back to empty for bad data", () => {
    const storage = fakeStorage({
      [REMINDER_HISTORY_STORAGE_KEY]: serializeReminderHistory(ENTRIES),
    });
    const store = createReminderStore({ storage });
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    expect(store.getSnapshot()).toEqual({ entries: [], hydrated: false });
    const first = store.hydrate();
    expect(first).toEqual({ entries: ENTRIES, hydrated: true });
    expect(calls).toBe(1);
    expect(storage.data.get(REMINDER_HISTORY_STORAGE_KEY)).toBe(serializeReminderHistory(ENTRIES));

    expect(store.hydrate()).toBe(first);
    expect(calls).toBe(1);

    const broken = fakeStorage({ [REMINDER_HISTORY_STORAGE_KEY]: "{broken" });
    expect(createReminderStore({ storage: broken }).hydrate()).toEqual({ entries: [], hydrated: true });
    expect(
      createReminderStore({
        storage: {
          getItem: () => {
            throw new Error("storage blocked");
          },
          setItem: () => undefined,
        },
      }).hydrate(),
    ).toEqual({ entries: [], hydrated: true });
  });

  it("saves changed history after hydration, skips the same list, and clears local data", () => {
    const storage = fakeStorage();
    const store = createReminderStore({ storage });
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.hydrate();
    expect(calls).toBe(1);

    expect(store.setEntries(ENTRIES)).toBe(true);
    expect(calls).toBe(2);
    expect(storage.data.get(REMINDER_HISTORY_STORAGE_KEY)).toBe(serializeReminderHistory(ENTRIES));
    expect(store.getEntries()).toEqual(ENTRIES);

    expect(store.setEntries(store.getEntries())).toBe(false);
    expect(calls).toBe(2);

    store.clearLocal();
    expect(store.getEntries()).toEqual([]);
    expect(calls).toBe(3);
    expect(JSON.parse(storage.data.get(REMINDER_HISTORY_STORAGE_KEY) ?? "null").entries).toEqual([]);
  });

  it("follows storage events for its own key and ignores other keys", () => {
    const storage = fakeStorage();
    const store = createReminderStore({ storage });
    store.hydrate();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    expect(store.syncFromStorageEvent("daystack:other", "value")).toBe(false);
    expect(calls).toBe(0);

    expect(
      store.syncFromStorageEvent(REMINDER_HISTORY_STORAGE_KEY, serializeReminderHistory(ENTRIES)),
    ).toBe(true);
    expect(store.getSnapshot().entries).toEqual(ENTRIES);
    expect(calls).toBe(1);

    expect(store.syncFromStorageEvent(REMINDER_HISTORY_STORAGE_KEY, null)).toBe(true);
    expect(store.getSnapshot().entries).toEqual([]);
    expect(calls).toBe(2);
  });

  it("keeps moved data when saving fails and warns once", () => {
    const warn = vi.fn();
    const store = createReminderStore({
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("quota full");
        },
      },
      warn,
    });
    store.hydrate();
    expect(store.setEntries(ENTRIES)).toBe(true);
    expect(store.getEntries()).toEqual(ENTRIES);
    expect(warn).toHaveBeenCalledWith(REMINDER_STORE_SAVE_MESSAGE, expect.any(Error));
  });
});
