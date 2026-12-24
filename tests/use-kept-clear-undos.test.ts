import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useKeptClearUndos } from "../components/use-kept-clear-undos";
import { useRestoreUndo } from "../components/use-restore-undo";
import type { LocalBackupState } from "../lib/backup-restore";
import type { ReminderHistoryEntry } from "../lib/reminder-history";
import type { PantryStoredSections } from "../lib/pantry-store";
import { RESTORE_UNDO_STORAGE_KEY } from "../lib/restore-undo";
import type { ReviewMoveLogEntry } from "../lib/review-log";
import type { FocusLogEntry } from "../lib/focus-log";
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
  shoppingState: emptyShoppingState(),
  reviewMoveLog: [],
  focusGoalMinutes: 30,
  heatmapRange: 30,
  calendarReminderMinutes: 0,
};

describe("useKeptClearUndos hook", () => {
  it("clears and restores both logs through the hook actions", () => {
    const captured = { api: null as ReturnType<typeof useKeptClearUndos> | null };
    let reviewEntries = [moveEntry(2), moveEntry(1)];
    let reminderEntries = [reminderEntry(2), reminderEntry(1)];
    let focusEntries = [focusEntry(2), focusEntry(1)];

    function Probe() {
      const api = useKeptClearUndos({
        getReviewEntries: () => reviewEntries,
        setReviewEntries: (next) => {
          reviewEntries = next;
        },
        getReminderEntries: () => reminderEntries,
        setReminderEntries: (next) => {
          reminderEntries = next;
        },
        getFocusEntries: () => focusEntries,
        setFocusEntries: (next) => {
          focusEntries = next;
        },
      });
      captured.api = api;
      return React.createElement(
        "p",
        null,
        `${api.reviewLogUndo === null}:${api.reminderHistoryUndo === null}:${typeof api.clearReviewLog}:${typeof api.undoClearReviewLog}:${typeof api.clearReminderHistory}:${typeof api.undoClearReminderHistory}:${typeof api.clearKeptUndos}`,
      );
    }

    const html = renderToStaticMarkup(React.createElement(Probe));
    expect(html).toContain("true:true:function:function:function:function:function");
    const api = captured.api;
    if (!api) throw new Error("hook did not render");

    // Nothing to undo before a clear. Cancel keeps all entries and writes nothing.
    expect(api.undoClearReviewLog()).toBe(false);
    expect(api.undoClearReminderHistory()).toBe(false);
    expect(api.undoClearFocusHistory()).toBe(false);
    api.clearReviewLog(false);
    expect(reviewEntries).toHaveLength(2);
    api.clearReminderHistory(false);
    expect(reminderEntries).toHaveLength(2);

    api.clearReviewLog(true);
    expect(reviewEntries).toEqual([]);
    expect(api.undoClearReviewLog()).toBe(true);
    expect(reviewEntries.map((entry) => entry.id)).toEqual(["move-2", "move-1"]);

    api.clearReminderHistory(true);
    expect(reminderEntries).toEqual([]);
    expect(api.undoClearReminderHistory()).toBe(true);
    expect(reminderEntries.map((entry) => entry.itemId)).toEqual(["card-2", "card-1"]);

    const focusSnapshot = focusEntries;
    focusEntries = [];
    expect(api.recordFocusHistoryClear(focusSnapshot)).toBe(true);
    expect(api.undoClearFocusHistory()).toBe(true);
    expect(focusEntries.map((entry) => entry.id)).toEqual(["focus-1", "focus-2"]);

    api.clearKeptUndos();
    expect(reviewEntries).toHaveLength(2);
    expect(reminderEntries).toHaveLength(2);
    expect(focusEntries).toHaveLength(2);
  });
});

describe("useRestoreUndo hook", () => {
  it("captures the full pre-restore snapshot and exposes its actions", () => {
    const captured = { api: null as ReturnType<typeof useRestoreUndo> | null };
    const state: PersistedState = {
      items: [],
      reset: { ...emptyReset(NOW), done: ["bills"] },
    };
    const stateRef = { current: state };
    let sections: PantryStoredSections = {
      restockState: emptyRestockState(),
      itemHistory: [],
      shoppingState: emptyShoppingState(),
    };
    let clearedKept = 0;

    function Probe() {
      const api = useRestoreUndo({
        stateRef,
        commit: () => undefined,
        getPantrySections: () => sections,
        setPantrySections: (next) => {
          sections = { ...sections, ...next };
        },
        getReminderEntries: () => EMPTY_SECTIONS.reminderHistory,
        setReminderEntries: () => undefined,
        getReviewEntries: () => EMPTY_SECTIONS.reviewMoveLog,
        setReviewEntries: () => undefined,
        clearKeptUndos: () => {
          clearedKept += 1;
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
      pantryAdd: null,
      bulkCards: null,
      reviewBulkMove: null,
      shoppingTrip: null,
    });
    // Node has no browser storage, so there is nothing to undo here.
    expect(api.undo()).toBe(false);
    expect(clearedKept).toBe(0);

    // A failed storage write removes any old copy and does not offer Undo.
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
      expect(api.save(record)).toBe(false);
      expect(removed).toContain(RESTORE_UNDO_STORAGE_KEY);
      failWrites = false;
      expect(api.save(record)).toBe(true);
      expect(stored.has(RESTORE_UNDO_STORAGE_KEY)).toBe(true);
    } finally {
      warn.mockRestore();
      if (originalWindow === undefined) delete globalWithWindow.window;
      else globalWithWindow.window = originalWindow;
    }
  });
});
