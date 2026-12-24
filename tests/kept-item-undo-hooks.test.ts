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
    shoppingState: emptyShoppingState(),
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

describe("kept Undo for card edit, repeat, complete, split, and Add to Pantry", () => {
  it("records, saves to storage, and undoes a card edit", () => {
    const { stateRef, kept, actions } = setup([makeItem()]);
    const result = actions.updateItem("task", {
      ...cardEditInputFromItem(stateRef.current.items[0]),
      title: "Edited task",
    });
    expect(result?.ok).toBe(true);
    const saved = window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit);
    expect(saved).not.toBeNull();
    expect(JSON.parse(saved!).title).toBe("Edited task");

    const token = kept.getCardEditUndoToken();
    expect(token).not.toBeNull();
    expect(kept.undoKeptCardEdit(token!)).toBe(true);
    expect(stateRef.current.items[0].title).toBe("Task");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).toBeNull();
  });

  it("refuses an older card edit toast and leaves the newer copy in place", () => {
    const { stateRef, kept, actions } = setup([makeItem()]);
    const first = actions.updateItem("task", {
      ...cardEditInputFromItem(stateRef.current.items[0]),
      title: "First edit",
    });
    expect(first?.ok).toBe(true);
    const firstToken = kept.getCardEditUndoToken();
    const second = actions.updateItem("task", {
      ...cardEditInputFromItem(stateRef.current.items[0]),
      title: "Second edit",
    });
    expect(second?.ok).toBe(true);
    const secondToken = kept.getCardEditUndoToken();
    expect(secondToken).not.toBe(firstToken);

    expect(kept.undoKeptCardEdit(firstToken!)).toBe(false);
    expect(stateRef.current.items[0].title).toBe("Second edit");
    expect(kept.getCardEditUndoToken()).toBe(secondToken);

    expect(kept.undoKeptCardEdit(secondToken!)).toBe(true);
    expect(stateRef.current.items[0].title).toBe("First edit");
  });

  it("keeps repeat pause, resume, skip, cycle, and pause-until changes undoable and tokens targeted", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "repeat", title: "Repeat", repeatCycle: "weekly" }),
    ]);
    const target = () => stateRef.current.items.find((item) => item.id === "repeat")!;

    expect(actions.quickRepeatAction("repeat", "pause")?.changed).toBe(true);
    const pauseToken = kept.getRepeatUndoToken();
    expect(pauseToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.repeat)).not.toBeNull();
    expect(target().repeatPaused).toBe(true);
    expect(kept.undoKeptRepeatChange(pauseToken!)).toBe(true);
    expect(Boolean(target().repeatPaused)).toBe(false);

    // Older pause toast must not undo the newer resume.
    expect(actions.quickRepeatAction("repeat", "pause")?.changed).toBe(true);
    const olderToken = kept.getRepeatUndoToken();
    expect(actions.quickRepeatAction("repeat", "resume")?.changed).toBe(true);
    const newerToken = kept.getRepeatUndoToken();
    expect(newerToken).not.toBe(olderToken);
    expect(kept.undoKeptRepeatChange(olderToken!)).toBe(false);
    expect(Boolean(target().repeatPaused)).toBe(false);
    expect(kept.getRepeatUndoToken()).toBe(newerToken);
    expect(kept.undoKeptRepeatChange(newerToken!)).toBe(true);
    expect(target().repeatPaused).toBe(true);

    expect(actions.quickRepeatAction("repeat", "resume")?.changed).toBe(true);
    expect(actions.quickRepeatAction("repeat", "skip")?.changed).toBe(true);
    expect(kept.undoKeptRepeatChange()).toBe(true);
    expect(target().dueAt).toBeNull();

    expect(actions.changeQuickRepeatCycle("repeat", "daily")?.changed).toBe(true);
    expect(target().repeatCycle).toBe("daily");
    expect(kept.getRepeatUndoToken()).not.toBeNull();
    expect(kept.undoKeptRepeatChange()).toBe(true);
    expect(target().repeatCycle).toBe("weekly");

    const dateKey = new Date(NOW.getTime() + 3 * 24 * 60 * 60 * 1000);
    const key = `${dateKey.getFullYear()}-${String(dateKey.getMonth() + 1).padStart(2, "0")}-${String(dateKey.getDate()).padStart(2, "0")}`;
    expect(actions.pauseQuickRepeatUntil("repeat", key)?.changed).toBe(true);
    expect(target().repeatPausedUntil).toBe(key);
    expect(kept.undoKeptRepeatChange()).toBe(true);
    expect(target().repeatPausedUntil).toBeUndefined();
  });

  it("leaves the single-card complete copy untouched for bulk completes with keepUndo false", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "one", title: "One" }),
      makeItem({ id: "two", title: "Two" }),
    ]);
    expect(actions.completeItem("one", { keepUndo: false })).not.toBeNull();
    expect(actions.completeItem("two", { keepUndo: false })).not.toBeNull();
    expect(stateRef.current.items.every((item) => item.status === "done")).toBe(true);
    expect(kept.getCardCompleteUndoToken()).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).toBeNull();

    // A single complete after the bulk close still fills the one kept slot.
    const third = setup([makeItem({ id: "three", title: "Three" })]);
    expect(third.actions.completeItem("three")).not.toBeNull();
    expect(third.kept.getCardCompleteUndoToken()).not.toBeNull();
  });

  it("keeps card complete undoable and refuses an older complete toast", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "one", title: "One" }),
      makeItem({ id: "two", title: "Two" }),
    ]);
    expect(actions.completeItem("one")).not.toBeNull();
    const oneToken = kept.getCardCompleteUndoToken();
    expect(oneToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).not.toBeNull();
    expect(stateRef.current.items.find((item) => item.id === "one")?.status).toBe("done");

    expect(actions.completeItem("two")).not.toBeNull();
    const twoToken = kept.getCardCompleteUndoToken();
    expect(twoToken).not.toBe(oneToken);
    expect(kept.undoKeptCardComplete(oneToken!)).toBe(false);
    expect(stateRef.current.items.find((item) => item.id === "one")?.status).toBe("done");
    expect(stateRef.current.items.find((item) => item.id === "two")?.status).toBe("done");
    expect(kept.getCardCompleteUndoToken()).toBe(twoToken);

    expect(kept.undoKeptCardComplete(twoToken!)).toBe(true);
    expect(stateRef.current.items.find((item) => item.id === "two")?.status).toBe("open");
    expect(stateRef.current.items.find((item) => item.id === "one")?.status).toBe("done");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).toBeNull();
  });

  it("keeps a split undoable with its first step and refuses an older split toast", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "one", title: "One" }),
      makeItem({ id: "two", title: "Two" }),
    ]);
    const first = actions.splitItem("one");
    expect(first).not.toBeNull();
    const oneToken = kept.getCardSplitUndoToken();
    expect(oneToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSplit)).not.toBeNull();
    expect(stateRef.current.items.some((item) => item.id === first!.firstStepId)).toBe(true);

    const second = actions.splitItem("two");
    expect(second).not.toBeNull();
    const twoToken = kept.getCardSplitUndoToken();
    expect(twoToken).not.toBe(oneToken);
    expect(kept.undoKeptCardSplit(oneToken!)).toBe(false);
    expect(stateRef.current.items.some((item) => item.id === first!.firstStepId)).toBe(true);
    expect(stateRef.current.items.some((item) => item.id === second!.firstStepId)).toBe(true);
    expect(kept.getCardSplitUndoToken()).toBe(twoToken);

    expect(kept.undoKeptCardSplit(twoToken!)).toBe(true);
    expect(stateRef.current.items.find((item) => item.id === "two")?.effortMins).toBe(10);
    expect(stateRef.current.items.some((item) => item.id === second!.firstStepId)).toBe(false);
    expect(stateRef.current.items.some((item) => item.id === first!.firstStepId)).toBe(true);
  });

  it("keeps Add to Pantry undoable, restores stock, row mark, and history, and refuses an older toast", () => {
    const { stateRef, getSections, kept, actions } = setup([
      makeItem({
        id: "pasta",
        title: "Pasta",
        category: "Food",
        quantity: 0,
        unit: "box",
        lowStockThreshold: 2,
        locationHint: "Cupboard",
      }),
      makeItem({
        id: "beans",
        title: "Beans",
        category: "Food",
        quantity: 0,
        unit: "can",
        lowStockThreshold: 2,
        locationHint: "Cupboard",
      }),
    ]);
    const rows = buildShoppingRows(
      stateRef.current.items,
      NOW,
      getSections().restockState,
      getSections().shoppingState,
    ).list;
    const pastaRow = rows.find((row) => row.key === "pasta")!;
    const beansRow = rows.find((row) => row.key === "beans")!;

    expect(actions.gotShoppingItem(pastaRow)).not.toBeNull();
    const pastaAdded = actions.addShoppingItemToPantry(pastaRow);
    expect(pastaAdded).not.toBeNull();
    const pastaToken = kept.getPantryAddUndoToken();
    expect(pastaToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.pantryAdd)).not.toBeNull();
    expect(stateRef.current.items.find((item) => item.id === "pasta")?.quantity).toBe(
      pastaAdded!.quantityAfter,
    );

    expect(actions.gotShoppingItem(beansRow)).not.toBeNull();
    const beansAdded = actions.addShoppingItemToPantry(beansRow);
    expect(beansAdded).not.toBeNull();
    const beansToken = kept.getPantryAddUndoToken();
    expect(beansToken).not.toBe(pastaToken);

    // The older Pasta toast must not undo Beans.
    expect(kept.undoKeptPantryAdd(pastaToken!)).toBe(false);
    expect(stateRef.current.items.find((item) => item.id === "pasta")?.quantity).toBe(
      pastaAdded!.quantityAfter,
    );
    expect(stateRef.current.items.find((item) => item.id === "beans")?.quantity).toBe(
      beansAdded!.quantityAfter,
    );
    expect(kept.getPantryAddUndoToken()).toBe(beansToken);

    expect(kept.undoKeptPantryAdd(beansToken!)).toBe(true);
    expect(stateRef.current.items.find((item) => item.id === "beans")?.quantity).toBe(0);
    expect(getSections().itemHistory.some((entry) => entry.itemId === "beans")).toBe(false);
    const offersAfter = buildShoppingRows(
      stateRef.current.items,
      NOW,
      getSections().restockState,
      getSections().shoppingState,
    ).offers;
    expect(offersAfter.some((entry) => entry.key === "beans")).toBe(true);
    // Pasta stays added because its copy was replaced before the older undo ran.
    expect(stateRef.current.items.find((item) => item.id === "pasta")?.quantity).toBe(
      pastaAdded!.quantityAfter,
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.pantryAdd)).toBeNull();
  });
});
