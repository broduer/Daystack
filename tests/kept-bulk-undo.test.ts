import { describe, expect, it } from "vitest";
import { KEPT_UNDO_SLOTS } from "../lib/kept-action-slots";
import {
  bulkCardsUndoStore,
  bulkCardsUndoTitle,
  createBulkCardsUndoRecord,
  type BulkCardsUndoPayload,
} from "../lib/kept-action-undo";
import { isKeptActionPayloadUsable } from "../lib/kept-action-validity";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { KEPT_UNDO_TTL_MS } from "../lib/kept-undo";
import { emptyRestockState } from "../lib/pantry";
import type { PantryDataState } from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const HOUR = 60 * 60 * 1000;

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "a",
    title: "Card A",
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

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

function dataWith(items: Item[]): PantryDataState {
  return {
    items,
    restockState: emptyRestockState(),
    itemHistory: [],
    shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
  };
}

describe("kept Undo for bulk card changes", () => {
  it("saves, reloads, lists, and expires one multi-card close copy", () => {
    const storage = fakeStorage();
    const completedA = { ...item(), status: "done" as const, completedAt: NOW.toISOString() };
    const completedB = {
      ...item({ id: "b", title: "Card B" }),
      status: "done" as const,
      completedAt: NOW.toISOString(),
    };
    const payload: BulkCardsUndoPayload = {
      kind: "close",
      entries: [
        {
          completedItem: completedA,
          spawnedItem: null,
          historyEntryId: null,
          spawnedHistoryEntryId: null,
        },
        {
          completedItem: completedB,
          spawnedItem: null,
          historyEntryId: null,
          spawnedHistoryEntryId: null,
        },
      ],
    };
    const record = createBulkCardsUndoRecord(payload, NOW);
    expect(record.title).toBe("2 closed cards");
    expect(bulkCardsUndoTitle(payload)).toBe("2 closed cards");
    expect(KEPT_UNDO_KEYS.bulkCards).toBe("daystack:bulk-card-undo:v1");

    bulkCardsUndoStore.persist(storage, record);
    const reloaded = bulkCardsUndoStore.load(storage, new Date(NOW.getTime() + HOUR));
    expect(reloaded?.payload).toEqual(payload);
    expect(reloaded?.title).toBe("2 closed cards");

    const entries = loadKeptUndoRecoveryEntries(storage, new Date(NOW.getTime() + HOUR));
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: "bulkCards",
      label: "Bulk close (2 cards)",
      restores: "2 closed cards and their repeat copies",
      savedAt: NOW.toISOString(),
    });

    const expiredAt = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    expect(bulkCardsUndoStore.load(storage, expiredAt)).toBeNull();
    expect(storage.data.has(KEPT_UNDO_KEYS.bulkCards)).toBe(false);
    expect(loadKeptUndoRecoveryEntries(storage, expiredAt)).toEqual([]);
  });

  it("saves a bulk snooze copy with one count and names a single card correctly", () => {
    const before = item({ id: "b", title: "Card B" });
    const after = {
      ...before,
      status: "snoozed" as const,
      snoozedUntil: new Date(NOW.getTime() + HOUR).toISOString(),
    };
    const storage = fakeStorage();
    const payload: BulkCardsUndoPayload = { kind: "snooze", entries: [{ before, after }] };
    const record = createBulkCardsUndoRecord(payload, NOW);
    expect(record.title).toBe("1 snoozed card");
    bulkCardsUndoStore.persist(storage, record);
    expect(bulkCardsUndoStore.load(storage, new Date(NOW.getTime() + HOUR))?.payload).toEqual(payload);
    const [entry] = loadKeptUndoRecoveryEntries(storage, new Date(NOW.getTime() + HOUR));
    expect(entry).toMatchObject({
      id: "bulkCards",
      label: "Bulk snooze (1 card)",
      restores: "1 snoozed card",
    });
  });

  it("rejects malformed bulk copies with no cards, duplicate cards, or mismatched snooze snapshots", () => {
    const open = item();
    const done = { ...open, status: "done" as const, completedAt: NOW.toISOString() };
    const entry = {
      completedItem: done,
      spawnedItem: null,
      historyEntryId: null,
      spawnedHistoryEntryId: null,
    };
    const encode = (payload: unknown) =>
      JSON.stringify({
        version: 1,
        savedAt: NOW.toISOString(),
        title: "Bad bulk",
        payload,
      });

    expect(bulkCardsUndoStore.parse(encode({ kind: "close", entries: [] }), NOW)).toBeNull();
    expect(bulkCardsUndoStore.parse(encode({ kind: "close", entries: [entry, entry] }), NOW)).toBeNull();
    expect(
      bulkCardsUndoStore.parse(
        encode({
          kind: "snooze",
          entries: [{ before: open, after: { ...open, id: "other", status: "snoozed" } }],
        }),
        NOW,
      ),
    ).toBeNull();
  });

  it("wires every kept Undo slot once to its stable storage key", () => {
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
    const keys = new Set<string>();
    for (const slot of KEPT_UNDO_SLOTS) {
      expect(slot.key).toBe(KEPT_UNDO_KEYS[slot.id as keyof typeof KEPT_UNDO_KEYS]);
      expect(slot.store.key).toBe(slot.key);
      keys.add(slot.key);
    }
    expect(keys.size).toBe(KEPT_UNDO_SLOTS.length);
  });

  it("stays usable while at least one saved card matches and refuses when all changed", () => {
    const completedA = { ...item(), status: "done" as const, completedAt: NOW.toISOString() };
    const completedB = {
      ...item({ id: "b", title: "Card B" }),
      status: "done" as const,
      completedAt: NOW.toISOString(),
    };
    const payload: BulkCardsUndoPayload = {
      kind: "close",
      entries: [
        { completedItem: completedA, spawnedItem: null, historyEntryId: null, spawnedHistoryEntryId: null },
        { completedItem: completedB, spawnedItem: null, historyEntryId: null, spawnedHistoryEntryId: null },
      ],
    };
    const oneChanged = dataWith([{ ...completedA, title: "Changed by hand" }, completedB]);
    expect(isKeptActionPayloadUsable("bulkCards", payload, oneChanged, NOW)).toBe(true);
    const allChanged = dataWith([
      { ...completedA, title: "Changed by hand" },
      { ...completedB, status: "open", completedAt: null },
    ]);
    expect(isKeptActionPayloadUsable("bulkCards", payload, allChanged, NOW)).toBe(false);
  });
});
