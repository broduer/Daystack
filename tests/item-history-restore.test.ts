import { describe, expect, it } from "vitest";
import { addDays } from "../lib/dates";
import { buildPantryHistoryEntry, recordItemHistory } from "../lib/item-history";
import {
  canRestoreItemHistoryEntry,
  isItemHistoryRestoreChangeUsable,
  restorePantryItemFromHistory,
  undoItemHistoryRestoreChange,
} from "../lib/item-history-restore";
import {
  createItemHistoryRestoreUndoRecord,
  itemHistoryRestoreUndoStore,
} from "../lib/kept-action-undo";
import { emptyRestockState } from "../lib/pantry";
import type { PantryDataState } from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 12, 0, 0);
const CHANGED_AT = new Date(2026, 11, 29, 10, 0, 0).toISOString();
const DAY = 24 * 60 * 60 * 1000;

function makeData(
  items: ReturnType<typeof makeScenarioItem>[],
  history: ReturnType<typeof buildPantryHistoryEntry>[] = [],
): PantryDataState {
  return {
    items,
    restockState: emptyRestockState(),
    itemHistory: recordItemHistory([], history),
    shoppingState: emptyShoppingState(),
    shoppingExtras: { extras: [] },
  };
}

function yogurtBefore() {
  return makeScenarioItem(NOW, {
    id: "yogurt",
    title: "Yogurt",
    quantity: 2,
    unit: "cup",
    expiresAt: new Date(NOW.getTime() + 2 * DAY).toISOString(),
  });
}

function usedEntry(before = makeScenarioItem(NOW, { id: "milk", title: "Milk", quantity: 2, unit: "L" })) {
  const done = {
    ...before,
    status: "done" as const,
    completedAt: CHANGED_AT,
    quantity: 0,
  };
  const entry = buildPantryHistoryEntry("used", before, done, CHANGED_AT, "hist-used");
  return { before, done, entry };
}

describe("restore a Used or Deleted Pantry item from item history", () => {
  it("recreates a deleted item with its old stock and expiry and logs Added", () => {
    const yogurt = yogurtBefore();
    const deleted = buildPantryHistoryEntry("deleted", yogurt, null, CHANGED_AT, "hist-deleted");
    const milk = makeScenarioItem(NOW, { id: "milk", title: "Milk" });
    const data = makeData([milk], [deleted]);
    expect(canRestoreItemHistoryEntry(deleted, data.items)).toBe(true);

    const outcome = restorePantryItemFromHistory(data, deleted.id, NOW, () => "hist-added");
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.item).toMatchObject({
      id: "yogurt",
      title: "Yogurt",
      category: "Food",
      status: "open",
      quantity: 2,
      unit: "cup",
      expiresAt: yogurt.expiresAt,
      completedAt: null,
    });
    expect(outcome.data.items.map((item) => item.id)).toEqual(["yogurt", "milk"]);
    expect(outcome.data.itemHistory[0]).toMatchObject({
      id: "hist-added",
      kind: "added",
      itemId: "yogurt",
      quantityBefore: 0,
      quantityAfter: 2,
      expiryAfter: yogurt.expiresAt,
      changedAt: NOW.toISOString(),
    });
    expect(outcome.data.itemHistory).toHaveLength(2);
    expect(canRestoreItemHistoryEntry(deleted, outcome.data.items)).toBe(false);
    expect(outcome.change.before).toBeNull();
    expect(outcome.change.after).toEqual(outcome.item);
  });

  it("reopens a Used row in its old place with its old stock and expiry", () => {
    const { before, entry } = usedEntry();
    const other = makeScenarioItem(NOW, { id: "apple", title: "Apple" });
    const data = makeData([other, { ...before, status: "done", completedAt: CHANGED_AT, quantity: 0 }], [entry]);

    const outcome = restorePantryItemFromHistory(data, entry.id, NOW, () => "hist-reopen");
    if (!outcome.ok) throw new Error(outcome.error);
    expect(outcome.data.items.map((item) => item.id)).toEqual(["apple", "milk"]);
    const restored = outcome.data.items[1];
    expect(restored).toMatchObject({
      id: "milk",
      title: "Milk",
      status: "open",
      completedAt: null,
      snoozedUntil: null,
      quantity: 2,
      expiresAt: before.expiresAt,
      unit: "L",
      nextAction: before.nextAction,
    });
    expect(outcome.change.before).toMatchObject({ id: "milk", status: "done", completedAt: CHANGED_AT });
    expect(outcome.data.itemHistory[0]).toMatchObject({ kind: "added", quantityAfter: 2 });
    expect(canRestoreItemHistoryEntry(entry, outcome.data.items)).toBe(false);
  });

  it("refuses to overwrite a deleted id that came back since", () => {
    const deleted = buildPantryHistoryEntry("deleted", yogurtBefore(), null, CHANGED_AT, "hist-deleted");
    const cameBack = { ...yogurtBefore(), quantity: 5, expiresAt: addDays(NOW, 9).toISOString() };
    const data = makeData([cameBack], [deleted]);
    expect(canRestoreItemHistoryEntry(deleted, data.items)).toBe(false);

    const outcome = restorePantryItemFromHistory(data, deleted.id, NOW, () => "hist-added");
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toContain("already back");
    expect(data.items).toEqual([cameBack]);
    expect(data.items[0].quantity).toBe(5);
    expect(data.itemHistory).toHaveLength(1);
  });

  it("refuses a Used row when the item is active again or completed at a different time", () => {
    const { before, entry } = usedEntry();
    const active = { ...before, status: "open" as const, completedAt: null, quantity: 7 };
    const activeOutcome = restorePantryItemFromHistory(makeData([active], [entry]), entry.id, NOW, () => "h");
    expect(activeOutcome.ok).toBe(false);
    if (!activeOutcome.ok) expect(activeOutcome.error).toContain("not changed");

    const newerDone = { ...before, status: "done" as const, completedAt: new Date(NOW.getTime() - 1000).toISOString() };
    const doneOutcome = restorePantryItemFromHistory(makeData([newerDone], [entry]), entry.id, NOW, () => "h");
    expect(doneOutcome.ok).toBe(false);
    if (!doneOutcome.ok) expect(doneOutcome.error).toContain("not changed");
    expect(newerDone.completedAt).not.toBe(CHANGED_AT);
  });

  it("refuses rows that are not Used or Deleted and missing rows", () => {
    const added = buildPantryHistoryEntry("added", null, yogurtBefore(), CHANGED_AT, "hist-added");
    const data = makeData([], [added]);
    const notAllowed = restorePantryItemFromHistory(data, added.id, NOW, () => "h");
    expect(notAllowed.ok).toBe(false);
    if (!notAllowed.ok) expect(notAllowed.error).toContain("Only Used or Deleted");
    expect(canRestoreItemHistoryEntry(added, data.items)).toBe(false);

    const missing = restorePantryItemFromHistory(data, "missing", NOW, () => "h");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain("no longer available");
  });

  it("undoes a deleted restore, removes Added history, and restores one copy", () => {
    const yogurt = yogurtBefore();
    const deleted = buildPantryHistoryEntry("deleted", yogurt, null, CHANGED_AT, "hist-deleted");
    const milk = makeScenarioItem(NOW, { id: "milk", title: "Milk" });
    const outcome = restorePantryItemFromHistory(makeData([milk], [deleted]), deleted.id, NOW, () => "hist-added");
    if (!outcome.ok) throw new Error(outcome.error);

    const changed = {
      ...outcome.data,
      items: outcome.data.items.map((item) => (item.id === "yogurt" ? { ...item, quantity: 1 } : item)),
    };
    expect(isItemHistoryRestoreChangeUsable(changed, outcome.change)).toBe(false);
    expect(undoItemHistoryRestoreChange(changed, outcome.change, NOW)).toBeNull();

    const undone = undoItemHistoryRestoreChange(outcome.data, outcome.change, NOW);
    expect(undone).not.toBeNull();
    expect(undone!.items.map((item) => item.id)).toEqual(["milk"]);
    expect(undone!.itemHistory.map((entry) => entry.id)).toEqual(["hist-deleted"]);
    expect(canRestoreItemHistoryEntry(deleted, undone!.items)).toBe(true);
    expect(undoItemHistoryRestoreChange(undone!, outcome.change, NOW)).toBeNull();
  });

  it("undoes a Used restore back to the done row at the same place", () => {
    const { before, done, entry } = usedEntry();
    const other = makeScenarioItem(NOW, { id: "apple", title: "Apple" });
    const outcome = restorePantryItemFromHistory(makeData([other, done], [entry]), entry.id, NOW, () => "hist-added");
    if (!outcome.ok) throw new Error(outcome.error);

    const undone = undoItemHistoryRestoreChange(outcome.data, outcome.change, NOW);
    expect(undone).not.toBeNull();
    expect(undone!.items).toEqual([other, done]);
    expect(undone!.itemHistory.map((row) => row.id)).toEqual(["hist-used"]);
    expect(undone!.items[1].quantity).toBe(0);
    expect(before.quantity).toBe(2);
  });

  it("round-trips one kept Undo record and title", () => {
    const yogurt = yogurtBefore();
    const deleted = buildPantryHistoryEntry("deleted", yogurt, null, CHANGED_AT, "hist-deleted");
    const outcome = restorePantryItemFromHistory(makeData([], [deleted]), deleted.id, NOW, () => "hist-added");
    if (!outcome.ok) throw new Error(outcome.error);
    const record = createItemHistoryRestoreUndoRecord({ change: outcome.change }, NOW);
    expect(record.title).toBe("Yogurt");
    const parsed = itemHistoryRestoreUndoStore.parse(
      itemHistoryRestoreUndoStore.serialize(record),
      new Date(NOW.getTime() + 60_000),
    );
    expect(parsed).toEqual(record);
    expect(itemHistoryRestoreUndoStore.key).toBe("daystack:item-history-restore-undo:v1");
  });
});
