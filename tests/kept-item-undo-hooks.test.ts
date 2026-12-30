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

    const token = kept.getKeptActionToken("cardEdit");
    expect(token).not.toBeNull();
    expect(kept.undoKeptAction("cardEdit", token!)).toBe(true);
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
    const firstToken = kept.getKeptActionToken("cardEdit");
    const second = actions.updateItem("task", {
      ...cardEditInputFromItem(stateRef.current.items[0]),
      title: "Second edit",
    });
    expect(second?.ok).toBe(true);
    const secondToken = kept.getKeptActionToken("cardEdit");
    expect(secondToken).not.toBe(firstToken);

    expect(kept.undoKeptAction("cardEdit", firstToken!)).toBe(false);
    expect(stateRef.current.items[0].title).toBe("Second edit");
    expect(kept.getKeptActionToken("cardEdit")).toBe(secondToken);

    expect(kept.undoKeptAction("cardEdit", secondToken!)).toBe(true);
    expect(stateRef.current.items[0].title).toBe("First edit");
  });

  it("keeps repeat pause, resume, skip, cycle, and pause-until changes undoable and tokens targeted", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "repeat", title: "Repeat", repeatCycle: "weekly" }),
    ]);
    const target = () => stateRef.current.items.find((item) => item.id === "repeat")!;

    expect(actions.quickRepeatAction("repeat", "pause")?.changed).toBe(true);
    const pauseToken = kept.getKeptActionToken("repeat");
    expect(pauseToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.repeat)).not.toBeNull();
    expect(target().repeatPaused).toBe(true);
    expect(kept.undoKeptAction("repeat", pauseToken!)).toBe(true);
    expect(Boolean(target().repeatPaused)).toBe(false);

    // Older pause toast must not undo the newer resume.
    expect(actions.quickRepeatAction("repeat", "pause")?.changed).toBe(true);
    const olderToken = kept.getKeptActionToken("repeat");
    expect(actions.quickRepeatAction("repeat", "resume")?.changed).toBe(true);
    const newerToken = kept.getKeptActionToken("repeat");
    expect(newerToken).not.toBe(olderToken);
    expect(kept.undoKeptAction("repeat", olderToken!)).toBe(false);
    expect(Boolean(target().repeatPaused)).toBe(false);
    expect(kept.getKeptActionToken("repeat")).toBe(newerToken);
    expect(kept.undoKeptAction("repeat", newerToken!)).toBe(true);
    expect(target().repeatPaused).toBe(true);

    expect(actions.quickRepeatAction("repeat", "resume")?.changed).toBe(true);
    expect(actions.quickRepeatAction("repeat", "skip")?.changed).toBe(true);
    expect(kept.undoKeptAction("repeat")).toBe(true);
    expect(target().dueAt).toBeNull();

    expect(actions.changeQuickRepeatCycle("repeat", "daily")?.changed).toBe(true);
    expect(target().repeatCycle).toBe("daily");
    expect(kept.getKeptActionToken("repeat")).not.toBeNull();
    expect(kept.undoKeptAction("repeat")).toBe(true);
    expect(target().repeatCycle).toBe("weekly");

    const dateKey = new Date(NOW.getTime() + 3 * 24 * 60 * 60 * 1000);
    const key = `${dateKey.getFullYear()}-${String(dateKey.getMonth() + 1).padStart(2, "0")}-${String(dateKey.getDate()).padStart(2, "0")}`;
    expect(actions.pauseQuickRepeatUntil("repeat", key)?.changed).toBe(true);
    expect(target().repeatPausedUntil).toBe(key);
    expect(kept.undoKeptAction("repeat")).toBe(true);
    expect(target().repeatPausedUntil).toBeUndefined();
  });

  it("bulk close writes its own slot without touching the single-card complete copy", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "one", title: "One" }),
      makeItem({ id: "two", title: "Two" }),
    ]);
    expect(actions.bulkCloseItems(["one", "two"])?.entries).toHaveLength(2);
    expect(stateRef.current.items.every((item) => item.status === "done")).toBe(true);
    expect(kept.getKeptActionToken("cardComplete")).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).toBeNull();
    expect(kept.getKeptActionToken("bulkCards")).not.toBeNull();

    // A single complete after the bulk close still fills the single-card slot.
    const third = setup([makeItem({ id: "three", title: "Three" })]);
    expect(third.actions.completeItem("three")).not.toBeNull();
    expect(third.kept.getKeptActionToken("cardComplete")).not.toBeNull();
  });

  it("keeps card complete undoable and refuses an older complete toast", () => {
    const { stateRef, kept, actions } = setup([
      makeItem({ id: "one", title: "One" }),
      makeItem({ id: "two", title: "Two" }),
    ]);
    expect(actions.completeItem("one")).not.toBeNull();
    const oneToken = kept.getKeptActionToken("cardComplete");
    expect(oneToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardComplete)).not.toBeNull();
    expect(stateRef.current.items.find((item) => item.id === "one")?.status).toBe("done");

    expect(actions.completeItem("two")).not.toBeNull();
    const twoToken = kept.getKeptActionToken("cardComplete");
    expect(twoToken).not.toBe(oneToken);
    expect(kept.undoKeptAction("cardComplete", oneToken!)).toBe(false);
    expect(stateRef.current.items.find((item) => item.id === "one")?.status).toBe("done");
    expect(stateRef.current.items.find((item) => item.id === "two")?.status).toBe("done");
    expect(kept.getKeptActionToken("cardComplete")).toBe(twoToken);

    expect(kept.undoKeptAction("cardComplete", twoToken!)).toBe(true);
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
    const oneToken = kept.getKeptActionToken("cardSplit");
    expect(oneToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSplit)).not.toBeNull();
    expect(stateRef.current.items.some((item) => item.id === first!.firstStepId)).toBe(true);

    const second = actions.splitItem("two");
    expect(second).not.toBeNull();
    const twoToken = kept.getKeptActionToken("cardSplit");
    expect(twoToken).not.toBe(oneToken);
    expect(kept.undoKeptAction("cardSplit", oneToken!)).toBe(false);
    expect(stateRef.current.items.some((item) => item.id === first!.firstStepId)).toBe(true);
    expect(stateRef.current.items.some((item) => item.id === second!.firstStepId)).toBe(true);
    expect(kept.getKeptActionToken("cardSplit")).toBe(twoToken);

    expect(kept.undoKeptAction("cardSplit", twoToken!)).toBe(true);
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
    const pastaToken = kept.getKeptActionToken("pantryAdd");
    expect(pastaToken).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.pantryAdd)).not.toBeNull();
    expect(stateRef.current.items.find((item) => item.id === "pasta")?.quantity).toBe(
      pastaAdded!.quantityAfter,
    );

    expect(actions.gotShoppingItem(beansRow)).not.toBeNull();
    const beansAdded = actions.addShoppingItemToPantry(beansRow);
    expect(beansAdded).not.toBeNull();
    const beansToken = kept.getKeptActionToken("pantryAdd");
    expect(beansToken).not.toBe(pastaToken);

    // The older Pasta toast must not undo Beans.
    expect(kept.undoKeptAction("pantryAdd", pastaToken!)).toBe(false);
    expect(stateRef.current.items.find((item) => item.id === "pasta")?.quantity).toBe(
      pastaAdded!.quantityAfter,
    );
    expect(stateRef.current.items.find((item) => item.id === "beans")?.quantity).toBe(
      beansAdded!.quantityAfter,
    );
    expect(kept.getKeptActionToken("pantryAdd")).toBe(beansToken);

    expect(kept.undoKeptAction("pantryAdd", beansToken!)).toBe(true);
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
