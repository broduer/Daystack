import { describe, expect, it } from "vitest";
import { backupExtrasFromLocal, type LocalBackupState } from "../lib/backup-restore";
import { emptyPantryWeekPlan, type PantryWeekPlan } from "../lib/pantry-week-plan";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { emptyShoppingState } from "../lib/shopping";
import {
  emptyShoppingOrder,
  normalizeShoppingOrder,
  type ShoppingOrderState,
} from "../lib/shopping-order";
import {
  applySafetyUndoRecord,
  clearStoredSafetyUndo,
  createSafetyUndoRecord,
  isSafetyUndoActive,
  loadStoredSafetyUndo,
  parseSafetyUndo,
  persistStoredSafetyUndo,
  SAFETY_UNDO_STORAGE_KEY,
  safetyUndoExpiresAt,
  safetyUndoSummary,
  serializeSafetyUndo,
  type SafetyUndoRecord,
} from "../lib/safety-undo";
import type { PersistedState } from "../lib/storage";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function makeSections(): LocalBackupState {
  return {
    focusHistory: [
      {
        id: "f-1",
        itemId: "card-1",
        itemTitle: "Card 1",
        minutes: 25,
        finishedAt: new Date(NOW.getTime() - HOUR).toISOString(),
      },
    ],
    savedSearches: [],
    itemHistory: [
      {
        id: "hist-1",
        itemId: "card-1",
        itemTitle: "Card 1",
        changedAt: new Date(NOW.getTime() - HOUR).toISOString(),
        kind: "added",
        quantityAdded: 1,
        quantityBefore: 0,
        quantityAfter: 1,
        unit: null,
        expiryBefore: null,
        expiryAfter: null,
      },
    ],
    reminderHistory: [],
    restockState: emptyRestockState(),
    shoppingState: emptyShoppingState(),
    shoppingExtras: emptyShoppingExtras(),
    reviewMoveLog: [],
    focusGoalMinutes: 45,
    heatmapRange: 7,
    calendarReminderMinutes: 60,
    weekPlan: emptyPantryWeekPlan(),
    shoppingOrder: emptyShoppingOrder(),
  };
}

function makeWeekPlan(label: string): PantryWeekPlan {
  return {
    version: 1,
    startKey: "2026-12-30",
    days: { "2026-12-31": [label] },
  };
}

function makeRecord(kind: "reset" | "demo" = "reset"): {
  state: PersistedState;
  record: SafetyUndoRecord;
} {
  const item = makeScenarioItem(NOW, {
    id: "safety-card",
    title: "Safety card",
    nextAction: "Come back after undo.",
  });
  const state: PersistedState = {
    items: [item],
    reset: { weekKey: "2026-12-28", done: ["bills"] },
  };
  const keptUndos = {
    ...emptyKeptUndos(),
    reviewLog: "{\"version\":1}",
  };
  const record = createSafetyUndoRecord(
    kind,
    state,
    makeSections(),
    makeWeekPlan("safety-card"),
    NOW,
    keptUndos,
  );
  return { state, record };
}

function emptyKeptUndos() {
  return {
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
  };
}

describe("safety Undo snapshot", () => {
  it("round-trips cards, checklist, sections, week plan, and prior kept copies", () => {
    const { record } = makeRecord("reset");
    const raw = serializeSafetyUndo(record);
    const parsed = parseSafetyUndo(raw, new Date(NOW.getTime() + HOUR));
    expect(parsed).toEqual(record);
    expect(parsed?.snapshot.items[0]?.title).toBe("Safety card");
    expect(parsed?.snapshot.reset.done).toEqual(["bills"]);
    expect(parsed?.snapshot.sections.focusGoalMinutes).toBe(45);
    expect(parsed?.snapshot.sections.savedSearches).toEqual([]);
    expect(parsed?.snapshot.weekPlan).toEqual(makeWeekPlan("safety-card"));
    expect(parsed?.keptUndos.reviewLog).toBe("{\"version\":1}");
    expect(backupExtrasFromLocal(record.snapshot.sections).calendarReminderMinutes).toBe(60);
  });

  it("captures and restores the shopping shop order, with an empty default for older copies", () => {
    const { state } = makeRecord("reset");
    const order: ShoppingOrderState = normalizeShoppingOrder({
      ...emptyShoppingOrder(),
      enabled: true,
      sections: ["dairy", "produce", "frozen", "bakery", "pantry", "drinks", "household", "other"],
      assignments: { milk: "dairy" },
    });
    const record = createSafetyUndoRecord(
      "reset",
      state,
      makeSections(),
      makeWeekPlan("safety-card"),
      NOW,
      emptyKeptUndos(),
      order,
    );
    const raw = serializeSafetyUndo(record);
    const parsed = parseSafetyUndo(raw, new Date(NOW.getTime() + HOUR));
    expect(parsed?.snapshot.shoppingOrder).toEqual(order);

    const applied: ShoppingOrderState[] = [];
    applySafetyUndoRecord(parsed!, {
      applyMain: () => undefined,
      applySections: () => undefined,
      applyWeekPlan: () => undefined,
      applyShoppingOrder: (value) => applied.push(value),
      writeStorage: () => undefined,
      applyKeptUndos: () => undefined,
    });
    expect(applied).toEqual([order]);

    const older = JSON.parse(raw) as Record<string, unknown>;
    delete older.shoppingOrder;
    const olderParsed = parseSafetyUndo(JSON.stringify(older), NOW);
    expect(olderParsed?.snapshot.shoppingOrder).toEqual(emptyShoppingOrder());
  });

  it("says how long it lasts with a 24-hour expiry and refuses older copies", () => {
    const { record } = makeRecord("demo");
    const summary = safetyUndoSummary(record);
    expect(summary).toEqual({
      savedAt: NOW.toISOString(),
      expiresAt: NOW.getTime() + DAY,
      cardCount: 1,
      kind: "demo",
    });
    expect(safetyUndoExpiresAt(record)).toBe(NOW.getTime() + DAY);
    expect(isSafetyUndoActive(record, new Date(NOW.getTime() + DAY - 1000))).toBe(true);
    expect(isSafetyUndoActive(record, new Date(NOW.getTime() + DAY))).toBe(false);
    expect(
      parseSafetyUndo(serializeSafetyUndo(record), new Date(NOW.getTime() + DAY + 1000)),
    ).toBeNull();
  });

  it("loads an older saved copy without a week plan as an empty plan", () => {
    const { record } = makeRecord();
    const raw = JSON.parse(serializeSafetyUndo(record)) as Record<string, unknown>;
    delete raw.weekPlan;
    const parsed = parseSafetyUndo(JSON.stringify(raw), NOW);
    expect(parsed?.snapshot.weekPlan).toEqual(emptyPantryWeekPlan());
    expect(parsed?.snapshot.items).toHaveLength(1);
    expect(parsed?.kind).toBe("reset");
  });

  it("persists, loads, clears, and rejects bad stored values", () => {
    const { record } = makeRecord("reset");
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value);
      },
      removeItem: (key: string) => {
        data.delete(key);
      },
    };
    persistStoredSafetyUndo(storage, record);
    expect(data.has(SAFETY_UNDO_STORAGE_KEY)).toBe(true);
    expect(loadStoredSafetyUndo(storage, new Date(NOW.getTime() + HOUR))?.kind).toBe("reset");
    clearStoredSafetyUndo(storage);
    expect(loadStoredSafetyUndo(storage, NOW)).toBeNull();
    expect(parseSafetyUndo("not json", NOW)).toBeNull();
    expect(parseSafetyUndo(JSON.stringify({ version: 2 }), NOW)).toBeNull();
  });

  it("applies every card, section, week plan, kept copy, and section storage write", () => {
    const { record } = makeRecord("reset");
    const calls = {
      main: [] as Array<{ items: unknown; reset: unknown }>,
      sections: [] as LocalBackupState[],
      weekPlan: [] as PantryWeekPlan[],
      kept: [] as unknown[],
      writes: [] as Array<{ key: string; value: string | null }>,
    };
    applySafetyUndoRecord(record, {
      applyMain: (items, reset) => calls.main.push({ items, reset }),
      applySections: (sections) => calls.sections.push(sections),
      applyWeekPlan: (weekPlan) => calls.weekPlan.push(weekPlan),
      writeStorage: (key, value) => calls.writes.push({ key, value }),
      applyKeptUndos: (kept) => calls.kept.push(kept),
    });
    expect(calls.main).toHaveLength(1);
    expect(calls.main[0]?.items).toEqual(record.snapshot.items);
    expect(calls.main[0]?.reset).toEqual(record.snapshot.reset);
    expect(calls.sections).toEqual([record.snapshot.sections]);
    expect(calls.weekPlan).toEqual([record.snapshot.weekPlan]);
    expect(calls.kept).toEqual([record.keptUndos]);
    expect(calls.writes.length).toBeGreaterThanOrEqual(5);
    expect(calls.writes.some((write) => write.key.includes("focus"))).toBe(true);
    expect(JSON.stringify(calls.main[0])).toBe(JSON.stringify(calls.main[0]));
  });
});
