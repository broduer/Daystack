import { describe, expect, it } from "vitest";
import { keptUndoSlot } from "../lib/kept-action-slots";
import {
  createReviewBulkMoveUndoRecord,
  reviewBulkMoveUndoStore,
  type KeptActionRecord,
  type ReviewBulkMoveUndoPayload,
} from "../lib/kept-action-undo";
import {
  isKeptActionPayloadUsable,
  usableReviewBulkMoveEntries,
} from "../lib/kept-action-validity";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { KEPT_UNDO_TTL_MS } from "../lib/kept-undo";
import { emptyRestockState } from "../lib/pantry";
import type { PantryDataState } from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import type { Item } from "../lib/types";
import {
  createReviewBulkMoveUndoPayload,
  moveOverdueItemsToToday,
  rescheduleOverdueItemsToDateKey,
} from "../lib/week-review";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const HOUR = 60 * 60 * 1000;
const OLD_A = new Date(2026, 11, 20, 18, 0, 0).toISOString();
const OLD_B = new Date(2026, 11, 19, 12, 0, 0).toISOString();
const OLD_EXPIRY = new Date(2026, 11, 21, 12, 0, 0).toISOString();

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "a",
    title: "Card A",
    category: "Home",
    nextAction: "Do it.",
    dueAt: OLD_A,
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
    createdAt: new Date(2026, 11, 1, 9, 0, 0).toISOString(),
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

function movedPair() {
  const beforeItems = [
    item(),
    item({ id: "b", title: "Card B", dueAt: OLD_B, expiresAt: OLD_EXPIRY }),
    item({ id: "c", title: "Card C", dueAt: null, expiresAt: null }),
  ];
  const outcome = moveOverdueItemsToToday(beforeItems, ["a", "b"], NOW);
  const payload = createReviewBulkMoveUndoPayload(beforeItems, outcome.items, outcome.moved);
  if (!payload) throw new Error("missing bulk move payload");
  return { beforeItems, afterItems: outcome.items, payload };
}

describe("kept Undo for Week review bulk moves", () => {
  it("saves, reloads, lists, and expires one counted bulk move copy", () => {
    const storage = fakeStorage();
    const { payload } = movedPair();
    expect(payload.entries.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(payload.entries[0].before).toEqual({ dueAt: OLD_A, expiresAt: null });
    expect(payload.entries[1].before).toEqual({ dueAt: OLD_B, expiresAt: OLD_EXPIRY });
    expect(payload.entries[0].after.dueAt).not.toBe(OLD_A);
    expect(payload.entries[0].after.expiresAt).toBeNull();
    expect(payload.entries[1].after.dueAt).not.toBe(OLD_B);
    expect(payload.entries[1].after.expiresAt).not.toBe(OLD_EXPIRY);

    const record = createReviewBulkMoveUndoRecord(payload, NOW);
    expect(record.title).toBe("2 moved cards");
    expect(KEPT_UNDO_KEYS.reviewBulkMove).toBe("daystack:review-bulk-move-undo:v1");
    reviewBulkMoveUndoStore.persist(storage, record);

    const later = new Date(NOW.getTime() + HOUR);
    const reloaded = reviewBulkMoveUndoStore.load(storage, later);
    expect(reloaded?.title).toBe("2 moved cards");
    expect(reloaded?.payload).toEqual(payload);

    const entries = loadKeptUndoRecoveryEntries(storage, later);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      id: "reviewBulkMove",
      label: "Bulk move (2 cards)",
      restores: "2 cards back on their old days",
      savedAt: NOW.toISOString(),
      expiresAt: NOW.getTime() + KEPT_UNDO_TTL_MS,
    });
    expect(entries[0].copy.notice.message).toBe(
      "Bulk change (2 moved cards) is kept for Undo for 24 hours.",
    );

    const expiredAt = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    expect(reviewBulkMoveUndoStore.load(storage, expiredAt)).toBeNull();
    expect(storage.data.has(KEPT_UNDO_KEYS.reviewBulkMove)).toBe(false);
    expect(loadKeptUndoRecoveryEntries(storage, expiredAt)).toEqual([]);
  });

  it("saves a one-card reschedule copy with singular count wording", () => {
    const before = [item({ dueAt: OLD_A })];
    const tomorrowKey = "2026-12-24";
    const outcome = rescheduleOverdueItemsToDateKey(before, ["a"], tomorrowKey, NOW);
    if (!outcome) throw new Error("missing reschedule outcome");
    const payload = createReviewBulkMoveUndoPayload(before, outcome.items, outcome.moved);
    if (!payload) throw new Error("missing reschedule payload");
    expect(payload.entries).toHaveLength(1);
    const record = createReviewBulkMoveUndoRecord(payload, NOW);
    expect(record.title).toBe("1 moved card");

    const storage = fakeStorage();
    reviewBulkMoveUndoStore.persist(storage, record);
    const [entry] = loadKeptUndoRecoveryEntries(storage, new Date(NOW.getTime() + HOUR));
    expect(entry).toMatchObject({
      id: "reviewBulkMove",
      label: "Week review move",
      restores: "1 card back on its old day",
    });
    expect(entry.copy.notice).toEqual({
      message: "Week review move (1 moved card) is kept for Undo for 24 hours.",
      actionLabel: "Undo move",
    });
    expect(entry.copy.success.title).toBe("Move undone");
  });

  it("rejects malformed copies with no cards, duplicate cards, or a mismatched snapshot id", () => {
    const { payload } = movedPair();
    const encode = (value: unknown) =>
      JSON.stringify({ version: 1, savedAt: NOW.toISOString(), title: "Bad move", payload: value });

    expect(reviewBulkMoveUndoStore.parse(encode({ entries: [] }), NOW)).toBeNull();
    expect(reviewBulkMoveUndoStore.parse(encode({ entries: [payload.entries[0], payload.entries[0]] }), NOW)).toBeNull();
    expect(
      reviewBulkMoveUndoStore.parse(
        encode({
          entries: [
            {
              ...payload.entries[0],
              after: { ...payload.entries[0].after, id: "some-other-card" },
            },
          ],
        }),
        NOW,
      ),
    ).toBeNull();
    expect(reviewBulkMoveUndoStore.parse("{broken", NOW)).toBeNull();
    expect(reviewBulkMoveUndoStore.parse(encode({ entries: "no" }), NOW)).toBeNull();
    expect(reviewBulkMoveUndoStore.parse(encode(payload), NOW)?.payload).toEqual(payload);
  });

  it("restores every moved card to its old day and skips a card changed by hand", () => {
    const { afterItems, payload } = movedPair();
    const slot = keptUndoSlot("reviewBulkMove");
    if (slot.kind !== "action") throw new Error("reviewBulkMove must be an action slot");
    const record = createReviewBulkMoveUndoRecord(payload, NOW);

    const clean = slot.apply(dataWith(afterItems), payload, NOW);
    if (!clean) throw new Error("missing clean undo");
    expect(clean.items.find((card) => card.id === "a")).toMatchObject({
      dueAt: OLD_A,
      expiresAt: null,
      title: "Card A",
    });
    expect(clean.items.find((card) => card.id === "b")).toMatchObject({
      dueAt: OLD_B,
      expiresAt: OLD_EXPIRY,
    });
    expect(clean.items.find((card) => card.id === "c")).toMatchObject({
      dueAt: null,
      expiresAt: null,
    });

    const changedA = afterItems.map((card) =>
      card.id === "a" ? { ...card, title: "Card A changed by hand" } : card,
    );
    expect(isKeptActionPayloadUsable("reviewBulkMove", payload, dataWith(changedA), NOW)).toBe(true);
    expect(usableReviewBulkMoveEntries(dataWith(changedA), payload).map((entry) => entry.id)).toEqual(["b"]);
    const pruned = slot.pruneRecord?.(record as KeptActionRecord<unknown>, dataWith(changedA)) as
      | KeptActionRecord<ReviewBulkMoveUndoPayload>
      | undefined;
    expect(pruned?.title).toBe("1 moved card");
    expect(pruned?.savedAt).toBe(record.savedAt);
    expect(pruned?.payload.entries.map((entry) => entry.id)).toEqual(["b"]);

    const partial = slot.apply(dataWith(changedA), payload, NOW);
    if (!partial) throw new Error("missing partial undo");
    expect(partial.items.find((card) => card.id === "a")).toMatchObject({
      title: "Card A changed by hand",
      dueAt: afterItems.find((card) => card.id === "a")?.dueAt,
    });
    expect(partial.items.find((card) => card.id === "b")).toMatchObject({
      dueAt: OLD_B,
      expiresAt: OLD_EXPIRY,
    });

    const allChanged = afterItems.map((card) => ({ ...card, title: `${card.title} changed` }));
    expect(isKeptActionPayloadUsable("reviewBulkMove", payload, dataWith(allChanged), NOW)).toBe(false);
    expect(slot.apply(dataWith(allChanged), payload, NOW)).toBeNull();
  });
});
