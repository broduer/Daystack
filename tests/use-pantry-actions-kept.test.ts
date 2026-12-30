import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useKeptPantryUndos } from "../components/use-kept-pantry-undos";
import { usePantryActions } from "../components/use-pantry-actions";
import { buildShoppingRows, emptyShoppingState } from "../lib/shopping";
import { emptyRestockState } from "../lib/pantry";
import type { PantryStoredSections } from "../lib/pantry-store";
import { emptyReset, type PersistedState } from "../lib/storage";
import type { Item } from "../lib/types";

const NOW = new Date();

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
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

describe("Pantry domain hooks and kept action Undo", () => {
  it("records and undoes delete, restock, and shopping row changes through the split hooks", () => {
    const stateRef: { current: PersistedState } = {
      current: {
        items: [
          makeItem(),
          makeItem({ id: "pasta", title: "Pasta", quantity: 0, unit: "box", lowStockThreshold: 2 }),
        ],
        reset: emptyReset(NOW),
      },
    };
    let sections: PantryStoredSections = {
      restockState: emptyRestockState(),
      itemHistory: [],
      shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
    };
    const commit = (next: PersistedState) => {
      stateRef.current = next;
    };
    const getPantrySections = () => sections;
    const setPantrySections = (next: Partial<PantryStoredSections>) => {
      sections = { ...sections, ...next };
    };
    const captured: {
      kept: ReturnType<typeof useKeptPantryUndos> | null;
      actions: ReturnType<typeof usePantryActions> | null;
    } = { kept: null, actions: null };

    function Probe() {
      const options = { stateRef, commit, getPantrySections, setPantrySections };
      const kept = useKeptPantryUndos(options);
      const actions = usePantryActions({ ...options, keptUndo: kept.recorder });
      captured.kept = kept;
      captured.actions = actions;
      return React.createElement("p", null, `${Object.keys(actions).length}:${typeof kept.undoKeptAction}`);
    }

    const html = renderToStaticMarkup(React.createElement(Probe));
    expect(html).toContain("37:function");
    const kept = captured.kept;
    const actions = captured.actions;
    if (!kept || !actions) throw new Error("hooks did not render");

    // Delete and undo restores the card and removes its Deleted history row.
    expect(actions.deleteItem("milk")).toBe(true);
    expect(stateRef.current.items.map((item) => item.id)).toEqual(["pasta"]);
    expect(sections.itemHistory.some((entry) => entry.kind === "deleted")).toBe(true);
    expect(kept.undoKeptAction("deletedItem")).toBe(true);
    expect(stateRef.current.items.map((item) => item.id)).toEqual(["milk", "pasta"]);
    expect(sections.itemHistory).toEqual([]);
    expect(kept.undoKeptAction("deletedItem")).toBe(false);

    // Restock buy and undo removes the purchase again.
    const purchase = actions.buyRestock("milk", "2027-01-05");
    expect(purchase).not.toBeNull();
    expect(sections.restockState.purchases).toHaveLength(1);
    expect(kept.undoKeptAction("restock")).toBe(true);
    expect(sections.restockState.purchases).toHaveLength(0);

    // Restock completion and undo restores stock, expiry, and the purchase row.
    const boughtAgain = actions.buyRestock("milk", "2027-01-05");
    expect(boughtAgain).not.toBeNull();
    const completed = actions.completeRestockPurchase(boughtAgain!.id);
    expect(completed).not.toBeNull();
    expect(stateRef.current.items[0].quantity).toBe(2);
    expect(kept.undoKeptAction("restock")).toBe(true);
    expect(stateRef.current.items[0].quantity).toBe(1);
    expect(sections.restockState.purchases).toHaveLength(1);
    // Clear the restock copy so the shopping row check below starts clean.
    kept.recorder.record("restock", { kind: "buy", purchaseId: "already-gone", itemId: "missing" }, "Milk");
    expect(kept.undoKeptAction("restock")).toBe(false);

    // Shopping row Got it and undo brings the row back.
    const row = buildShoppingRows(
      stateRef.current.items,
      NOW,
      sections.restockState,
      sections.shoppingState,
    ).list.find((entry) => entry.key === "pasta");
    if (!row) throw new Error("missing pasta shopping row");
    const token = actions.gotShoppingItem(row);
    expect(token).not.toBeNull();
    const afterGot = buildShoppingRows(
      stateRef.current.items,
      NOW,
      sections.restockState,
      sections.shoppingState,
    ).list;
    expect(afterGot.some((entry) => entry.key === "pasta")).toBe(false);
    expect(kept.undoKeptAction("shoppingRow")).toBe(true);
    const afterUndo = buildShoppingRows(
      stateRef.current.items,
      NOW,
      sections.restockState,
      sections.shoppingState,
    ).list;
    expect(afterUndo.some((entry) => entry.key === "pasta")).toBe(true);
    expect(kept.undoKeptAction("shoppingRow")).toBe(false);
  });

  it("refuses an older toast token and leaves the newer kept copy in place", () => {
    const stateRef: { current: PersistedState } = {
      current: {
        items: [makeItem(), makeItem({ id: "chicken", title: "Chicken" })],
        reset: emptyReset(NOW),
      },
    };
    let sections: PantryStoredSections = {
      restockState: emptyRestockState(),
      itemHistory: [],
      shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
    };
    const options = {
      stateRef,
      commit: (next: PersistedState) => {
        stateRef.current = next;
      },
      getPantrySections: () => sections,
      setPantrySections: (next: Partial<PantryStoredSections>) => {
        sections = { ...sections, ...next };
      },
    };
    const captured: {
      kept: ReturnType<typeof useKeptPantryUndos> | null;
      actions: ReturnType<typeof usePantryActions> | null;
    } = { kept: null, actions: null };
    function Probe() {
      const kept = useKeptPantryUndos(options);
      const actions = usePantryActions({ ...options, keptUndo: kept.recorder });
      captured.kept = kept;
      captured.actions = actions;
      return React.createElement("p", null, "ok");
    }
    renderToStaticMarkup(React.createElement(Probe));
    const kept = captured.kept!;
    const actions = captured.actions!;

    // Delete Chicken, then Milk. The Chicken toast token must not undo Milk.
    expect(actions.deleteItem("milk")).toBe(true);
    const milkToken = kept.getKeptActionToken("deletedItem");
    expect(milkToken).not.toBeNull();
    expect(actions.deleteItem("chicken")).toBe(true);
    const chickenToken = kept.getKeptActionToken("deletedItem");
    expect(chickenToken).not.toBeNull();
    expect(chickenToken).not.toBe(milkToken);

    expect(kept.undoKeptAction("deletedItem", milkToken!)).toBe(false);
    expect(stateRef.current.items.map((item) => item.id)).toEqual([]);
    // The newer Chicken copy is still in place after the old Milk toast fails.
    expect(kept.getKeptActionToken("deletedItem")).toBe(chickenToken);

    expect(kept.undoKeptAction("deletedItem", chickenToken!)).toBe(true);
    expect(stateRef.current.items.map((item) => item.id)).toEqual(["chicken"]);
  });

  it("refuses a stale shopping row Undo after Add to Pantry and clears copies on delete", () => {
    const stateRef: { current: PersistedState } = {
      current: {
        items: [
          makeItem(),
          makeItem({ id: "pasta", title: "Pasta", quantity: 0, unit: "box", lowStockThreshold: 2 }),
          makeItem({ id: "chicken", title: "Chicken", quantity: 0, unit: "pack", lowStockThreshold: 2 }),
        ],
        reset: emptyReset(NOW),
      },
    };
    let sections: PantryStoredSections = {
      restockState: emptyRestockState(),
      itemHistory: [],
      shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
    };
    const options = {
      stateRef,
      commit: (next: PersistedState) => {
        stateRef.current = next;
      },
      getPantrySections: () => sections,
      setPantrySections: (next: Partial<PantryStoredSections>) => {
        sections = { ...sections, ...next };
      },
    };
    const captured: {
      kept: ReturnType<typeof useKeptPantryUndos> | null;
      actions: ReturnType<typeof usePantryActions> | null;
    } = { kept: null, actions: null };
    function Probe() {
      const kept = useKeptPantryUndos(options);
      const actions = usePantryActions({ ...options, keptUndo: kept.recorder });
      captured.kept = kept;
      captured.actions = actions;
      return React.createElement("p", null, "ok");
    }
    renderToStaticMarkup(React.createElement(Probe));
    const kept = captured.kept!;
    const actions = captured.actions!;

    const row = buildShoppingRows(
      stateRef.current.items,
      NOW,
      sections.restockState,
      sections.shoppingState,
    ).list.find((entry) => entry.key === "pasta");
    if (!row) throw new Error("missing pasta shopping row");
    expect(actions.gotShoppingItem(row)).not.toBeNull();
    const savedAt = kept.getKeptActionToken("shoppingRow");
    expect(savedAt).not.toBeNull();

    // Add to Pantry raises stock; the row stays hidden with a new snapshot.
    const added = actions.addShoppingItemToPantry(row);
    expect(added).not.toBeNull();
    const stockAfterAdd = stateRef.current.items.find((entry) => entry.id === "pasta")?.quantity;
    expect(stockAfterAdd).toBeGreaterThan(0);

    // The earlier Got it copy is now stale and must not bring the row back.
    expect(kept.undoKeptAction("shoppingRow", savedAt!)).toBe(false);
    expect(stateRef.current.items.find((entry) => entry.id === "pasta")?.quantity).toBe(stockAfterAdd);
    const rowsAfter = buildShoppingRows(
      stateRef.current.items,
      NOW,
      sections.restockState,
      sections.shoppingState,
    ).list;
    expect(rowsAfter.some((entry) => entry.key === "pasta")).toBe(false);
    expect(sections.shoppingState.rows.pasta?.pantryAddedAt).toBeTruthy();

    // Deleting an item clears its kept restock row copy, since the purchase is pruned.
    expect(actions.buyRestock("chicken", "2027-01-05")).not.toBeNull();
    expect(kept.getKeptActionToken("restock")).not.toBeNull();
    expect(actions.deleteItem("chicken")).toBe(true);
    expect(kept.getKeptActionToken("restock")).toBeNull();
    expect(kept.undoKeptAction("restock")).toBe(false);
    expect(stateRef.current.items.some((item) => item.id === "chicken")).toBe(false);

    // Deleting the remaining item keeps already-cleared shopping copies cleared.
    expect(actions.deleteItem("pasta")).toBe(true);
    expect(kept.getKeptActionToken("shoppingRow")).toBeNull();
    expect(kept.undoKeptAction("shoppingRow")).toBe(false);
  });
});
