import { describe, expect, it } from "vitest";
import {
  bulkCardsUndoStore,
  bulkCardsUndoTitle,
  cardSnoozeUndoStore,
  createBulkCardsUndoRecord,
  createCardSnoozeUndoRecord,
  createDeletedItemUndoRecord,
  deletedItemUndoStore,
  type BulkCardsUndoPayload,
  type BulkDeleteUndoEntry,
  type CardSnoozeUndoPayload,
} from "../lib/kept-action-undo";
import {
  cardSnoozeCopyMeta,
  keptUndoSlot,
  type KeptActionSlotSpec,
} from "../lib/kept-action-slots";
import { isKeptActionPayloadUsable, usableBulkDeleteEntries } from "../lib/kept-action-validity";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { keptUndoOutcomeToast } from "../lib/kept-undo";
import { restoreKeptUndoCopyMeta } from "../lib/kept-undo-catalog";
import {
  addRestockPurchase,
  buildRestockPurchase,
  emptyRestockState,
} from "../lib/pantry";
import {
  deletePantryItem,
  type PantryDataState,
} from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import { addDays, toDateInputValue } from "../lib/dates";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date("2026-12-27T10:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const SAVED_AT = new Date(NOW.getTime() - HOUR);

function dataWith(
  items: PantryDataState["items"],
  extra: Partial<PantryDataState> = {},
): PantryDataState {
  return {
    items,
    itemHistory: [],
    restockState: emptyRestockState(),
    shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
    ...extra,
  };
}

function actionSlot(id: "cardSnooze" | "deletedItem" | "bulkCards"): KeptActionSlotSpec {
  const slot = keptUndoSlot(id);
  if (slot.kind !== "action") throw new Error(`Expected an action slot: ${id}`);
  return slot;
}

function snoozedAfter(now: Date, item: ReturnType<typeof makeScenarioItem>) {
  return {
    ...item,
    status: "snoozed" as const,
    snoozedUntil: new Date(now.getTime() + 12 * HOUR).toISOString(),
  };
}

describe("single-card snooze and wake kept Undo", () => {
  it("stores a snooze copy, lists it in Recovery, and restores the old stack place", () => {
    const milk = makeScenarioItem(NOW);
    const after = snoozedAfter(NOW, milk);
    const payload: CardSnoozeUndoPayload = {
      kind: "snooze",
      itemId: milk.id,
      previous: milk,
      after,
    };
    const record = createCardSnoozeUndoRecord(payload, "Milk", SAVED_AT);
    const raw = cardSnoozeUndoStore.serialize(record);
    const accessed: string[] = [];
    const storage = {
      getItem(key: string) {
        accessed.push(key);
        return key === KEPT_UNDO_KEYS.cardSnooze ? raw : null;
      },
      setItem() {},
      removeItem() {},
    };
    expect(cardSnoozeUndoStore.load(storage, NOW)).toEqual(record);
    expect(accessed).toContain(KEPT_UNDO_KEYS.cardSnooze);

    const slot = actionSlot("cardSnooze");
    expect(slot.recovery(record)).toEqual({
      label: "Snoozed card",
      restores: "Card “Milk” and its old stack place",
    });
    expect(slot.copy(record)).toEqual(cardSnoozeCopyMeta("snooze", "Milk"));
    expect(slot.copy(record)).toMatchObject({
      command: "Snooze “Milk”",
      notice: {
        message: "Snoozed “Milk” is kept for Undo for 24 hours.",
        actionLabel: "Undo snooze",
      },
      success: {
        title: "Snooze undone",
        description: "“Milk” is back on your stack.",
        tone: "success",
      },
      failureTitle: "Could not undo snooze",
      failureChanged: "The card changed after it was snoozed.",
    });

    expect(isKeptActionPayloadUsable("cardSnooze", payload, dataWith([after]), NOW)).toBe(true);
    const restored = slot.apply(dataWith([after]), payload, NOW);
    expect(restored?.items).toEqual([milk]);
    expect(restored?.items[0]?.status).toBe("open");
    expect(restored?.items[0]?.snoozedUntil).toBeNull();
  });

  it("stores a wake copy that puts the card back on the snoozed list with its wake time", () => {
    const snoozedUntil = new Date(NOW.getTime() + 12 * HOUR).toISOString();
    const before = { ...makeScenarioItem(NOW), status: "snoozed" as const, snoozedUntil };
    const after = { ...before, status: "open" as const, snoozedUntil: null };
    const payload: CardSnoozeUndoPayload = {
      kind: "wake",
      itemId: before.id,
      previous: before,
      after,
    };
    const record = createCardSnoozeUndoRecord(payload, "Milk", SAVED_AT);
    const slot = actionSlot("cardSnooze");
    expect(slot.recovery(record)).toEqual({
      label: "Woken card",
      restores: "Snoozed card “Milk” and its wake time",
    });
    expect(slot.copy(record)).toMatchObject({
      command: "Wake “Milk”",
      notice: {
        message: "Waking “Milk” is kept for Undo for 24 hours.",
        actionLabel: "Undo wake",
      },
      success: {
        title: "Wake undone",
        description: "“Milk” is back on the snoozed list.",
        tone: "default",
      },
      failureTitle: "Could not undo wake",
      failureChanged: "The card changed after it was woken.",
    });
    const restored = slot.apply(dataWith([after]), payload, NOW);
    expect(restored?.items[0]?.status).toBe("snoozed");
    expect(restored?.items[0]?.snoozedUntil).toBe(snoozedUntil);
  });

  it("refuses a snooze copy after a newer edit changes the card", () => {
    const milk = makeScenarioItem(NOW);
    const after = snoozedAfter(NOW, milk);
    const payload: CardSnoozeUndoPayload = {
      kind: "snooze",
      itemId: milk.id,
      previous: milk,
      after,
    };
    const edited = { ...after, title: "Oat milk" };
    expect(isKeptActionPayloadUsable("cardSnooze", payload, dataWith([edited]), NOW)).toBe(false);
    expect(actionSlot("cardSnooze").apply(dataWith([edited]), payload, NOW)).toBeNull();

    const raw = cardSnoozeUndoStore.serialize(
      createCardSnoozeUndoRecord({ ...payload, itemId: "other" }, "Milk", SAVED_AT),
    );
    expect(cardSnoozeUndoStore.parse(raw, NOW)).toBeNull();
  });

  it("words a refused snooze Undo by its exact reason", () => {
    const copy = cardSnoozeCopyMeta("wake", "Milk");
    expect(keptUndoOutcomeToast({ undone: false, reason: "replaced" }, copy)).toEqual({
      title: "Could not undo wake",
      description: "A newer change replaced this copy. Nothing changed.",
      tone: "danger",
    });
    expect(keptUndoOutcomeToast({ undone: false, reason: "expired" }, copy).description).toBe(
      "The 24-hour Undo copy has expired. Nothing changed.",
    );
    expect(keptUndoOutcomeToast({ undone: false, reason: "missing" }, copy).description).toBe(
      "This Undo copy is no longer available. Nothing changed.",
    );
    expect(keptUndoOutcomeToast({ undone: false, reason: "changed" }, copy).description).toBe(
      "The card changed after it was woken. Nothing changed.",
    );
    expect(
      keptUndoOutcomeToast({ undone: false, reason: "replaced" }, restoreKeptUndoCopyMeta({ cardCount: 2 })),
    ).toEqual({
      title: "Could not undo restore",
      description: "A newer change replaced this copy. Nothing changed.",
      tone: "danger",
    });
  });
});

describe("delete wording and bulk delete kept Undo", () => {
  it("words a non-Food delete as a card and keeps Food wording for Pantry", () => {
    const bill = makeScenarioItem(NOW, {
      id: "bill",
      title: "Water bill",
      category: "Money",
      unit: null,
      quantity: 1,
      lowStockThreshold: null,
    });
    const billRecord = createDeletedItemUndoRecord(
      { item: bill, index: 0, historyEntryId: null, restockPurchases: [] },
      SAVED_AT,
    );
    const slot = actionSlot("deletedItem");
    expect(slot.recovery(billRecord)).toEqual({
      label: "Deleted card",
      restores: "Deleted card “Water bill”",
    });
    expect(slot.copy(billRecord)).toMatchObject({
      notice: {
        message: "Deleted “Water bill” is kept for Undo for 24 hours.",
        actionLabel: "Undo delete",
      },
      success: {
        title: "Card restored",
        description: "“Water bill” is back in its old place.",
        tone: "success",
      },
      failureTitle: "Could not undo delete",
      failureChanged: "The card is already back.",
    });

    const milk = makeScenarioItem(NOW);
    const foodRecord = createDeletedItemUndoRecord(
      { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
      SAVED_AT,
    );
    expect(slot.recovery(foodRecord)).toEqual({
      label: "Deleted Pantry item",
      restores: "Deleted Pantry item “Milk” and its stock",
    });
    expect(slot.copy(foodRecord)).toMatchObject({
      success: { title: "Item restored", description: "The deleted item is back in Pantry." },
      failureChanged: "The Pantry item is already back in Pantry.",
    });
    const reloaded = deletedItemUndoStore.parse(
      deletedItemUndoStore.serialize(billRecord),
      NOW,
    );
    expect(reloaded?.payload.item.category).toBe("Money");
  });

  it("parses a bulk delete copy with unique card ids and words it as a delete", () => {
    const milk = makeScenarioItem(NOW);
    const bill = makeScenarioItem(NOW, {
      id: "bill",
      title: "Water bill",
      category: "Money",
      unit: null,
      quantity: 1,
      lowStockThreshold: null,
    });
    const payload: BulkCardsUndoPayload = {
      kind: "delete",
      entries: [
        { item: milk, index: 0, historyEntryId: "hist-milk", restockPurchases: [] },
        { item: bill, index: 1, historyEntryId: null, restockPurchases: [] },
      ],
    };
    const record = createBulkCardsUndoRecord(payload, SAVED_AT);
    const reloaded = bulkCardsUndoStore.parse(
      bulkCardsUndoStore.serialize(record),
      NOW,
    );
    expect(reloaded?.payload).toEqual(payload);
    expect(reloaded?.title).toBe("2 deleted cards");
    expect(bulkCardsUndoTitle(payload)).toBe("2 deleted cards");

    const slot = actionSlot("bulkCards");
    expect(slot.recovery(record)).toEqual({
      label: "Bulk delete (2 cards)",
      restores: "2 deleted cards back in their old places",
    });
    expect(slot.copy(record)).toMatchObject({
      command: "Bulk delete (2 deleted cards)",
      notice: {
        message: "Bulk delete (2 deleted cards) is kept for Undo for 24 hours.",
        actionLabel: "Undo delete",
      },
      success: {
        title: "Delete undone",
        description: "The deleted cards are back as they were.",
        tone: "success",
      },
      failureTitle: "Could not undo delete",
      failureChanged: "A deleted card is already back or changed.",
    });

    const single = createBulkCardsUndoRecord(
      { kind: "delete", entries: [payload.entries[0]!] },
      SAVED_AT,
    );
    expect(single.title).toBe("1 deleted card");
    expect(slot.recovery(single)).toEqual({
      label: "Bulk delete (1 card)",
      restores: "1 deleted card back in its old place",
    });

    const duplicateRaw = bulkCardsUndoStore.serialize(
      createBulkCardsUndoRecord(
        { kind: "delete", entries: [payload.entries[0]!, payload.entries[0]!] },
        SAVED_AT,
      ),
    );
    expect(bulkCardsUndoStore.parse(duplicateRaw, NOW)).toBeNull();
    const emptyRaw = bulkCardsUndoStore.serialize(
      createBulkCardsUndoRecord({ kind: "delete", entries: [] }, SAVED_AT),
    );
    expect(bulkCardsUndoStore.parse(emptyRaw, NOW)).toBeNull();
  });

  it("restores deleted cards to their old places, history, and restock rows in one Undo", () => {
    const milk = makeScenarioItem(NOW, { quantity: 1, lowStockThreshold: 2 });
    const bill = makeScenarioItem(NOW, {
      id: "bill",
      title: "Water bill",
      category: "Money",
      unit: null,
      quantity: 1,
      lowStockThreshold: null,
    });
    const pasta = makeScenarioItem(NOW, { id: "pasta", title: "Pasta", unit: null });
    const purchase = buildRestockPurchase(
      milk,
      NOW,
      "buy-milk",
      toDateInputValue(addDays(NOW, 7)),
    );
    if (!purchase) throw new Error("restock purchase fixture failed");
    const before = dataWith([milk, bill, pasta], {
      restockState: addRestockPurchase(emptyRestockState(), purchase),
    });

    const milkDeleted = deletePantryItem(before, "milk", NOW, () => "hist-milk");
    const billDeleted = deletePantryItem(milkDeleted.data, "bill", NOW, () => "hist-bill");
    expect(milkDeleted.historyEntryId).toBe("hist-milk");
    expect(billDeleted.historyEntryId).toBeNull();
    expect(billDeleted.data.items.map((item) => item.id)).toEqual(["pasta"]);

    const entries: BulkDeleteUndoEntry[] = [
      {
        item: milk,
        index: 0,
        historyEntryId: milkDeleted.historyEntryId,
        restockPurchases: before.restockState.purchases.map((entry) => ({ ...entry })),
      },
      {
        item: bill,
        index: 1,
        historyEntryId: billDeleted.historyEntryId,
        restockPurchases: [],
      },
    ];
    const payload: BulkCardsUndoPayload = { kind: "delete", entries: [entries[1]!, entries[0]!] };
    const slot = actionSlot("bulkCards");
    expect(isKeptActionPayloadUsable("bulkCards", payload, billDeleted.data, NOW)).toBe(true);

    const restored = slot.apply(billDeleted.data, payload, NOW);
    expect(restored?.items.map((item) => item.id)).toEqual(["milk", "bill", "pasta"]);
    expect(restored?.items).toEqual([milk, bill, pasta]);
    expect(restored?.itemHistory.some((entry) => entry.kind === "deleted")).toBe(false);
    expect(restored?.restockState.purchases.map((entry) => entry.id)).toEqual([purchase.id]);

    // Once one card is already back, the copy shrinks and Undo still restores the rest.
    const partialData = dataWith([milk, pasta]);
    expect(usableBulkDeleteEntries(partialData, payload as Extract<BulkCardsUndoPayload, { kind: "delete" }>)).toEqual([
      entries[1],
    ]);
    const record = createBulkCardsUndoRecord(payload, SAVED_AT);
    const pruned = slot.pruneRecord?.(record, partialData) as typeof record | undefined;
    if (!pruned) throw new Error("bulk delete copy did not prune");
    expect(pruned.title).toBe("1 deleted card");
    const prunedPayload = pruned.payload as Extract<BulkCardsUndoPayload, { kind: "delete" }>;
    expect(prunedPayload.entries.map((entry) => entry.item.id)).toEqual(["bill"]);
    const partialRestored = slot.apply(partialData, prunedPayload, NOW);
    expect(partialRestored?.items.map((item) => item.id)).toEqual(["milk", "bill", "pasta"]);

    // When every deleted card is already back, Undo refuses.
    const allBack = dataWith([milk, bill, pasta]);
    expect(isKeptActionPayloadUsable("bulkCards", payload, allBack, NOW)).toBe(false);
    expect(slot.apply(allBack, payload, NOW)).toBeNull();
  });
});
