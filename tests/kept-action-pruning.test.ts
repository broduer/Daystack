// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { useKeptPantryUndos } from "../components/use-kept-pantry-undos";
import { usePantryActions } from "../components/use-pantry-actions";
import { cardEditInputFromItem } from "../lib/card-edit";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { emptyRestockState } from "../lib/pantry";
import type { PantryStoredSections } from "../lib/pantry-store";
import { buildShoppingRows, emptyShoppingState } from "../lib/shopping";
import { emptyReset, type PersistedState } from "../lib/storage";
import type { Item } from "../lib/types";

const NOW = new Date();
const JAN_5 = "2027-01-05";

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "task",
    title: "Task",
    category: "Home",
    nextAction: "Do it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 10,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: null,
    ...overrides,
  };
}

function setup(items: Item[]) {
  const stateRef: { current: PersistedState } = {
    current: { items, reset: emptyReset(NOW) },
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
  return { stateRef, getSections: () => sections, kept: captured.kept!, actions: captured.actions! };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("pruning stale kept Undo copies", () => {
  it("removes stock-stale restock and shopping copies and keeps a card edit that can still restore", () => {
    const { stateRef, getSections, kept, actions } = setup([
      makeItem({
        id: "milk",
        title: "Milk",
        category: "Food",
        quantity: 1,
        unit: "L",
        lowStockThreshold: 2,
        locationHint: "Fridge",
      }),
      makeItem({
        id: "pasta",
        title: "Pasta",
        category: "Food",
        quantity: 0,
        unit: "box",
        lowStockThreshold: 2,
        locationHint: "Cupboard",
      }),
      makeItem({ id: "extra", title: "Extra" }),
    ]);

    // Restock buy copy for Milk.
    expect(actions.buyRestock("milk", JAN_5)).not.toBeNull();
    const restockToken = kept.getKeptActionToken("restock");
    expect(restockToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.restock)).not.toBeNull();

    // Shopping row copy for Pasta.
    const pastaRow = buildShoppingRows(
      stateRef.current.items,
      NOW,
      getSections().restockState,
      getSections().shoppingState,
    ).list.find((entry) => entry.key === "pasta")!;
    expect(actions.gotShoppingItem(pastaRow)).not.toBeNull();
    const shoppingToken = kept.getKeptActionToken("shoppingRow");
    expect(shoppingToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingRow)).not.toBeNull();

    // Card edit copy for Milk. A quantity-only change leaves it restorable.
    const edited = actions.updateItem("milk", {
      ...cardEditInputFromItem(stateRef.current.items.find((entry) => entry.id === "milk")!),
      nextAction: "Drink it with breakfast.",
    });
    expect(edited?.ok).toBe(true);
    const editToken = kept.getKeptActionToken("cardEdit");
    expect(editToken).not.toBeNull();

    // Delete copy for Extra. Stock changes on other items leave it restorable.
    expect(actions.deleteItem("extra")).toBe(true);
    const deleteToken = kept.getKeptActionToken("deletedItem");
    expect(deleteToken).not.toBeNull();

    // Stock change on Milk drops its purchase and prunes the restock copy.
    actions.adjustQuantity("milk", 1);
    expect(stateRef.current.items.find((entry) => entry.id === "milk")?.quantity).toBe(2);
    expect(getSections().restockState.purchases).toEqual([]);
    expect(kept.getKeptActionToken("restock")).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.restock)).toBeNull();
    expect(kept.undoKeptAction("restock", restockToken!)).toBe(false);

    // Stock change on Pasta prunes its shopping row copy.
    actions.adjustQuantity("pasta", 1);
    expect(kept.getKeptActionToken("shoppingRow")).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingRow)).toBeNull();

    // Copies that can still restore survive the stock changes.
    expect(kept.getKeptActionToken("cardEdit")).toBe(editToken);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).not.toBeNull();
    expect(kept.getKeptActionToken("deletedItem")).toBe(deleteToken);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
    expect(
      stateRef.current.items.find((entry) => entry.id === "milk")?.nextAction,
    ).toBe("Drink it with breakfast.");
    expect(kept.undoKeptAction("cardEdit", editToken!)).toBe(true);
    expect(
      stateRef.current.items.find((entry) => entry.id === "milk")?.nextAction,
    ).toBe("Do it.");
  });

  it("removes edit, repeat, and split copies when the item status changes", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "task", title: "Task", repeatCycle: "weekly" }),
      makeItem({ id: "splitter", title: "Splitter", effortMins: 10 }),
    ]);

    // Pause copy now, then edit the same card: the edit invalidates the pause snapshot.
    expect(actions.quickRepeatAction("task", "pause")?.changed).toBe(true);
    expect(actions.quickRepeatAction("task", "resume")?.changed).toBe(true);
    expect(actions.updateItem("task", {
      ...cardEditInputFromItem(stateRef.current.items.find((entry) => entry.id === "task")!),
      title: "Edited task",
    })?.ok).toBe(true);
    expect(kept.getKeptActionToken("repeat")).toBeNull();
    expect(kept.getKeptActionToken("cardEdit")).not.toBeNull();

    // Complete changes status: both the edit copy and complete's own copy exist,
    // but only the complete copy can still restore.
    expect(actions.completeItem("task")).not.toBeNull();
    expect(kept.getKeptActionToken("cardEdit")).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).toBeNull();
    expect(kept.getKeptActionToken("cardComplete")).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).not.toBeNull();

    // Split copy is pruned when the original card's status changes.
    const split = actions.splitItem("splitter");
    expect(split).not.toBeNull();
    expect(kept.getKeptActionToken("cardSplit")).not.toBeNull();
    expect(kept.undoKeptAction("cardComplete")).toBe(true);
    expect(stateRef.current.items.find((entry) => entry.id === "task")?.status).toBe("open");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).toBeNull();

    // Re-split after the first step was completed, then complete the original.
    const firstStep = stateRef.current.items.find((entry) => entry.id === split!.firstStepId)!;
    expect(actions.completeItem(firstStep.id)).not.toBeNull();
    expect(kept.getKeptActionToken("cardSplit")).toBeNull();
    expect(kept.undoKeptAction("cardSplit")).toBe(false);
  });
});
