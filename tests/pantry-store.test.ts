import { describe, expect, it, vi } from "vitest";
import { addDays } from "../lib/dates";
import { emptyRestockState, normalizeRestockState, type RestockState } from "../lib/pantry";
import { normalizeShoppingState, type ShoppingState } from "../lib/shopping";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import type { ItemHistoryEntry } from "../lib/item-history";
import {
  ITEM_HISTORY_STORAGE_KEY,
  RESTOCK_STATE_STORAGE_KEY,
  SHOPPING_STATE_STORAGE_KEY,
} from "../lib/pantry-store";
import {
  createPantryStore,
  loadPantrySections,
  pantrySectionStorageKey,
  pantrySectionSyncEvent,
  resolvePantryBackupSections,
  serializePantrySection,
  type PantryStoredSections,
} from "../lib/pantry-store";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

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

const RESTOCK: RestockState = normalizeRestockState({
  hiddenUntil: { spinach: addDays(NOW, 2).toISOString() },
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

const SHOPPING: ShoppingState = normalizeShoppingState({
  rows: {
    milk: { quantity: 1, expiresAt: null, notFoundAt: NOW.toISOString() },
  },
});

const SECTIONS: PantryStoredSections = {
  itemHistory: HISTORY,
  restockState: RESTOCK,
  shoppingState: SHOPPING,
  shoppingExtras: { extras: [] },
};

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

describe("Pantry store module", () => {
  it("maps storage keys, reads valid sections, and falls back safely for bad data", () => {
    expect(pantrySectionStorageKey("itemHistory")).toBe(ITEM_HISTORY_STORAGE_KEY);
    expect(pantrySectionStorageKey("restockState")).toBe(RESTOCK_STATE_STORAGE_KEY);
    expect(pantrySectionStorageKey("shoppingState")).toBe(SHOPPING_STATE_STORAGE_KEY);

    const storage = fakeStorage({
      [ITEM_HISTORY_STORAGE_KEY]: serializePantrySection("itemHistory", HISTORY),
      [RESTOCK_STATE_STORAGE_KEY]: serializePantrySection("restockState", RESTOCK),
      [SHOPPING_STATE_STORAGE_KEY]: serializePantrySection("shoppingState", SHOPPING),
    });
    expect(loadPantrySections((key) => storage.getItem(key))).toEqual(SECTIONS);

    const broken = fakeStorage({
      [ITEM_HISTORY_STORAGE_KEY]: "{broken",
      [RESTOCK_STATE_STORAGE_KEY]: "{broken",
      [SHOPPING_STATE_STORAGE_KEY]: "{broken",
    });
    expect(loadPantrySections((key) => broken.getItem(key))).toEqual({
      itemHistory: [],
      restockState: emptyRestockState(),
      shoppingState: { rows: {} },
      shoppingExtras: { extras: [] },
    });
    expect(
      loadPantrySections(() => {
        throw new Error("storage blocked");
      }),
    ).toEqual({
      itemHistory: [],
      restockState: emptyRestockState(),
      shoppingState: { rows: {} },
      shoppingExtras: { extras: [] },
    });
  });

  it("hydrates once, saves every changed section, and notifies subscribers", () => {
    const storage = fakeStorage();
    const store = createPantryStore({ storage });
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });

    expect(store.getSnapshot().hydrated).toBe(false);
    const hydrated = store.hydrate();
    expect(hydrated.hydrated).toBe(true);
    expect(calls).toBe(1);
    expect(storage.data.size).toBe(0);

    // Hydrate is idempotent and does not rewrite unchanged data.
    expect(store.hydrate()).toBe(hydrated);
    expect(calls).toBe(1);

    expect(store.setSections({ restockState: RESTOCK })).toBe(true);
    expect(calls).toBe(2);
    expect(JSON.parse(storage.data.get(RESTOCK_STATE_STORAGE_KEY) ?? "null")).toMatchObject({
      version: 1,
      purchases: RESTOCK.purchases,
    });
    expect(storage.data.has(ITEM_HISTORY_STORAGE_KEY)).toBe(false);
    expect(storage.data.has(SHOPPING_STATE_STORAGE_KEY)).toBe(false);

    expect(store.setSections({ restockState: store.getSnapshot().restockState })).toBe(false);
    expect(calls).toBe(2);

    store.setSections({ itemHistory: HISTORY, shoppingState: SHOPPING });
    expect(calls).toBe(3);
    expect(storage.data.has(ITEM_HISTORY_STORAGE_KEY)).toBe(true);
    expect(storage.data.has(SHOPPING_STATE_STORAGE_KEY)).toBe(true);

    unsubscribe();
    store.setSections({ restockState: emptyRestockState() });
    expect(calls).toBe(3);
  });

  it("follows cross-tab storage events for the three Pantry keys only", () => {
    const storage = fakeStorage();
    const store = createPantryStore({ storage });
    store.hydrate();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    expect(pantrySectionSyncEvent("daystack:other", "value")).toBeNull();
    expect(store.syncFromStorageEvent("daystack:other", "value")).toBeNull();
    expect(calls).toBe(0);

    expect(
      store.syncFromStorageEvent(
        RESTOCK_STATE_STORAGE_KEY,
        serializePantrySection("restockState", RESTOCK),
      ),
    ).toBe("restockState");
    expect(store.getSnapshot().restockState).toEqual(RESTOCK);
    expect(calls).toBe(1);

    expect(
      store.syncFromStorageEvent(
        ITEM_HISTORY_STORAGE_KEY,
        serializePantrySection("itemHistory", HISTORY),
      ),
    ).toBe("itemHistory");
    expect(store.getSnapshot().itemHistory).toEqual(HISTORY);

    expect(
      store.syncFromStorageEvent(
        SHOPPING_STATE_STORAGE_KEY,
        serializePantrySection("shoppingState", SHOPPING),
      ),
    ).toBe("shoppingState");
    expect(store.getSnapshot().shoppingState).toEqual(SHOPPING);

    expect(store.syncFromStorageEvent(SHOPPING_STATE_STORAGE_KEY, null)).toBe("shoppingState");
    expect(store.getSnapshot().shoppingState).toEqual({ rows: {} });
  });

  it("resolves import choices for one section and keeps missing sections from older files", () => {
    const parsed = parseBackup(
      serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, {
        itemHistory: HISTORY,
        restockState: RESTOCK,
        shoppingState: SHOPPING,
      }),
      NOW,
    )!;
    const local: PantryStoredSections = {
      itemHistory: [{ ...HISTORY[0], id: "local-history", itemTitle: "Local oats" }],
      restockState: emptyRestockState(),
      shoppingState: { rows: {} },
      shoppingExtras: { extras: [] },
    };

    const choices = resolvePantryBackupSections(parsed, local, {
      itemHistory: "replace",
      restockState: "keep",
      shoppingState: "keep",
    });
    expect(choices.statuses).toEqual({
      itemHistory: "replaced",
      restockState: "kept",
      shoppingState: "kept",
      shoppingExtras: "replaced",
    });
    expect(choices.sections.itemHistory).toEqual(HISTORY);
    expect(choices.sections.restockState).toBe(local.restockState);
    expect(choices.sections.shoppingState).toBe(local.shoppingState);

    const oldParsed = parseBackup(
      JSON.stringify({ version: 1, items: [], reset: emptyReset(NOW) }),
      NOW,
    )!;
    const old = resolvePantryBackupSections(oldParsed, local, {
      itemHistory: "replace",
      restockState: "replace",
      shoppingState: "replace",
    });
    expect(old.statuses).toEqual({
      itemHistory: "absent",
      restockState: "absent",
      shoppingState: "absent",
      shoppingExtras: "absent",
    });
    expect(old.sections).toEqual(local);
  });

  it("imports backup sections through the store and persists only replaced sections", () => {
    const storage = fakeStorage({
      [RESTOCK_STATE_STORAGE_KEY]: serializePantrySection("restockState", emptyRestockState()),
      [SHOPPING_STATE_STORAGE_KEY]: serializePantrySection("shoppingState", { rows: {} }),
      [ITEM_HISTORY_STORAGE_KEY]: serializePantrySection("itemHistory", []),
    });
    const store = createPantryStore({ storage });
    store.hydrate();
    const parsed = parseBackup(
      serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, {
        itemHistory: HISTORY,
        restockState: RESTOCK,
        shoppingState: SHOPPING,
      }),
      NOW,
    )!;

    const result = store.importBackup(parsed, {
      itemHistory: "replace",
      restockState: "keep",
      shoppingState: "replace",
    });
    expect(result.statuses).toEqual({
      itemHistory: "replaced",
      restockState: "kept",
      shoppingState: "replaced",
      shoppingExtras: "replaced",
    });
    expect(store.getSnapshot().itemHistory).toEqual(HISTORY);
    expect(store.getSnapshot().restockState).toEqual(emptyRestockState());
    expect(store.getSnapshot().shoppingState).toEqual(SHOPPING);
    expect(JSON.parse(storage.data.get(RESTOCK_STATE_STORAGE_KEY) ?? "null").purchases).toEqual([]);
    expect(JSON.parse(storage.data.get(ITEM_HISTORY_STORAGE_KEY) ?? "null").entries).toHaveLength(1);
  });

  it("clears local Pantry data, keeps item history on request, and stays usable if saving fails", () => {
    const storage = fakeStorage({
      [ITEM_HISTORY_STORAGE_KEY]: serializePantrySection("itemHistory", HISTORY),
      [RESTOCK_STATE_STORAGE_KEY]: serializePantrySection("restockState", RESTOCK),
      [SHOPPING_STATE_STORAGE_KEY]: serializePantrySection("shoppingState", SHOPPING),
    });
    const store = createPantryStore({ storage });
    store.hydrate();

    store.clearLocal({ keepItemHistory: true });
    expect(store.getSnapshot().itemHistory).toEqual(HISTORY);
    expect(store.getSnapshot().restockState).toEqual(emptyRestockState());
    expect(store.getSnapshot().shoppingState).toEqual({ rows: {} });
    expect(JSON.parse(storage.data.get(ITEM_HISTORY_STORAGE_KEY) ?? "null").entries).toHaveLength(1);

    store.clearLocal();
    expect(store.getSnapshot().itemHistory).toEqual([]);
    expect(JSON.parse(storage.data.get(ITEM_HISTORY_STORAGE_KEY) ?? "null").entries).toEqual([]);

    const warn = vi.fn();
    const failing = createPantryStore({
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("quota full");
        },
      },
      warn,
    });
    failing.hydrate();
    expect(failing.setSections({ restockState: RESTOCK })).toBe(true);
    expect(failing.getSnapshot().restockState).toEqual(RESTOCK);
    expect(warn).toHaveBeenCalledWith("[daystack] Could not save restock cards.", expect.any(Error));
  });
});
