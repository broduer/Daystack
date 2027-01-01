import { describe, expect, it } from "vitest";
import { emptyWeekDigestArchive } from "../lib/week-digest-archive";
import { CALENDAR_STORAGE_KEY, serializeCalendarSettings } from "../lib/ics-settings";
import { FOCUS_GOAL_STORAGE_KEY, serializeFocusGoal } from "../lib/focus-goal";
import { FOCUS_HEATMAP_STORAGE_KEY, serializeFocusHeatmapRange } from "../lib/focus-heatmap";
import { FOCUS_LOG_STORAGE_KEY, serializeFocusLog, type FocusLogEntry } from "../lib/focus-log";
import { SAVED_SEARCHES_STORAGE_KEY, makeSavedSearch, serializeSavedSearches } from "../lib/saved-searches";
import { defaultSearchFilters } from "../lib/search";
import { emptyReset, type PersistedState } from "../lib/storage";
import {
  backupExtrasFromLocal,
  type LocalBackupState,
} from "../lib/backup-restore";
import { emptyPantryWeekPlan } from "../lib/pantry-week-plan";
import { emptyShoppingOrder } from "../lib/shopping-order";
import { normalizeShoppingState } from "../lib/shopping";
import { normalizeRestockState } from "../lib/pantry";
import type { ItemHistoryEntry } from "../lib/item-history";
import type { ReminderHistoryEntry } from "../lib/reminder-history";
import type { ReviewMoveLogEntry } from "../lib/review-log";
import type { Item } from "../lib/types";
import {
  KEPT_UNDO_TTL_MS,
} from "../lib/kept-undo";
import {
  RESTORE_UNDO_STORAGE_KEY,
  applyRestoreUndoRecord,
  clearStoredRestoreUndo,
  createRestoreUndoRecord,
  loadStoredRestoreUndo,
  parseRestoreUndo,
  persistStoredRestoreUndo,
  serializeRestoreUndo,
  undoStoredRestore,
  type RestoreUndoApplyHooks,
  type RestoreUndoKeptUndos,
  type RestoreUndoRecord,
} from "../lib/restore-undo";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function makeItem(id: string, title: string, quantity = 1): Item {
  return {
    id,
    title,
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: "Kitchen",
    repeatCycle: "none",
    quantity,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
  };
}

const FOCUS: FocusLogEntry[] = [
  {
    id: "milk:focus-1",
    itemId: "milk",
    itemTitle: "Milk",
    minutes: 15,
    finishedAt: NOW.toISOString(),
  },
];
const SEARCHES = [
  makeSavedSearch("Open bills", { ...defaultSearchFilters(), query: "bill" }, NOW, "saved-bills"),
];
const HISTORY: ItemHistoryEntry[] = [
  {
    id: "hist-1",
    itemId: "milk",
    itemTitle: "Milk",
    changedAt: NOW.toISOString(),
    kind: "added",
    quantityAdded: 1,
    quantityBefore: 0,
    quantityAfter: 1,
    unit: "L",
    expiryBefore: null,
    expiryAfter: null,
  },
];
const REMINDERS: ReminderHistoryEntry[] = [
  {
    id: "milk:rem-1",
    itemId: "milk",
    itemTitle: "Milk",
    dueAt: NOW.toISOString(),
    outcome: "shown",
    snoozedTo: null,
    occurredAt: NOW.toISOString(),
  },
];
const MOVES: ReviewMoveLogEntry[] = [
  {
    id: "move-1",
    movedAt: NOW.toISOString(),
    itemId: "milk",
    itemTitle: "Milk",
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  },
];
const RESTOCK = normalizeRestockState({
  hiddenUntil: {},
  purchases: [
    {
      id: "buy-milk",
      itemId: "milk",
      title: "Milk",
      quantity: 2,
      unit: "L",
      newExpiry: "2027-01-05",
      stockAtPurchase: 1,
      createdAt: NOW.toISOString(),
    },
  ],
});
const SHOPPING = normalizeShoppingState({
  rows: { milk: { quantity: 1, expiresAt: null, notFoundAt: NOW.toISOString() } },
});

function makeState(overrides: Partial<PersistedState> = {}): PersistedState {
  return {
    items: [makeItem("milk", "Milk", 1), makeItem("oats", "Oats", 2)],
    reset: { ...emptyReset(NOW), done: ["bills"] },
    ...overrides,
  };
}

function makeSections(overrides: Partial<LocalBackupState> = {}): LocalBackupState {
  return {
    focusHistory: FOCUS,
    savedSearches: SEARCHES,
    itemHistory: HISTORY,
    reminderHistory: REMINDERS,
    restockState: RESTOCK,
    shoppingState: SHOPPING,
    shoppingExtras: { extras: [] },
    reviewMoveLog: MOVES,
    focusGoalMinutes: 45,
    heatmapRange: 90,
    calendarReminderMinutes: 1440,
    weekPlan: emptyPantryWeekPlan(),
    shoppingOrder: emptyShoppingOrder(),
    weekDigestArchive: emptyWeekDigestArchive(),
    ...overrides,
  };
}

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
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

function spyHooks() {
  const calls = {
    main: [] as Array<{ items: Item[]; reset: { weekKey: string; done: string[] } }>,
    sections: [] as LocalBackupState[],
    writes: [] as Array<[string, string]>,
    kept: [] as RestoreUndoKeptUndos[],
  };
  const hooks: RestoreUndoApplyHooks = {
    applyMain: (items, reset) => {
      calls.main.push({ items, reset });
    },
    applySections: (sections) => {
      calls.sections.push(sections);
    },
    writeStorage: (key, value) => {
      calls.writes.push([key, value]);
    },
    applyKeptUndos: (keptUndos) => {
      calls.kept.push(keptUndos);
    },
  };
  return { calls, hooks };
}

describe("restore Undo", () => {
  it("restores every card, checklist, and section exactly, then clears the saved copy", () => {
    const state = makeState();
    const sections = makeSections();
    const record = createRestoreUndoRecord(state, sections, NOW);
    const storage = fakeStorage();
    persistStoredRestoreUndo(storage, record);
    expect(storage.data.has(RESTORE_UNDO_STORAGE_KEY)).toBe(true);

    // A restore happened after this snapshot was saved.
    expect(record.snapshot.items).toEqual(state.items);
    expect(record.snapshot.reset).toEqual(state.reset);
    expect(record.snapshot.sections).toEqual(JSON.parse(JSON.stringify(sections)));

    const { calls, hooks } = spyHooks();
    const undone = undoStoredRestore(storage, hooks, new Date(NOW.getTime() + 60 * 60 * 1000));
    expect(undone).toBe(true);
    expect(calls.main).toHaveLength(1);
    expect(calls.main[0].items).toEqual(state.items);
    expect(calls.main[0].reset).toEqual(state.reset);
    expect(calls.sections).toHaveLength(1);
    expect(calls.sections[0]).toEqual(JSON.parse(JSON.stringify(sections)));
    expect(calls.sections[0].focusHistory).toEqual(FOCUS);
    expect(calls.sections[0].savedSearches).toEqual(SEARCHES);
    expect(calls.sections[0].itemHistory).toEqual(HISTORY);
    expect(calls.sections[0].reminderHistory).toEqual(REMINDERS);
    expect(calls.sections[0].restockState).toEqual(RESTOCK);
    expect(calls.sections[0].shoppingState).toEqual(SHOPPING);
    expect(calls.sections[0].reviewMoveLog).toEqual(MOVES);
    expect(calls.sections[0].focusGoalMinutes).toBe(45);
    expect(calls.sections[0].heatmapRange).toBe(90);
    expect(calls.sections[0].calendarReminderMinutes).toBe(1440);

    const writes = new Map(calls.writes);
    expect(writes.get(FOCUS_LOG_STORAGE_KEY)).toBe(serializeFocusLog(FOCUS));
    expect(writes.get(SAVED_SEARCHES_STORAGE_KEY)).toBe(serializeSavedSearches(SEARCHES));
    expect(writes.get(FOCUS_GOAL_STORAGE_KEY)).toBe(serializeFocusGoal(45));
    expect(writes.get(FOCUS_HEATMAP_STORAGE_KEY)).toBe(serializeFocusHeatmapRange(90));
    expect(writes.get(CALENDAR_STORAGE_KEY)).toBe(
      serializeCalendarSettings({ version: 1, reminderMinutes: 1440 }),
    );
    expect(calls.writes).toHaveLength(6);

    // The saved copy is cleared after Undo, so a second Undo does nothing.
    expect(storage.data.has(RESTORE_UNDO_STORAGE_KEY)).toBe(false);
    expect(undoStoredRestore(storage, hooks, new Date(NOW.getTime() + 60 * 60 * 1000))).toBe(false);
    expect(calls.main).toHaveLength(1);
    expect(calls.sections).toHaveLength(1);
    expect(calls.writes).toHaveLength(6);
  });

  it("refuses Undo at 24 hours, removes the saved copy, and rejects a future time", () => {
    const record = createRestoreUndoRecord(makeState(), makeSections(), NOW);
    expect(parseRestoreUndo(serializeRestoreUndo(record), new Date(NOW.getTime() - 10 * 60 * 1000))).toBeNull();

    const storage = fakeStorage();
    persistStoredRestoreUndo(storage, record);
    const { calls, hooks } = spyHooks();
    const exactExpiry = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    expect(undoStoredRestore(storage, hooks, exactExpiry)).toBe(false);
    expect(calls).toEqual({ main: [], sections: [], writes: [], kept: [] });
    expect(storage.data.has(RESTORE_UNDO_STORAGE_KEY)).toBe(false);

    // One millisecond before the 24-hour mark still works.
    persistStoredRestoreUndo(storage, record);
    const justBefore = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS - 1);
    expect(undoStoredRestore(storage, hooks, justBefore)).toBe(true);
    expect(calls.main).toHaveLength(1);
    expect(calls.sections).toHaveLength(1);
    expect(storage.data.has(RESTORE_UNDO_STORAGE_KEY)).toBe(false);
  });

  it("replaces the saved copy when a second restore is confirmed", () => {
    const firstState = makeState({
      items: [makeItem("milk", "Milk", 1)],
      reset: { ...emptyReset(NOW), done: ["bills"] },
    });
    const firstSections = makeSections({ focusGoalMinutes: 30, heatmapRange: 30 });
    const first = createRestoreUndoRecord(firstState, firstSections, NOW);

    const storage = fakeStorage();
    persistStoredRestoreUndo(storage, first);
    expect(loadStoredRestoreUndo(storage, NOW)?.snapshot.sections.focusGoalMinutes).toBe(30);

    // The state after the first restore is the new "before" state for restore two.
    const secondState = makeState({
      items: [makeItem("restored", "Restored card", 3)],
      reset: { weekKey: emptyReset(NOW).weekKey, done: [] },
    });
    const secondSections = makeSections({
      focusGoalMinutes: 60,
      heatmapRange: 7,
      savedSearches: [],
    });
    const second = createRestoreUndoRecord(secondState, secondSections, new Date(NOW.getTime() + 30 * 60 * 1000));
    persistStoredRestoreUndo(storage, second);

    expect(storage.data.size).toBe(1);
    expect(loadStoredRestoreUndo(storage, new Date(NOW.getTime() + 60 * 60 * 1000))?.savedAt).toBe(second.savedAt);

    const { calls, hooks } = spyHooks();
    expect(undoStoredRestore(storage, hooks, new Date(NOW.getTime() + 60 * 60 * 1000))).toBe(true);
    expect(calls.main[0].items.map((item) => item.title)).toEqual(["Restored card"]);
    expect(calls.main[0].items[0].quantity).toBe(3);
    expect(calls.sections[0].focusGoalMinutes).toBe(60);
    expect(calls.sections[0].heatmapRange).toBe(7);
    expect(calls.sections[0].savedSearches).toEqual([]);
    expect(new Map(calls.writes).get(FOCUS_GOAL_STORAGE_KEY)).toBe(serializeFocusGoal(60));
    expect(storage.data.size).toBe(0);
  });

  it("cleans up malformed stored copies and applies a parsed record directly", () => {
    const storage = fakeStorage({ [RESTORE_UNDO_STORAGE_KEY]: "{broken" });
    expect(loadStoredRestoreUndo(storage, NOW)).toBeNull();
    expect(storage.data.has(RESTORE_UNDO_STORAGE_KEY)).toBe(false);

    const record: RestoreUndoRecord = createRestoreUndoRecord(makeState(), makeSections(), NOW);
    expect(parseRestoreUndo(serializeRestoreUndo(record), new Date(NOW.getTime() + 1000))).toEqual(record);
    const { calls, hooks } = spyHooks();
    applyRestoreUndoRecord(record, hooks);
    expect(calls.main).toHaveLength(1);
    expect(calls.sections).toHaveLength(1);
    expect(calls.writes).toHaveLength(6);
    clearStoredRestoreUndo(storage);
    expect(storage.data.size).toBe(0);
    expect(backupExtrasFromLocal(makeSections()).focusGoalMinutes).toBe(45);
  });

  it("keeps the cleared-log Undo copies from before the restore", () => {
    const kept: RestoreUndoKeptUndos = {
      reviewLog: "{\"version\":1,\"clearedAt\":\"2026-12-23T08:00:00.000Z\",\"entries\":[]}",
      reminderHistory: null,
      focusHistory: "{\"version\":1,\"clearedAt\":\"2026-12-23T08:00:00.000Z\",\"entries\":[]}",
      deletedItem: null,
      restock: null,
      shoppingRow: null,
      cardEdit: null,
      repeat: null,
      cardComplete: null,
      cardSplit: null,
      cardSnooze: null,
      pantryAdd: null,
      bulkCards: null,
      reviewBulkMove: null,
      shoppingExtra: null,
      bulkPantry: null,
      pantryMerge: null,
      cardMerge: null,
      pantryWeekPlan: null,
      shoppingOrder: null,
      itemHistoryRestore: null,
      shoppingTrip: null,
      shoppingTripArchive: null,
      itemHistoryClear: null,
    };
    const record = createRestoreUndoRecord(makeState(), makeSections(), NOW, kept);
    expect(record.keptUndos).toEqual(kept);
    expect(parseRestoreUndo(serializeRestoreUndo(record), NOW)).toEqual(record);

    const { calls, hooks } = spyHooks();
    applyRestoreUndoRecord(record, hooks);
    expect(calls.kept).toEqual([kept]);
    expect(calls.writes).toHaveLength(6);

    // Older saved copies without the extra field still load and clear cleanly.
    const legacy = JSON.parse(serializeRestoreUndo(record)) as Record<string, unknown>;
    delete legacy.keptUndos;
    const parsedLegacy = parseRestoreUndo(JSON.stringify(legacy), NOW);
    expect(parsedLegacy?.keptUndos).toEqual({
      reviewLog: null,
      reminderHistory: null,
      focusHistory: null,
      deletedItem: null,
      restock: null,
      shoppingRow: null,
      cardEdit: null,
      repeat: null,
      cardComplete: null,
      cardSplit: null,
      cardSnooze: null,
      pantryAdd: null,
      bulkCards: null,
      reviewBulkMove: null,
      shoppingExtra: null,
      bulkPantry: null,
      pantryMerge: null,
      cardMerge: null,
      pantryWeekPlan: null,
      shoppingOrder: null,
      itemHistoryRestore: null,
      shoppingTrip: null,
      shoppingTripArchive: null,
      itemHistoryClear: null,
    });

    // A pre-round version 5 restore snapshot without shopping extras still loads.
    const olderSnapshot = JSON.parse(serializeRestoreUndo(record)) as {
      backup: Record<string, unknown>;
    };
    delete olderSnapshot.backup.shoppingExtras;
    const parsedOlder = parseRestoreUndo(JSON.stringify(olderSnapshot), NOW);
    expect(parsedOlder).not.toBeNull();
    expect(parsedOlder?.snapshot.sections.shoppingExtras).toEqual({ extras: [] });
  });
});
