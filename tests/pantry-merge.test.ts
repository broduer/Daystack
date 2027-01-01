import { describe, expect, it } from "vitest";
import { addDays } from "../lib/dates";
import type { ItemHistoryEntry } from "../lib/item-history";
import {
  createPantryMergeUndoRecord,
  pantryMergeUndoStore,
  pantryMergeUndoTitle,
} from "../lib/kept-action-undo";
import { keptUndoSlot, KEPT_UNDO_SLOTS } from "../lib/kept-action-slots";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  applyPantryMerge,
  findPantryDuplicateGroups,
  PANTRY_MERGE_CHANGED_ERROR,
  previewPantryMerge,
  undoPantryMerge,
  type PantryMergeChange,
  type PantryMergePreviewOk,
} from "../lib/pantry-merge";
import {
  addRestockPurchase,
  buildRestockPurchase,
  emptyRestockState,
  type RestockState,
} from "../lib/pantry";
import type { PantryDataState } from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date("2026-12-30T10:00:00.000Z");

function milk(overrides: Parameters<typeof makeScenarioItem>[1] = {}) {
  return makeScenarioItem(NOW, {
    id: "milk",
    title: "Milk",
    unit: "L",
    quantity: 1,
    expiresAt: addDays(NOW, 5).toISOString(),
    ...overrides,
  });
}

function historyEntry(overrides: Partial<ItemHistoryEntry> = {}): ItemHistoryEntry {
  return {
    id: "hist-1",
    itemId: "milk",
    itemTitle: "Milk",
    changedAt: addDays(NOW, -1).toISOString(),
    kind: "added",
    quantityAdded: 1,
    quantityBefore: 0,
    quantityAfter: 1,
    unit: "L",
    expiryBefore: null,
    expiryAfter: addDays(NOW, 5).toISOString(),
    ...overrides,
  };
}

function previewOk(items: ReturnType<typeof milk>[], ids: string[], history: ItemHistoryEntry[] = []) {
  const preview = previewPantryMerge(items, ids, NOW, history);
  if (!preview.ok) throw new Error(`Expected preview to pass: ${preview.error}`);
  return preview;
}

describe("Pantry merge preview", () => {
  it("shows the rows to combine, summed stock, earliest expiry, and history to fold without changing items", () => {
    const first = milk({ id: "milk", quantity: 1.25 });
    const second = milk({
      id: "milk-2",
      title: " milk ",
      quantity: 2.5,
      expiresAt: addDays(NOW, 2).toISOString(),
    });
    const third = milk({
      id: "milk-3",
      title: "MILK",
      quantity: 0.25,
      expiresAt: null,
    });
    const items = [first, second, third];
    const snapshot = structuredClone(items);
    const history = [
      historyEntry({ id: "h-drop", itemId: "milk-2" }),
      historyEntry({ id: "h-keep", itemId: "milk" }),
      historyEntry({ id: "h-drop-3", itemId: "milk-3" }),
    ];

    const preview = previewOk(items, ["milk-3", "milk", "milk-2"], history);

    expect(preview.survivorId).toBe("milk");
    expect(preview.title).toBe("Milk");
    expect(preview.count).toBe(3);
    expect(preview.rows.map((row) => ({ id: row.id, kept: row.kept, index: row.index }))).toEqual([
      { id: "milk", kept: true, index: 0 },
      { id: "milk-2", kept: false, index: 1 },
      { id: "milk-3", kept: false, index: 2 },
    ]);
    expect(preview.quantityBefore).toBe(4);
    expect(preview.quantityAfter).toBe(4);
    expect(preview.expiresBefore).toBe(first.expiresAt);
    expect(preview.expiresAfter).toBe(second.expiresAt);
    expect(preview.historyRowsToFold).toBe(2);
    expect(preview.survivorAfter).toEqual({ ...first, quantity: 4, expiresAt: second.expiresAt });
    expect(items).toEqual(snapshot);
  });

  it("treats missing and empty units as equal and rounds summed stock", () => {
    const first = milk({ id: "eggs", title: "Eggs", unit: null, quantity: 0.1 });
    const second = milk({ id: "eggs-2", title: "eggs", unit: "  ", quantity: 0.2 });
    const preview = previewOk([first, second], ["eggs", "eggs-2"]);
    expect(preview.quantityAfter).toBe(0.3);
    expect(preview.unit).toBeNull();
  });

  it("allows zero stock rows and rows with no expiry", () => {
    const items = [
      milk({ id: "milk", quantity: 0, expiresAt: null }),
      milk({ id: "milk-2", quantity: 0, expiresAt: null }),
    ];
    const preview = previewOk(items, ["milk", "milk-2"]);
    expect(preview.quantityAfter).toBe(0);
    expect(preview.expiresAfter).toBeNull();
  });

  it("refuses rows with different units with the exact message", () => {
    const items = [
      milk({ id: "milk", unit: "L" }),
      milk({ id: "milk-2", unit: "ml" }),
    ];
    expect(previewPantryMerge(items, ["milk", "milk-2"], NOW)).toEqual({
      ok: false,
      error: "Items with different units cannot be merged.",
    });
    const groups = findPantryDuplicateGroups(items, NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0].mergeable).toBe(false);
    expect(groups[0].preview).toBeNull();
    expect(groups[0].reason).toBe("Items with different units cannot be merged.");
  });

  it("refuses different names, inactive rows, non-Food rows, missing ids, fewer than two rows, and stock over 999", () => {
    const base = [milk(), milk({ id: "milk-2" })];
    expect(previewPantryMerge(base, ["milk"], NOW)).toEqual({
      ok: false,
      error: "Pick at least two Pantry items to merge.",
    });
    expect(previewPantryMerge(base, ["milk", "milk"], NOW)).toEqual({
      ok: false,
      error: "Pick at least two Pantry items to merge.",
    });
    expect(previewPantryMerge([milk(), milk({ id: "oat", title: "Oat milk" })], ["milk", "oat"], NOW)).toEqual({
      ok: false,
      error: "Merge items with the same name only.",
    });
    expect(previewPantryMerge([milk(), milk({ id: "milk-2", status: "done" })], ["milk", "milk-2"], NOW)).toEqual({
      ok: false,
      error: "Only active Food items can be merged.",
    });
    expect(
      previewPantryMerge(
        [milk(), milk({ id: "beans", title: "Beans", category: "Money", unit: null })],
        ["milk", "beans"],
        NOW,
      ),
    ).toEqual({ ok: false, error: "Only active Food items can be merged." });
    expect(previewPantryMerge([milk(), milk({ id: "milk-2" })], ["milk", "gone"], NOW)).toEqual({
      ok: false,
      error: "Some selected items are no longer in Pantry.",
    });
    expect(previewPantryMerge([milk({ quantity: 600 }), milk({ id: "milk-2", quantity: 400 })], ["milk", "milk-2"], NOW)).toEqual({
      ok: false,
      error: "Merged stock must be 999 or less.",
    });
  });
});

describe("Pantry merge apply and Undo", () => {
  function baseData() {
    const first = milk({ id: "milk", quantity: 1 });
    const second = milk({
      id: "milk-2",
      quantity: 2,
      expiresAt: addDays(NOW, 2).toISOString(),
      lowStockThreshold: 3,
    });
    const third = milk({ id: "bread", title: "Bread", unit: "loaf", quantity: 1 });
    const items = [first, second, third];
    const history = [
      historyEntry({ id: "h-first", itemId: "milk", itemTitle: "Milk", quantityAdded: 1 }),
      historyEntry({
        id: "h-second",
        itemId: "milk-2",
        itemTitle: "Milk",
        quantityAdded: 2,
        quantityAfter: 2,
      }),
    ];
    const purchase = buildRestockPurchase(second, NOW, "buy-2", null, 1);
    if (!purchase) throw new Error("Expected a restock purchase fixture");
    const restockState = addRestockPurchase(emptyRestockState(), purchase);
    return { items, history, purchase, data: { items, itemHistory: history, restockState } };
  }

  it("merges rows, folds history, logs new stock and expiry history, and prunes restock purchases", () => {
    const { items, data, purchase } = baseData();
    const preview = previewOk(items, ["milk", "milk-2"], data.itemHistory);
    let id = 0;
    const makeId = () => `new-${++id}`;

    const outcome = applyPantryMerge(data, preview, NOW, makeId);
    if (!outcome.ok) throw new Error(outcome.error);

    expect(outcome.data.items.map((item) => item.id)).toEqual(["milk", "bread"]);
    expect(outcome.data.items[0]).toMatchObject({
      id: "milk",
      quantity: 3,
      expiresAt: addDays(NOW, 2).toISOString(),
    });
    expect(outcome.change.survivorAfter).toEqual(outcome.data.items[0]);
    expect(outcome.change.historyEntryIds).toEqual(["new-1", "new-2"]);
    expect(outcome.data.itemHistory.slice(0, 2).map((entry) => entry.kind).sort()).toEqual([
      "expiry-change",
      "stock-edit",
    ]);
    expect(outcome.data.itemHistory.every((entry) => entry.itemId !== "milk-2")).toBe(true);
    expect(outcome.data.itemHistory.find((entry) => entry.id === "h-second")?.itemId).toBe("milk");
    expect(outcome.change.foldedHistory).toEqual([
      { id: "h-second", itemId: "milk-2", itemTitle: "Milk" },
    ]);
    expect(outcome.data.restockState.purchases).toEqual([]);
    expect(outcome.change.removedPurchases).toEqual([purchase]);
    expect(outcome.change.removed).toHaveLength(1);
    expect(outcome.change.removed[0].index).toBe(1);
  });

  it("undoes as one copy by restoring order, stock, history, and pruned purchases", () => {
    const { items, data, purchase } = baseData();
    const snapshot = structuredClone(data);
    const preview = previewOk(items, ["milk", "milk-2"], data.itemHistory);
    let id = 0;
    const outcome = applyPantryMerge(data, preview, NOW, () => `new-${++id}`);
    if (!outcome.ok) throw new Error(outcome.error);

    const restored = undoPantryMerge(outcome.data, outcome.change, NOW);
    expect(restored.items).toEqual([
      { ...items[0] },
      { ...items[1] },
      { ...items[2] },
    ]);
    expect(restored.items.map((item) => item.id)).toEqual(["milk", "milk-2", "bread"]);
    expect(restored.itemHistory.some((entry) => entry.id.startsWith("new-"))).toBe(false);
    expect(restored.itemHistory.find((entry) => entry.id === "h-second")?.itemId).toBe("milk-2");
    expect(restored.restockState.purchases).toEqual([purchase]);
    const byId = (left: ItemHistoryEntry, right: ItemHistoryEntry) => left.id.localeCompare(right.id);
    expect([...restored.itemHistory].sort(byId)).toEqual([...snapshot.itemHistory].sort(byId));
  });

  it("rechecks same-name, same-unit, and result invariants at the write boundary", () => {
    const litre = milk({ id: "milk", unit: "L", quantity: 1 });
    const millilitre = milk({ id: "milk-2", title: "Milk", unit: "ml", quantity: 250 });
    const data = { items: [litre, millilitre], itemHistory: [], restockState: emptyRestockState() };
    const forged: PantryMergePreviewOk = {
      ok: true,
      survivorId: "milk",
      title: "Milk",
      unit: "L",
      count: 2,
      rows: [],
      quantityBefore: 251,
      quantityAfter: 251,
      expiresBefore: litre.expiresAt,
      expiresAfter: litre.expiresAt,
      historyRowsToFold: 0,
      survivorBefore: litre,
      survivorAfter: { ...litre, quantity: 251 },
      removed: [{ item: millilitre, index: 1 }],
      sources: [
        { item: litre, index: 0 },
        { item: millilitre, index: 1 },
      ],
    };
    expect(applyPantryMerge(data, forged, NOW, () => "x")).toEqual({
      ok: false,
      error: "Items with different units cannot be merged.",
    });

    const first = milk({ id: "milk", quantity: 1 });
    const second = milk({ id: "milk-2", quantity: 2 });
    const valid = previewOk([first, second], ["milk", "milk-2"]);
    const wrongResult = { ...valid, survivorAfter: { ...valid.survivorAfter, quantity: 99 } };
    expect(applyPantryMerge({ ...data, items: [first, second] }, wrongResult, NOW, () => "x")).toEqual({
      ok: false,
      error: PANTRY_MERGE_CHANGED_ERROR,
    });
  });

  it("refuses a stale preview without changing data", () => {
    const { items, data } = baseData();
    const preview = previewOk(items, ["milk", "milk-2"], data.itemHistory);
    const changed = {
      ...data,
      items: data.items.map((item) => (item.id === "milk" ? { ...item, quantity: 5 } : item)),
    };
    const before = structuredClone(changed);
    expect(applyPantryMerge(changed, preview, NOW, () => "x")).toEqual({
      ok: false,
      error: PANTRY_MERGE_CHANGED_ERROR,
    });
    expect(changed).toEqual(before);

    const moved = { ...data, items: [data.items[1], data.items[0], data.items[2]] };
    expect(applyPantryMerge(moved, preview, NOW, () => "x")).toEqual({
      ok: false,
      error: PANTRY_MERGE_CHANGED_ERROR,
    });
  });

  it("merges three rows in one copy and restores all three at their old indexes", () => {
    const rows = [
      milk({ id: "milk-a", quantity: 1, expiresAt: addDays(NOW, 8).toISOString() }),
      milk({ id: "milk-b", quantity: 2, expiresAt: addDays(NOW, 4).toISOString() }),
      milk({ id: "milk-c", quantity: 3, expiresAt: addDays(NOW, 6).toISOString() }),
    ];
    const data = { items: rows, itemHistory: [], restockState: emptyRestockState() };
    const preview = previewOk(rows, ["milk-a", "milk-b", "milk-c"]);
    expect(preview.expiresAfter).toBe(addDays(NOW, 4).toISOString());
    const outcome = applyPantryMerge(data, preview, NOW, () => "h");
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.data.items).toHaveLength(1);
    expect(outcome.data.items[0].quantity).toBe(6);
    const restored = undoPantryMerge(outcome.data, outcome.change, NOW);
    expect(restored.items).toEqual(rows);
  });

  it("handles a zero-change merge with no new history rows", () => {
    const rows = [
      milk({ id: "milk", quantity: 0, expiresAt: null }),
      milk({ id: "milk-2", quantity: 0, expiresAt: null }),
    ];
    const data = { items: rows, itemHistory: [], restockState: emptyRestockState() };
    const preview = previewOk(rows, ["milk", "milk-2"]);
    const outcome = applyPantryMerge(data, preview, NOW, () => "unused");
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.change.historyEntryIds).toEqual([]);
    expect(undoPantryMerge(outcome.data, outcome.change, NOW).items).toEqual(rows);
  });

  it("undo does nothing when another row with a removed id exists", () => {
    const { items, data } = baseData();
    const preview = previewOk(items, ["milk", "milk-2"], data.itemHistory);
    const outcome = applyPantryMerge(data, preview, NOW, () => "h");
    if (!outcome.ok) throw new Error(outcome.error);
    const tampered = { ...outcome.data, items: [...outcome.data.items, items[1]] };
    expect(undoPantryMerge(tampered, outcome.change, NOW)).toBe(tampered);
  });
});

describe("Pantry duplicate groups", () => {
  it("groups active Food rows by folded name, sorts groups, and ignores single rows", () => {
    const items = [
      milk({ id: "milk-b", title: "milk", quantity: 1 }),
      milk({ id: "milk-a", title: "Milk", quantity: 2 }),
      milk({ id: "bread-1", title: "Bread", unit: "loaf" }),
      milk({ id: "bread-2", title: "BREAD", unit: "slice" }),
      milk({ id: "oat", title: "Oat milk" }),
      milk({ id: "done-milk", title: "Milk", status: "done" }),
      milk({ id: "beans", title: "Beans", category: "Money", unit: null }),
      milk({ id: "beans-2", title: "Beans", category: "Money", unit: null }),
    ];
    const groups = findPantryDuplicateGroups(items, NOW);
    expect(groups.map((group) => group.title)).toEqual(["Bread", "milk"]);
    expect(groups[0].mergeable).toBe(false);
    expect(groups[0].reason).toBe("Items with different units cannot be merged.");
    expect(groups[1].mergeable).toBe(true);
    expect(groups[1].preview?.quantityAfter).toBe(3);
    expect(groups[1].ids).toEqual(["milk-b", "milk-a"]);
  });
});

describe("Pantry merge kept Undo copy", () => {
  function mergedChange(): { change: PantryMergeChange; data: PantryDataState; rows: ReturnType<typeof milk>[] } {
    const first = milk({ id: "milk", quantity: 1 });
    const second = milk({ id: "milk-2", quantity: 2 });
    const items = [first, second];
    const data: PantryDataState = {
      items,
      itemHistory: [],
      restockState: emptyRestockState() as RestockState,
      shoppingState: emptyShoppingState(),
      shoppingExtras: emptyShoppingExtras(),
    };
    const preview = previewOk(items, ["milk", "milk-2"]);
    const outcome = applyPantryMerge(data, preview, NOW, () => "h");
    if (!outcome.ok) throw new Error(outcome.error);
    return { change: outcome.change, data: outcome.data, rows: items };
  }

  it("keeps every earlier slot and adds the Pantry merge slot", () => {
    expect(KEPT_UNDO_SLOTS.map((slot) => slot.id)).toEqual([
      "reviewLog",
      "reminderHistory",
      "focusHistory",
      "itemHistoryClear",
      "shoppingTripArchive",
      "deletedItem",
      "restock",
      "shoppingRow",
      "cardEdit",
      "repeat",
      "cardComplete",
      "cardSplit",
      "cardSnooze",
      "pantryAdd",
      "bulkCards",
      "reviewBulkMove",
      "shoppingExtra",
      "bulkPantry",
      "pantryMerge",
      "cardMerge",
      "pantryWeekPlan",
      "shoppingOrder",
      "itemHistoryRestore",
    ]);
    expect(KEPT_UNDO_SLOTS).toHaveLength(23);
    expect(KEPT_UNDO_KEYS.pantryMerge).toBe("daystack:pantry-merge-undo:v1");
    expect(keptUndoSlot("bulkPantry").key).toBe("daystack:bulk-pantry-undo:v1");
    const bulk = keptUndoSlot("bulkPantry");
    if (bulk.kind !== "action") throw new Error("Expected an action slot");
    expect(
      bulk.copy({
        savedAt: NOW.toISOString(),
        title: "Milk",
        payload: {
          entries: [
            {
              id: "milk",
              title: "Milk",
              before: { quantity: 1, expiresAt: null },
              after: { quantity: 2, expiresAt: null },
            },
          ],
        },
      }),
    ).toMatchObject({
      failureTitle: "Could not undo bulk Pantry edit",
      failureChanged: "Pantry stock or expiry changed after the bulk edit.",
    });
  });

  it("uses the same counted copy wording for notices, Recovery, and refusal", () => {
    const { change } = mergedChange();
    const payload = { change };
    const record = createPantryMergeUndoRecord(payload, NOW);
    expect(record.savedAt).toBe(NOW.toISOString());
    expect(record.title).toBe("Pantry merge (2 items)");
    expect(pantryMergeUndoTitle(payload)).toBe("Pantry merge (2 items)");
    const slot = keptUndoSlot("pantryMerge");
    expect(slot.key).toBe(KEPT_UNDO_KEYS.pantryMerge);
    expect(slot.recovery(record)).toEqual({
      label: "Pantry merge (2 items)",
      restores: "2 Pantry items split back into separate rows",
    });
    expect(slot.copy(record)).toEqual({
      command: "Pantry merge (2 items)",
      notice: {
        message: "Pantry merge (2 items) is kept for Undo for 24 hours.",
        actionLabel: "Undo merge",
      },
      success: {
        title: "Pantry merge undone",
        description: "The merged Pantry items are back as separate rows.",
        tone: "success",
      },
      failureTitle: "Could not undo Pantry merge",
      failureChanged: "Pantry items changed after the merge.",
    });
  });

  it("round-trips a stored copy and refuses malformed payloads", () => {
    const { change, rows } = mergedChange();
    const record = createPantryMergeUndoRecord({ change }, NOW);
    const stored = pantryMergeUndoStore.serialize(record);
    expect(pantryMergeUndoStore.parse(stored, NOW)).toEqual(record);

    expect(
      pantryMergeUndoStore.parse(
        JSON.stringify({ version: 1, savedAt: record.savedAt, title: "x", payload: {} }),
        NOW,
      ),
    ).toBeNull();
    expect(
      pantryMergeUndoStore.parse(
        JSON.stringify({
          version: 1,
          savedAt: record.savedAt,
          title: record.title,
          payload: { change: { ...change, survivorId: "other" } },
        }),
        NOW,
      ),
    ).toBeNull();
    expect(
      pantryMergeUndoStore.parse(
        JSON.stringify({
          version: 1,
          savedAt: record.savedAt,
          title: record.title,
          payload: { change: { ...change, removed: [] } },
        }),
        NOW,
      ),
    ).toBeNull();
    expect(
      pantryMergeUndoStore.parse(
        JSON.stringify({
          version: 1,
          savedAt: record.savedAt,
          title: record.title,
          payload: {
            change: { ...change, removed: [change.removed[0], change.removed[0]] },
          },
        }),
        NOW,
      ),
    ).toBeNull();

    const slot = keptUndoSlot("pantryMerge");
    if (slot.kind !== "action") throw new Error("Expected an action slot");
    const applied = slot.apply(mergedChange().data, record.payload, NOW);
    expect(applied).not.toBeNull();
    expect(applied && applied.items.map((item) => item.id)).toEqual(["milk", "milk-2"]);
    expect(applied?.items).toEqual(rows);
  });

  it("refuses Undo when the merged row changed after the merge", () => {
    const { change, data, rows } = mergedChange();
    const slot = keptUndoSlot("pantryMerge");
    if (slot.kind !== "action") throw new Error("Expected an action slot");
    const changed = {
      ...data,
      items: data.items.map((item) => ({ ...item, quantity: item.quantity + 1 })),
    };
    expect(slot.apply(changed, { change }, NOW)).toBeNull();
    expect(
      slot.apply({ ...data, items: [...data.items, { ...rows[1], id: "milk-2" }] }, { change }, NOW),
    ).toBeNull();
  });
});
