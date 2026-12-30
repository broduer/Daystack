import { describe, expect, it } from "vitest";
import { keptUndoSlot } from "../lib/kept-action-slots";
import { emptyRestockState } from "../lib/pantry";
import {
  bulkEditPantryItems,
  undoBulkPantryChanges,
  type PantryDataState,
} from "../lib/pantry-actions";
import {
  applyBulkPantryChanges,
  validateBulkPantryEdit,
  type BulkPantryChange,
} from "../lib/pantry-bulk";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function makeItems() {
  return [
    makeScenarioItem(NOW, {
      id: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      expiresAt: new Date(2026, 11, 25, 23, 59, 59, 999).toISOString(),
    }),
    makeScenarioItem(NOW, {
      id: "pasta",
      title: "Pasta",
      quantity: 2,
      unit: "box",
      expiresAt: new Date(2026, 11, 28, 23, 59, 59, 999).toISOString(),
    }),
    makeScenarioItem(NOW, {
      id: "bread",
      title: "Bread",
      quantity: 1,
      unit: "loaf",
      expiresAt: null,
    }),
  ];
}

function makeData(items = makeItems()): PantryDataState {
  return {
    items,
    restockState: emptyRestockState(),
    itemHistory: [],
    shoppingState: emptyShoppingState(),
    shoppingExtras: emptyShoppingExtras(),
  };
}

const EXPIRY = "2027-01-05";

function expectedChanges(): BulkPantryChange[] {
  const items = makeItems();
  return [
    {
      id: "milk",
      title: "Milk",
      before: { quantity: 1, expiresAt: items[0].expiresAt ?? null },
      after: { quantity: 4, expiresAt: new Date(2027, 0, 5, 23, 59, 59, 999).toISOString() },
    },
    {
      id: "pasta",
      title: "Pasta",
      before: { quantity: 2, expiresAt: items[1].expiresAt ?? null },
      after: { quantity: 4, expiresAt: new Date(2027, 0, 5, 23, 59, 59, 999).toISOString() },
    },
  ];
}

describe("bulk Pantry stock and expiry edits", () => {
  it("validates every selected item and field before applying anything", () => {
    const items = makeItems();
    expect(validateBulkPantryEdit(items, { ids: [], stock: "3" }, NOW)).toEqual({
      ok: false,
      errors: ["Select at least one Pantry item."],
    });
    expect(validateBulkPantryEdit(items, { ids: ["missing"], stock: "3" }, NOW).ok).toBe(false);
    expect(validateBulkPantryEdit(items, { ids: ["milk"] }, NOW)).toEqual({
      ok: false,
      errors: ["Enter a stock amount or expiry date."],
    });
    for (const bad of ["-1", "abc", "1000", "3.456"]) {
      expect(validateBulkPantryEdit(items, { ids: ["milk"], stock: bad }, NOW)).toEqual({
        ok: false,
        errors: ["Stock must be a number from 0 to 999."],
      });
    }
    expect(
      validateBulkPantryEdit(items, { ids: ["milk"], expiry: "2026-02-31" }, NOW),
    ).toEqual({
      ok: false,
      errors: ["Expiry must be a valid date."],
    });
    // An inactive or non-Food item rejects the whole edit.
    const withDone = [
      ...items,
      makeScenarioItem(NOW, { id: "old", title: "Old milk", status: "done" }),
    ];
    expect(validateBulkPantryEdit(withDone, { ids: ["milk", "old"], stock: "3" }, NOW)).toEqual({
      ok: false,
      errors: ["Some selected items are no longer active Food items."],
    });
    // Several field errors are reported together.
    const bothBad = validateBulkPantryEdit(
      items,
      { ids: ["milk"], stock: "nope", expiry: "bad" },
      NOW,
    );
    expect(bothBad.ok).toBe(false);
    if (!bothBad.ok) expect(bothBad.errors).toHaveLength(2);
    expect(
      validateBulkPantryEdit(items, { ids: ["milk"], stock: "1", expiry: "2026-12-25" }, NOW),
    ).toEqual({ ok: false, errors: ["No selected items need this change."] });
  });

  it("applies stock and expiry edits to many rows and undo puts each value back", () => {
    const data = makeData();
    const outcome = bulkEditPantryItems(
      data,
      { ids: ["milk", "pasta"], stock: "4", expiry: EXPIRY },
      NOW,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.changes).toMatchObject(expectedChanges());
    for (const change of outcome.changes) {
      expect(change.historyEntryIds).toHaveLength(2);
      expect(change.removedPurchases).toEqual([]);
    }
    expect(outcome.data.itemHistory.map((entry) => entry.kind).sort()).toEqual([
      "expiry-change",
      "expiry-change",
      "stock-edit",
      "stock-edit",
    ]);
    const milk = outcome.data.items.find((item) => item.id === "milk")!;
    const pasta = outcome.data.items.find((item) => item.id === "pasta")!;
    const bread = outcome.data.items.find((item) => item.id === "bread")!;
    expect(milk.quantity).toBe(4);
    expect(milk.expiresAt).toBe(new Date(2027, 0, 5, 23, 59, 59, 999).toISOString());
    expect(pasta.quantity).toBe(4);
    expect(pasta.expiresAt).toBe(new Date(2027, 0, 5, 23, 59, 59, 999).toISOString());
    // Unselected items are untouched.
    expect(bread.quantity).toBe(1);
    expect(bread.expiresAt).toBeNull();

    const undone = undoBulkPantryChanges(outcome.data, outcome.changes, NOW);
    expect(undone.items.map((item) => item.quantity)).toEqual([1, 2, 1]);
    expect(undone.items[0].expiresAt).toBe(data.items[0].expiresAt);
    expect(undone.items[1].expiresAt).toBe(data.items[1].expiresAt);
    expect(undone.itemHistory).toEqual([]);

    // A bulk stock change prunes a stale restock purchase, and Undo puts it back.
    const purchase = {
      id: "buy-milk",
      itemId: "milk",
      title: "Milk",
      quantity: 2,
      unit: "L",
      newExpiry: "2027-01-05",
      stockAtPurchase: 1,
      createdAt: NOW.toISOString(),
    };
    const withPurchase: PantryDataState = {
      ...data,
      restockState: { hiddenUntil: {}, purchases: [purchase] },
    };
    const raised = bulkEditPantryItems(withPurchase, { ids: ["milk"], stock: "4" }, NOW);
    expect(raised.ok).toBe(true);
    if (!raised.ok) return;
    expect(raised.data.restockState.purchases).toEqual([]);
    expect(raised.changes[0].removedPurchases).toEqual([purchase]);
    const lowered = undoBulkPantryChanges(raised.data, raised.changes, NOW);
    expect(lowered.items[0].quantity).toBe(1);
    expect(lowered.restockState.purchases).toEqual([purchase]);
    expect(lowered.itemHistory).toEqual([]);

    // Clearing expiry works on its own and validates stock-free edits.
    const cleared = validateBulkPantryEdit(
      makeItems(),
      { ids: ["milk", "bread"], clearExpiry: true },
      NOW,
    );
    expect(cleared.ok).toBe(true);
    if (cleared.ok) expect(cleared.changes).toHaveLength(1);
    const appliedClear = applyBulkPantryChanges(makeData(), cleared.ok ? cleared.changes : []);
    expect(appliedClear.items[0].expiresAt).toBeNull();
    expect(appliedClear.items[2].expiresAt).toBeNull();
  });

  it("keeps one counted Undo copy and refuses with a clear reason after later changes", () => {
    const data = makeData();
    const outcome = bulkEditPantryItems(
      data,
      { ids: ["milk", "pasta"], stock: "4", expiry: EXPIRY },
      NOW,
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const slot = keptUndoSlot("bulkPantry");
    if (slot.kind !== "action") throw new Error("expected an action slot");
    const payload = { entries: outcome.changes };
    const record = slot.buildRecord(payload, undefined, NOW, outcome.data);
    expect(record.title).toBe("Bulk Pantry edit (2 items)");
    expect(slot.recovery(record)).toEqual({
      label: "Bulk Pantry edit (2 items)",
      restores: "2 Pantry items stock and expiry",
    });
    expect(slot.copy(record)).toMatchObject({
      command: "Bulk Pantry edit (2 items)",
      notice: {
        message: "Bulk Pantry edit (2 items) is kept for Undo for 24 hours.",
        actionLabel: "Undo bulk edit",
      },
      failureTitle: "Could not undo bulk Pantry edit",
      failureChanged: "Pantry stock or expiry changed after the bulk edit.",
    });

    const applied = slot.apply(outcome.data, payload, NOW);
    expect(typeof applied === "object" && applied !== null ? applied.items.map((item) => item.quantity) : null).toEqual([1, 2, 1]);
    expect(typeof applied === "object" && applied !== null ? applied.items[0].expiresAt : null).toBe(data.items[0].expiresAt);

    // If one selected item changes later, Undo shrinks to the rows it can still restore.
    const oneChanged = {
      ...outcome.data,
      items: outcome.data.items.map((item) =>
        item.id === "milk" ? { ...item, quantity: 9 } : item,
      ),
    };
    const partial = slot.apply(oneChanged, payload, NOW);
    expect(typeof partial === "object" && partial !== null ? partial.items.map((item) => item.quantity) : null).toEqual([9, 2, 1]);
    // If every selected item changed, Undo refuses and leaves data alone.
    const allChanged = {
      ...outcome.data,
      items: outcome.data.items.map((item) =>
        item.id === "milk" || item.id === "pasta" ? { ...item, quantity: 9 } : item,
      ),
    };
    expect(slot.apply(allChanged, payload, NOW)).toBeNull();
    if (slot.pruneRecord) {
      const pruned = slot.pruneRecord(record, allChanged) as { title: string; payload: { entries: unknown[] } };
      // Nothing usable left: keep the stored record so a later refusal can explain the change.
      expect(pruned.payload.entries).toHaveLength(2);
      const half = slot.pruneRecord(record, oneChanged) as { title: string; payload: { entries: unknown[] } };
      expect(half.title).toBe("Bulk Pantry edit (1 item)");
      expect(half.payload.entries).toHaveLength(1);
    }
  });
});
