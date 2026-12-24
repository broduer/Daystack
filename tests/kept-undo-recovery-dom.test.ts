// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { getBrowserUndoStorage } from "../lib/browser-storage";
import {
  bulkCardsUndoStore,
  createBulkCardsUndoRecord,
  createDeletedItemUndoRecord,
  createRestockUndoRecord,
  createReviewBulkMoveUndoRecord,
  deletedItemUndoStore,
  restockUndoStore,
  reviewBulkMoveUndoStore,
} from "../lib/kept-action-undo";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  createReviewClearUndoRecord,
  persistStoredReviewClearUndo,
} from "../lib/review-clear-undo";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import type { Item } from "../lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 60 * 60 * 1000;
let root: Root | null = null;

function item(): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: new Date(Date.now() + 24 * HOUR).toISOString(),
    amount: null,
    effortMins: 5,
    locationHint: "Fridge",
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: new Date().toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  if (root) {
    const active = root;
    root = null;
    await React.act(async () => {
      active.unmount();
    });
  }
  document.body.innerHTML = "";
});

async function mountCard() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await React.act(async () => {
    root!.render(React.createElement(KeptUndoRecoveryCard));
  });
  return container;
}

describe("Recovery card in Settings", () => {
  it("lists active copies with what they restore and time left, hides expired copies, and clears one", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing browser storage");

    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: item(), index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 2 * HOUR),
      ),
    );
    restockUndoStore.persist(
      storage,
      createRestockUndoRecord(
        { kind: "buy", purchaseId: "buy-milk", itemId: "milk" },
        "Milk",
        new Date(now - 30 * 60 * 1000),
      ),
    );
    persistStoredReviewClearUndo(
      storage,
      createReviewClearUndoRecord(
        [
          {
            id: "move-1",
            movedAt: new Date(now - 25 * HOUR).toISOString(),
            itemId: "card-1",
            itemTitle: "Card 1",
            fromDate: "2026-12-20",
            toDate: "2026-12-23",
          },
        ],
        new Date(now - 25 * HOUR),
      ),
    );

    const container = await mountCard();
    const text = container.textContent ?? "";
    expect(text).toContain("Deleted Pantry item");
    expect(text).toContain("Deleted Pantry item “Milk” and its stock");
    expect(text).toContain("22h left");
    expect(text).toContain("Restock change");
    expect(text).toContain("Restock purchase for “Milk” on the shopping list");
    expect(text).toContain("23h 30m left");

    // The expired review copy is not listed and is removed from storage.
    expect(text).not.toContain("Review move log clear");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();

    const clearDeleted = container.querySelector(
      'button[aria-label="Clear kept Undo: Deleted Pantry item"]',
    ) as HTMLButtonElement | null;
    if (!clearDeleted) throw new Error("missing clear button for deleted item");
    await React.act(async () => {
      clearDeleted.click();
    });

    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.restock)).not.toBeNull();
    expect(container.textContent).not.toContain("Deleted Pantry item");
    expect(container.textContent).toContain("Restock change");
  });

  it("lists one bulk close copy with its count and a standalone Undo control", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing browser storage");
    const completed = { ...item(), status: "done" as const, completedAt: new Date(now).toISOString() };
    bulkCardsUndoStore.persist(
      storage,
      createBulkCardsUndoRecord(
        {
          kind: "close",
          entries: [
            {
              completedItem: completed,
              spawnedItem: null,
              historyEntryId: null,
              spawnedHistoryEntryId: null,
            },
            {
              completedItem: { ...completed, id: "eggs", title: "Eggs" },
              spawnedItem: null,
              historyEntryId: null,
              spawnedHistoryEntryId: null,
            },
          ],
        },
        new Date(now - 30 * 60 * 1000),
      ),
    );

    const container = await mountCard();
    const text = container.textContent ?? "";
    expect(text).toContain("Bulk close (2 cards)");
    expect(text).toContain("Restores 2 closed cards and their repeat copies.");
    expect(text).toContain("23h 30m left");
    const undoButton = container.querySelector(
      'button[aria-label="Undo kept copy: Bulk close (2 cards)"]',
    ) as HTMLButtonElement | null;
    if (!undoButton) throw new Error("missing undo button for bulk copy");
    // Without the app provider the listing still renders; Clear still works.
    expect(undoButton.disabled).toBe(true);
    const clearButton = container.querySelector(
      'button[aria-label="Clear kept Undo: Bulk close (2 cards)"]',
    ) as HTMLButtonElement | null;
    if (!clearButton) throw new Error("missing clear button for bulk copy");
    await React.act(async () => {
      clearButton.click();
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(container.textContent).not.toContain("Bulk close (2 cards)");
  });

  it("lists one Week review bulk move copy and Undo from Recovery puts every card back", async () => {
    const now = new Date();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing browser storage");
    const oldA = new Date(now.getTime() - 2 * HOUR).toISOString();
    const oldB = new Date(now.getTime() - 3 * HOUR).toISOString();
    const beforeA = { ...item(), id: "a", title: "Card A", dueAt: oldA };
    const beforeB = { ...item(), id: "b", title: "Card B", dueAt: oldB };
    const movedAt = new Date(now.getTime() + HOUR).toISOString();
    const afterA = { ...beforeA, dueAt: movedAt };
    const afterB = { ...beforeB, dueAt: movedAt };
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({ items: [afterA, afterB], reset: emptyReset(now) }),
    );
    reviewBulkMoveUndoStore.persist(
      storage,
      createReviewBulkMoveUndoRecord(
        {
          entries: [
            { id: "a", before: { dueAt: oldA, expiresAt: beforeA.expiresAt }, after: afterA },
            { id: "b", before: { dueAt: oldB, expiresAt: beforeB.expiresAt }, after: afterB },
          ],
        },
        new Date(now.getTime() - 30 * 60 * 1000),
      ),
    );

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(
        React.createElement(
          AppProvider,
          null,
          React.createElement(KeptUndoRecoveryCard),
        ),
      );
    });
    const text = container.textContent ?? "";
    expect(text).toContain("Bulk move (2 cards)");
    expect(text).toContain("Restores 2 cards back on their old days.");
    expect(text).toContain("23h 30m left");
    const undoButton = container.querySelector(
      'button[aria-label="Undo kept copy: Bulk move (2 cards)"]',
    ) as HTMLButtonElement | null;
    if (!undoButton) throw new Error("missing undo button for bulk move copy");
    expect(undoButton.disabled).toBe(false);
    await React.act(async () => {
      undoButton.click();
    });

    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
    expect(container.textContent).not.toContain("Bulk move (2 cards)");
    const restored = (
      JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as { items?: Item[] }
    ).items ?? [];
    expect(restored.find((card) => card.id === "a")?.dueAt).toBe(oldA);
    expect(restored.find((card) => card.id === "b")?.dueAt).toBe(oldB);
  });

  it("ticks the time left down and drops a copy when it expires while the card stays open", async () => {
    vi.useFakeTimers();
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    vi.setSystemTime(base);
    try {
      const storage = getBrowserUndoStorage();
      if (!storage) throw new Error("missing browser storage");
      // Just under two minutes left at mount time, off the 15-second tick.
      deletedItemUndoStore.persist(
        storage,
        createDeletedItemUndoRecord(
          { item: item(), index: 0, historyEntryId: null, restockPurchases: [] },
          new Date(base - (24 * HOUR - 119 * 1000)),
        ),
      );

      const container = await mountCard();
      expect(container.textContent).toContain("Deleted Pantry item");
      expect(container.textContent).toContain("2m left");

      await React.act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      expect(container.textContent).toContain("1m left");

      // The exact-boundary timer removes the entry as soon as 24 hours pass,
      // before the next 15-second refresh tick.
      await React.act(async () => {
        vi.advanceTimersByTime(58_000);
      });
      expect(container.textContent).toContain("Deleted Pantry item");
      await React.act(async () => {
        vi.advanceTimersByTime(1_100);
      });
      expect(container.textContent).not.toContain("Deleted Pantry item");
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
