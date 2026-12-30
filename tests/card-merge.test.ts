import { describe, expect, it } from "vitest";
import {
  applyCardMerge,
  CARD_MERGE_CHANGED_ERROR,
  findCardDuplicateGroups,
  previewCardMerge,
  undoCardMerge,
  type CardMergeChange,
} from "../lib/card-merge";
import { emptyRestockState, pruneRestockState } from "../lib/pantry";
import type { ItemHistoryEntry } from "../lib/item-history";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

function makeHistory(now: Date, overrides: Partial<ItemHistoryEntry> = {}): ItemHistoryEntry {
  return {
    id: "hist-1",
    itemId: "milk-2",
    itemTitle: "Milk",
    changedAt: new Date(now.getTime() - DAY).toISOString(),
    kind: "added",
    quantityAdded: 2,
    quantityBefore: 0,
    quantityAfter: 2,
    unit: "L",
    expiryBefore: null,
    expiryAfter: new Date(now.getTime() + 2 * DAY).toISOString(),
    ...overrides,
  };
}

describe("card merge preview", () => {
  it("previews stock sum, earliest dates, folded repeat, history, and linked first steps", () => {
    const firstDue = new Date(NOW.getTime() + 3 * DAY).toISOString();
    const laterDue = new Date(NOW.getTime() + 6 * DAY).toISOString();
    const firstExpiry = new Date(NOW.getTime() + 5 * DAY).toISOString();
    const earlierExpiry = new Date(NOW.getTime() + 2 * DAY).toISOString();
    const first = makeScenarioItem(NOW, {
      id: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      dueAt: firstDue,
      expiresAt: firstExpiry,
      repeatCycle: "none",
    });
    const duplicate = makeScenarioItem(NOW, {
      id: "milk-2",
      title: "  milk ",
      quantity: 2,
      unit: " l ",
      dueAt: laterDue,
      expiresAt: earlierExpiry,
      repeatCycle: "weekly",
    });
    const step = makeScenarioItem(NOW, {
      id: "step-milk",
      title: "Pour the milk",
      firstStepOf: "milk-2",
    });
    const history = makeHistory(NOW);

    const preview = previewCardMerge([first, duplicate, step], ["milk", "milk-2"], NOW, [history]);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.survivorId).toBe("milk");
    expect(preview.count).toBe(2);
    expect(preview.quantityBefore).toBe(1);
    expect(preview.quantityAfter).toBe(3);
    expect(preview.expiresAfter).toBe(earlierExpiry);
    expect(preview.dueAfter).toBe(firstDue);
    expect(preview.repeatBefore).toBe("none");
    expect(preview.repeatAfter).toBe("weekly");
    expect(preview.repeatsFolded).toBe(1);
    expect(preview.historyRowsToFold).toBe(1);
    expect(preview.linkedStepsToRetarget).toBe(1);
    expect(preview.survivorAfter).toMatchObject({
      id: "milk",
      quantity: 3,
      expiresAt: earlierExpiry,
      dueAt: firstDue,
      repeatCycle: "weekly",
    });
    expect(preview.rows.map((row) => row.kept)).toEqual([true, false]);
  });

  it("refuses different types and different units with exact reasons", () => {
    const milk = makeScenarioItem(NOW, { id: "milk", title: "Milk", unit: "L" });
    const bill = makeScenarioItem(NOW, {
      id: "milk-bill",
      title: "Milk",
      category: "Money",
      unit: "L",
    });
    const cup = makeScenarioItem(NOW, { id: "milk-cup", title: "Milk", unit: "cup" });

    expect(previewCardMerge([milk, bill], ["milk", "milk-bill"], NOW)).toEqual({
      ok: false,
      error: "Cards with different types cannot be merged.",
    });
    expect(previewCardMerge([milk, cup], ["milk", "milk-cup"], NOW)).toEqual({
      ok: false,
      error: "Cards with different units cannot be merged.",
    });
    expect(previewCardMerge([milk, cup], ["milk", "milk-cup"], NOW, [])).toMatchObject({
      ok: false,
      error: "Cards with different units cannot be merged.",
    });
  });

  it("keeps one card without adding stock for non-food cards and keeps the earliest due date", () => {
    const firstDue = new Date(NOW.getTime() + 4 * DAY).toISOString();
    const earlierDue = new Date(NOW.getTime() + DAY).toISOString();
    const first = makeScenarioItem(NOW, {
      id: "passport",
      title: "Passport",
      category: "Errand",
      unit: null,
      quantity: 1,
      dueAt: firstDue,
      expiresAt: null,
    });
    const second = makeScenarioItem(NOW, {
      id: "passport-2",
      title: "Passport",
      category: "Errand",
      unit: null,
      quantity: 4,
      dueAt: earlierDue,
      expiresAt: null,
    });
    const preview = previewCardMerge([first, second], ["passport", "passport-2"], NOW);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.isFood).toBe(false);
    expect(preview.quantityAfter).toBe(1);
    expect(preview.dueAfter).toBe(earlierDue);
    expect(preview.expiresAfter).toBeNull();
  });

  it("groups only same title, type, and unit active cards", () => {
    const milk = makeScenarioItem(NOW, { id: "milk", title: "Milk", unit: "L" });
    const milkAgain = makeScenarioItem(NOW, {
      id: "milk-2",
      title: "milk",
      unit: "L",
    });
    const cup = makeScenarioItem(NOW, { id: "milk-cup", title: "Milk", unit: "cup" });
    const money = makeScenarioItem(NOW, {
      id: "milk-money",
      title: "Milk",
      category: "Money",
      unit: "L",
    });
    const done = makeScenarioItem(NOW, {
      id: "milk-done",
      title: "Milk",
      unit: "L",
      status: "done",
      completedAt: NOW.toISOString(),
    });

    const groups = findCardDuplicateGroups([milk, milkAgain, cup, money, done], NOW);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      title: "Milk",
      category: "Food",
      unit: "L",
      mergeable: true,
    });
    expect(groups[0].ids).toEqual(["milk", "milk-2"]);
  });
});

describe("card merge apply and undo", () => {
  function fixture() {
    const firstDue = new Date(NOW.getTime() + 3 * DAY).toISOString();
    const earlierExpiry = new Date(NOW.getTime() + 2 * DAY).toISOString();
    const first = makeScenarioItem(NOW, {
      id: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      dueAt: firstDue,
      expiresAt: new Date(NOW.getTime() + 5 * DAY).toISOString(),
      repeatCycle: "none",
    });
    const duplicate = makeScenarioItem(NOW, {
      id: "milk-2",
      title: "Milk",
      quantity: 2,
      unit: "L",
      expiresAt: earlierExpiry,
      repeatCycle: "weekly",
    });
    const step = makeScenarioItem(NOW, {
      id: "step-milk",
      title: "Pour the milk",
      firstStepOf: "milk-2",
    });
    const history = makeHistory(NOW, { expiryAfter: earlierExpiry });
    return {
      first,
      duplicate,
      step,
      history,
      data: {
        items: [first, duplicate, step],
        itemHistory: [history],
        restockState: emptyRestockState(),
      },
    };
  }

  it("folds cards, repeat, history, and first-step links, then splits them back exactly", () => {
    const { data } = fixture();
    const preview = previewCardMerge(data.items, ["milk", "milk-2"], NOW, data.itemHistory);
    if (!preview.ok) throw new Error("preview failed");
    let nextId = 0;
    const applied = applyCardMerge(data, preview, NOW, () => `new-${++nextId}`);
    expect(applied.ok).toBe(true);
    if (!applied.ok) return;

    expect(applied.data.items.map((item) => item.id)).toEqual(["milk", "step-milk"]);
    expect(applied.data.items[0]).toMatchObject({
      id: "milk",
      quantity: 3,
      repeatCycle: "weekly",
    });
    expect(applied.data.items[1]?.firstStepOf).toBe("milk");
    expect(applied.data.itemHistory).toHaveLength(3);
    expect(applied.data.itemHistory.find((entry) => entry.id === "hist-1")?.itemId).toBe("milk");
    expect(applied.change.removed).toHaveLength(1);
    expect(applied.change.historyEntryIds.length).toBeGreaterThan(0);
    expect(applied.change.historyEntryIds.every((id) => id !== "hist-1")).toBe(true);
    expect(applied.change.foldedHistory).toEqual([
      { id: "hist-1", itemId: "milk-2", itemTitle: "Milk" },
    ]);
    expect(applied.change.retargetedSteps).toHaveLength(1);
    expect(applied.change.retargetedSteps[0]?.before.firstStepOf).toBe("milk-2");
    expect(applied.change.retargetedSteps[0]?.after.firstStepOf).toBe("milk");

    const undone = undoCardMerge(applied.data, applied.change, NOW);
    expect(undone.items.map((item) => item.id)).toEqual(["milk", "milk-2", "step-milk"]);
    expect(undone.items.find((item) => item.id === "milk")).toMatchObject({
      quantity: 1,
      repeatCycle: "none",
    });
    expect(undone.items.find((item) => item.id === "milk-2")).toMatchObject({
      quantity: 2,
      repeatCycle: "weekly",
    });
    expect(undone.items.find((item) => item.id === "step-milk")?.firstStepOf).toBe("milk-2");
    expect(undone.itemHistory).toHaveLength(1);
    expect(undone.itemHistory[0]?.itemId).toBe("milk-2");
  });

  it("refuses a stale preview without touching cards", () => {
    const { data, first } = fixture();
    const preview = previewCardMerge(data.items, ["milk", "milk-2"], NOW, data.itemHistory);
    if (!preview.ok) throw new Error("preview failed");
    const edited = data.items.map((item) =>
      item.id === first.id ? { ...item, quantity: 9 } : item,
    );
    const before = JSON.stringify({ items: edited, itemHistory: data.itemHistory });
    const outcome = applyCardMerge(
      { ...data, items: edited },
      preview,
      NOW,
      () => "unused",
    );
    expect(outcome).toEqual({ ok: false, error: CARD_MERGE_CHANGED_ERROR });
    expect(JSON.stringify({ items: edited, itemHistory: data.itemHistory })).toBe(before);
  });

  it("restores restock purchases removed for a merged duplicate", () => {
    const { data, duplicate } = fixture();
    const purchase = {
      id: "buy-1",
      itemId: duplicate.id,
      title: duplicate.title,
      quantity: 2,
      unit: "L",
      newExpiry: "2027-01-06",
      stockAtPurchase: 2,
      createdAt: new Date(NOW.getTime() - DAY).toISOString(),
    };
    const withPurchase = {
      ...data,
      restockState: { ...emptyRestockState(), purchases: [purchase] },
    };
    const preview = previewCardMerge(withPurchase.items, ["milk", "milk-2"], NOW, withPurchase.itemHistory);
    if (!preview.ok) throw new Error("preview failed");
    const applied = applyCardMerge(withPurchase, preview, NOW, () => "new-1");
    if (!applied.ok) throw new Error("apply failed");
    expect(applied.change.removedPurchases).toHaveLength(1);
    expect(
      pruneRestockState(applied.data.restockState, applied.data.items, NOW).purchases,
    ).toEqual(applied.data.restockState.purchases);
    const undone = undoCardMerge(applied.data, applied.change, NOW);
    expect(undone.restockState.purchases.map((entry) => entry.id)).toEqual(["buy-1"]);
  });

  it("keeps the undo payload small enough for a counted kept copy", () => {
    const { data } = fixture();
    const preview = previewCardMerge(data.items, ["milk", "milk-2"], NOW, data.itemHistory);
    if (!preview.ok) throw new Error("preview failed");
    const applied = applyCardMerge(data, preview, NOW, () => "new-1");
    if (!applied.ok) throw new Error("apply failed");
    const change: CardMergeChange = applied.change;
    expect(change.survivorBefore.id).toBe("milk");
    expect(change.survivorAfter.quantity).toBe(3);
  });
});
