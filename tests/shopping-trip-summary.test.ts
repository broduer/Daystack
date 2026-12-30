import { describe, expect, it } from "vitest";
import { emptyRestockState, type ShoppingItem } from "../lib/pantry";
import {
  completeShoppingTrip,
  undoShoppingTrip,
  type PantryDataState,
} from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import {
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
  SHOPPING_TRIP_SUMMARY_TTL_MS,
  clearStoredShoppingTripSummary,
  isShoppingTripSummaryActive,
  loadStoredShoppingTripSummary,
  parseShoppingTripSummary,
  persistStoredShoppingTripSummary,
  serializeShoppingTripSummary,
  shoppingTripSummaryExpiresAt,
  shoppingTripSummaryLine,
  type ShoppingTripSummaryRecord,
} from "../lib/shopping-trip";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const MILK_EXPIRY = new Date(2026, 11, 25, 23, 59, 59).toISOString();

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: MILK_EXPIRY,
    amount: null,
    effortMins: 5,
    locationHint: "Fridge",
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
    ...overrides,
  };
}

const MILK_ROW: ShoppingItem = {
  key: "milk",
  title: "Milk",
  quantity: 1,
  unit: "L",
  group: "low",
  reasons: ["Low stock"],
};

function makeData(): PantryDataState {
  return {
    items: [makeItem()],
    restockState: emptyRestockState(),
    itemHistory: [],
    shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
  };
}

function makeIds() {
  let next = 0;
  return () => `new-${++next}`;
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

function completedRecord() {
  const outcome = completeShoppingTrip(
    makeData(),
    [{ entry: MILK_ROW, newExpiry: "2027-01-05", quantity: 2.5 }],
    NOW,
    makeIds(),
  );
  if (!outcome) throw new Error("trip did not complete");
  const record: ShoppingTripSummaryRecord = {
    summary: outcome.result,
    completedAt: NOW.toISOString(),
  };
  return { outcome, record };
}

describe("kept shopping trip summary", () => {
  it("keeps the summary and its Undo after a reload, and Undo restores the trip", () => {
    const { outcome, record } = completedRecord();
    const storage = fakeStorage();
    persistStoredShoppingTripSummary(storage, record);
    expect(storage.data.has(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBe(true);

    // A screen change or reload parses the stored summary again.
    const reloaded = loadStoredShoppingTripSummary(
      storage,
      new Date(NOW.getTime() + 60 * 60 * 1000),
    );
    expect(reloaded).not.toBeNull();
    expect(reloaded?.completedAt).toBe(NOW.toISOString());
    expect(reloaded?.summary.count).toBe(1);
    expect(reloaded?.summary.totalQuantity).toBe(2.5);
    expect(reloaded?.summary.undo.before).toEqual(outcome.result.undo.before);
    expect(reloaded?.summary.undo.after).toEqual(outcome.result.undo.after);
    expect(shoppingTripSummaryLine(reloaded!.summary)).toBe(
      "Shopping trip added 1 row to Pantry · 2.5 items total.",
    );

    // The trip already changed stock; Undo from the reloaded summary still works.
    expect(outcome.data.items.find((item) => item.id === "milk")?.quantity).toBe(3.5);
    expect(outcome.data.items.find((item) => item.id === "milk")?.expiresAt).not.toBe(MILK_EXPIRY);
    const undone = undoShoppingTrip(outcome.data, reloaded!.summary.undo);
    expect(undone.restored).toBe(true);
    const milk = undone.data.items.find((item) => item.id === "milk");
    expect(milk?.quantity).toBe(1);
    expect(milk?.expiresAt).toBe(MILK_EXPIRY);
    expect(undone.data.shoppingState.rows).toEqual({});
    expect(undone.data.itemHistory).toEqual([]);
  });

  it("clears after 24 hours and removes the expired stored value", () => {
    const { record } = completedRecord();
    const storage = fakeStorage();
    persistStoredShoppingTripSummary(storage, record);

    expect(shoppingTripSummaryExpiresAt(record)).toBe(NOW.getTime() + SHOPPING_TRIP_SUMMARY_TTL_MS);
    expect(SHOPPING_TRIP_SUMMARY_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(isShoppingTripSummaryActive(record, new Date(NOW.getTime() + 23 * 60 * 60 * 1000))).toBe(true);
    expect(
      isShoppingTripSummaryActive(
        record,
        new Date(NOW.getTime() + SHOPPING_TRIP_SUMMARY_TTL_MS - 1),
      ),
    ).toBe(true);

    const oneMsBefore = loadStoredShoppingTripSummary(
      storage,
      new Date(NOW.getTime() + SHOPPING_TRIP_SUMMARY_TTL_MS - 1),
    );
    expect(oneMsBefore).not.toBeNull();
    expect(storage.data.has(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBe(true);

    // A completion time far in the future is invalid and cannot extend the window.
    const tenMinutesEarly = new Date(NOW.getTime() - 10 * 60 * 1000);
    expect(isShoppingTripSummaryActive(record, tenMinutesEarly)).toBe(false);
    expect(parseShoppingTripSummary(serializeShoppingTripSummary(record), tenMinutesEarly)).toBeNull();
    expect(
      isShoppingTripSummaryActive(record, new Date(NOW.getTime() - 2 * 60 * 1000)),
    ).toBe(true);

    const exactExpiry = new Date(NOW.getTime() + SHOPPING_TRIP_SUMMARY_TTL_MS);
    expect(isShoppingTripSummaryActive(record, exactExpiry)).toBe(false);
    expect(parseShoppingTripSummary(serializeShoppingTripSummary(record), exactExpiry)).toBeNull();
    expect(loadStoredShoppingTripSummary(storage, exactExpiry)).toBeNull();
    expect(storage.data.has(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBe(false);
    expect(
      loadStoredShoppingTripSummary(
        storage,
        new Date(NOW.getTime() + SHOPPING_TRIP_SUMMARY_TTL_MS + 60 * 60 * 1000),
      ),
    ).toBeNull();
  });

  it("saves, clears, and rejects malformed or mismatched summaries", () => {
    const { record } = completedRecord();
    const storage = fakeStorage();
    const raw = serializeShoppingTripSummary(record);
    expect(parseShoppingTripSummary(raw, NOW)).toEqual(record);

    storage.data.set(SHOPPING_TRIP_SUMMARY_STORAGE_KEY, raw);
    persistStoredShoppingTripSummary(storage, null);
    expect(storage.data.has(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBe(false);

    storage.data.set(SHOPPING_TRIP_SUMMARY_STORAGE_KEY, raw);
    clearStoredShoppingTripSummary(storage);
    expect(storage.data.has(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBe(false);

    expect(parseShoppingTripSummary(null, NOW)).toBeNull();
    expect(parseShoppingTripSummary("not-json", NOW)).toBeNull();
    expect(
      parseShoppingTripSummary(JSON.stringify({ ...JSON.parse(raw), version: 2 }), NOW),
    ).toBeNull();
    expect(
      parseShoppingTripSummary(JSON.stringify({ ...JSON.parse(raw), completedAt: "bad" }), NOW),
    ).toBeNull();
    expect(
      parseShoppingTripSummary(
        JSON.stringify({ ...JSON.parse(raw), summary: { ...record.summary, count: 2 } }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseShoppingTripSummary(
        JSON.stringify({ ...JSON.parse(raw), summary: { ...record.summary, totalQuantity: 0 } }),
        NOW,
      ),
    ).toBeNull();

    storage.data.set(SHOPPING_TRIP_SUMMARY_STORAGE_KEY, "{broken");
    expect(loadStoredShoppingTripSummary(storage, NOW)).toBeNull();
    expect(storage.data.has(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBe(false);

    expect(loadStoredShoppingTripSummary(null, NOW)).toBeNull();
    expect(
      loadStoredShoppingTripSummary(
        {
          getItem: () => {
            throw new Error("storage blocked");
          },
          removeItem: () => undefined,
        },
        NOW,
      ),
    ).toBeNull();
  });
});
