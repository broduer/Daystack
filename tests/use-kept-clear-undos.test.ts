import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useKeptClearUndoApi } from "../components/use-kept-clear-undos";
import { useKeptUndoSlots } from "../components/use-kept-undo-slots";
import { useRestoreUndo } from "../components/use-restore-undo";
import type { LocalBackupState } from "../lib/backup-restore";
import { emptyPantryWeekPlan } from "../lib/pantry-week-plan";
import { emptyShoppingOrder } from "../lib/shopping-order";
import type { ReminderHistoryEntry } from "../lib/reminder-history";
import type { PantryStoredSections } from "../lib/pantry-store";
import { RESTORE_UNDO_STORAGE_KEY } from "../lib/restore-undo";
import type { ReviewMoveLogEntry } from "../lib/review-log";
import type { FocusLogEntry } from "../lib/focus-log";
import type { ShoppingTripArchiveEntry } from "../lib/shopping-trip-archive";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingState } from "../lib/shopping";
import { emptyReset, type PersistedState } from "../lib/storage";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function moveEntry(index: number): ReviewMoveLogEntry {
  return {
    id: `move-${index}`,
    movedAt: NOW.toISOString(),
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
}

const DUE_AT = new Date(2026, 11, 24, 17, 0, 0).toISOString();

function focusEntry(index: number): FocusLogEntry {
  return {
    id: `focus-${index}`,
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    minutes: 25,
    finishedAt: NOW.toISOString(),
  };
}

function reminderEntry(index: number): ReminderHistoryEntry {
  return {
    id: `card-${index}:${DUE_AT}`,
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    dueAt: DUE_AT,
    outcome: "shown",
    snoozedTo: null,
    occurredAt: NOW.toISOString(),
  };
}

const EMPTY_SECTIONS: LocalBackupState = {
  focusHistory: [],
  savedSearches: [],
  itemHistory: [],
  reminderHistory: [],
  restockState: emptyRestockState(),
  shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
  reviewMoveLog: [],
  focusGoalMinutes: 30,
  heatmapRange: 30,
  calendarReminderMinutes: 0,
  weekPlan: emptyPantryWeekPlan(),
  shoppingOrder: emptyShoppingOrder(),
};

describe("useKeptClearUndoApi hook", () => {
  it("clears and restores both logs through the shared engine", () => {
    type SlotsApi = ReturnType<typeof useKeptUndoSlots>;
    const captured = {
      api: null as ReturnType<typeof useKeptClearUndoApi> | null,
      slots: null as SlotsApi | null,
    };
    let reviewEntries = [moveEntry(2), moveEntry(1)];
    let reminderEntries = [reminderEntry(2), reminderEntry(1)];
    let focusEntries = [focusEntry(2), focusEntry(1)];
    const tripEntry = (id: string): ShoppingTripArchiveEntry => ({
      id,
      completedAt: NOW.toISOString(),
      count: 1,
      totalQuantity: 2,
      added: [{ itemId: "milk", title: "Milk", unit: "carton", quantityAdded: 2 }],
      clearedExtras: [],
    });
    let tripEntries = [tripEntry("trip-2"), tripEntry("trip-1")];
    let refuseArchiveWrite = false;

    function Probe() {
      const options = {
        getReviewEntries: () => reviewEntries,
        setReviewEntries: (next: ReviewMoveLogEntry[]) => {
          reviewEntries = next;
        },
        getReminderEntries: () => reminderEntries,
        setReminderEntries: (next: ReminderHistoryEntry[]) => {
          reminderEntries = next;
        },
        getFocusEntries: () => focusEntries,
        setFocusEntries: (next: FocusLogEntry[]) => {
          focusEntries = next;
        },
        getTripArchiveEntries: () => tripEntries,
        setTripArchiveEntries: (next: ShoppingTripArchiveEntry[]) => {
          if (refuseArchiveWrite) return false;
          tripEntries = next;
          return true;
        },
      };
      const slots = useKeptUndoSlots({ clearAccess: options });
      const api = useKeptClearUndoApi(slots, options);
      captured.api = api;
      captured.slots = slots;
      return React.createElement(
        "p",
        null,
        `${api.reviewLogUndo === null}:${api.reminderHistoryUndo === null}:${typeof api.clearReviewLog}:${typeof api.clearReminderHistory}:${typeof api.clearKeptUndos}:${api.shoppingTripArchiveUndo === null}:${typeof api.clearTripArchive}`,
      );
    }

    const html = renderToStaticMarkup(React.createElement(Probe));
    expect(html).toContain("true:true:function:function:function:true:function");
    const api = captured.api;
    const slots = captured.slots;
    if (!api || !slots) throw new Error("hook did not render");

    // Nothing to undo before a clear. Cancel keeps all entries and writes nothing.
    expect(slots.undoWithReason("reviewLog")).toEqual({ undone: false, reason: "missing" });
    expect(slots.undoWithReason("reminderHistory")).toEqual({ undone: false, reason: "missing" });
    expect(slots.undoWithReason("focusHistory")).toEqual({ undone: false, reason: "missing" });
    expect(slots.undoWithReason("shoppingTripArchive")).toEqual({ undone: false, reason: "missing" });
    api.clearReviewLog(false);
    expect(reviewEntries).toHaveLength(2);
    api.clearReminderHistory(false);
    expect(reminderEntries).toHaveLength(2);

    api.clearReviewLog(true);
    expect(reviewEntries).toEqual([]);
    expect(slots.undoWithReason("reviewLog")).toEqual({ undone: true });
    expect(reviewEntries.map((entry) => entry.id)).toEqual(["move-2", "move-1"]);

    api.clearReminderHistory(true);
    expect(reminderEntries).toEqual([]);
    expect(slots.undoWithReason("reminderHistory")).toEqual({ undone: true });
    expect(reminderEntries.map((entry) => entry.itemId)).toEqual(["card-2", "card-1"]);

    const focusSnapshot = focusEntries;
    focusEntries = [];
    expect(api.recordFocusHistoryClear(focusSnapshot)).toBe(true);
    expect(slots.undoWithReason("focusHistory")).toEqual({ undone: true });
    expect(focusEntries.map((entry) => entry.id)).toEqual(["focus-1", "focus-2"]);

    // Clearing the trip archive keeps one Undo copy that brings every trip back.
    expect(api.clearTripArchive()).toBe(true);
    expect(tripEntries).toEqual([]);
    expect(slots.undoWithReason("shoppingTripArchive")).toEqual({ undone: true });
    expect(tripEntries.map((entry) => entry.id)).toEqual(["trip-2", "trip-1"]);

    // A failed empty-archive write keeps the trips and removes the unused Undo copy.
    refuseArchiveWrite = true;
    expect(api.clearTripArchive()).toBe(false);
    expect(tripEntries.map((entry) => entry.id)).toEqual(["trip-2", "trip-1"]);
    expect(slots.undoWithReason("shoppingTripArchive")).toEqual({ undone: false, reason: "missing" });
    refuseArchiveWrite = false;

    expect(api.clearTripArchive()).toBe(true);
    expect(tripEntries).toEqual([]);
    api.clearKeptUndos();
    expect(slots.undoWithReason("shoppingTripArchive")).toEqual({ undone: false, reason: "missing" });
    expect(reviewEntries).toHaveLength(2);
    expect(reminderEntries).toHaveLength(2);
    expect(focusEntries).toHaveLength(2);
  });
});

describe("useRestoreUndo hook", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("captures the full pre-restore snapshot and exposes its actions", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const captured = { api: null as ReturnType<typeof useRestoreUndo> | null };
    const state: PersistedState = {
      items: [],
      reset: { ...emptyReset(NOW), done: ["bills"] },
    };
    const stateRef = { current: state };
    let sections: PantryStoredSections = {
      restockState: emptyRestockState(),
      itemHistory: [],
      shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
    };
    let clearedKept = 0;
    let saveFailures = 0;

    function Probe() {
      const api = useRestoreUndo({
        stateRef,
        commit: () => undefined,
        getPantrySections: () => sections,
        setPantrySections: (next) => {
          sections = { ...sections, ...next };
        },
        setWeekPlan: () => undefined,
        setShoppingOrder: () => undefined,
        getReminderEntries: () => EMPTY_SECTIONS.reminderHistory,
        setReminderEntries: () => undefined,
        getReviewEntries: () => EMPTY_SECTIONS.reviewMoveLog,
        setReviewEntries: () => undefined,
        clearKeptUndos: () => {
          clearedKept += 1;
        },
        onSaveFailed: () => {
          saveFailures += 1;
        },
      });
      captured.api = api;
      return React.createElement(
        "p",
        null,
        `${api.info === null}:${typeof api.capture}:${typeof api.save}:${typeof api.clear}:${typeof api.undo}`,
      );
    }

    const html = renderToStaticMarkup(React.createElement(Probe));
    expect(html).toContain("true:function:function:function:function");
    const api = captured.api;
    if (!api) throw new Error("hook did not render");

    const record = api.capture();
    expect(record.snapshot.items).toEqual([]);
    expect(record.snapshot.reset.done).toEqual(["bills"]);
    expect(record.snapshot.sections.focusGoalMinutes).toBe(30);
    expect(record.snapshot.sections.focusHistory).toEqual([]);
    expect(record.keptUndos).toEqual({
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
    // Node has no browser storage, so there is nothing to undo here.
    expect(api.undo()).toBe(false);
    expect(clearedKept).toBe(0);

    // A failed storage write keeps the copy on screen and reports the failure.
    const globalWithWindow = globalThis as unknown as {
      window?: {
        localStorage: {
          getItem(key: string): string | null;
          setItem(key: string, value: string): void;
          removeItem(key: string): void;
        };
      };
    };
    const originalWindow = globalWithWindow.window;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const stored = new Map<string, string>();
      const removed: string[] = [];
      let failWrites = true;
      globalWithWindow.window = {
        localStorage: {
          getItem: (key) => stored.get(key) ?? null,
          setItem: (key, value) => {
            if (failWrites) throw new Error("Quota exceeded.");
            stored.set(key, value);
          },
          removeItem: (key) => {
            removed.push(key);
            stored.delete(key);
          },
        },
      };
      failWrites = false;
      expect(api.save(record)).toBe(true);
      expect(stored.has(RESTORE_UNDO_STORAGE_KEY)).toBe(true);
      failWrites = true;
      expect(api.save(record)).toBe(false);
      expect(saveFailures).toBe(1);
      expect(removed).not.toContain(RESTORE_UNDO_STORAGE_KEY);
      expect(stored.has(RESTORE_UNDO_STORAGE_KEY)).toBe(true);
      failWrites = false;
      expect(api.save(record)).toBe(true);
    } finally {
      warn.mockRestore();
      if (originalWindow === undefined) delete globalWithWindow.window;
      else globalWithWindow.window = originalWindow;
    }
  });
});
