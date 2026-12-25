// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { ToastProvider } from "../components/ui/toast";
import {
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
} from "../lib/browser-storage";
import {
  createDeletedItemUndoRecord,
  deletedItemUndoStore,
} from "../lib/kept-action-undo";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  readStoredSkippedUndoAllCopies,
  SKIPPED_UNDO_ALL_STORAGE_KEY,
} from "../lib/kept-undo-skipped";
import {
  createReviewClearUndoRecord,
  persistStoredReviewClearUndo,
} from "../lib/review-clear-undo";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import type { Item } from "../lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 60 * 60 * 1000;
const roots: Root[] = [];

function milk(): Item {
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
    createdAt: new Date().toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
  };
}

function buttonByText(text: string, scope: ParentNode = document.body): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function hasButton(text: string, scope: ParentNode = document.body): boolean {
  return Array.from(scope.querySelectorAll("button")).some(
    (button) => button.textContent?.trim() === text,
  );
}

async function unmountAll(): Promise<void> {
  while (roots.length > 0) {
    const root = roots.pop()!;
    await React.act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = "";
}

async function mountRecovery(): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  let hydrated = false;
  function Probe() {
    hydrated = useApp().hydrated;
    return null;
  }
  await React.act(async () => {
    root.render(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(Probe),
          React.createElement(KeptUndoRecoveryCard),
        ),
      ),
    );
  });
  if (!hydrated) throw new Error("app did not hydrate");
  return container;
}

function seedSkippedSession(now: number): void {
  const storage = getBrowserUndoStorage();
  if (!storage) throw new Error("missing storage");
  window.localStorage.setItem(
    STORAGE_KEY,
    serializePersisted({ items: [], reset: emptyReset(new Date(now)) }),
  );
  persistStoredReviewClearUndo(
    storage,
    createReviewClearUndoRecord(
      [
        {
          id: "move-old",
          movedAt: new Date(now - 3 * HOUR).toISOString(),
          itemId: "card-1",
          itemTitle: "Card 1",
          fromDate: "2026-12-20",
          toDate: "2026-12-23",
        },
      ],
      new Date(now - HOUR),
    ),
  );
  deletedItemUndoStore.persist(
    storage,
    createDeletedItemUndoRecord(
      { item: milk(), index: 0, historyEntryId: null, restockPurchases: [] },
      new Date(now - 2 * HOUR),
    ),
  );
}

async function createSkippedSession(now: number) {
  seedSkippedSession(now);
  const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
  if (!raw) throw new Error("missing review copy");
  const reviewSavedAt = (JSON.parse(raw) as { clearedAt: string }).clearedAt;
  const container = await mountRecovery();
  const rows = container.querySelectorAll("[data-kept-undo-history-row]");
  expect(rows).toHaveLength(2);

  // Fail the copy's storage read once so Undo all stops without changing the copy.
  const originalGetItem = Storage.prototype.getItem;
  let failNextReviewRead = true;
  const getItemSpy = vi
    .spyOn(Storage.prototype, "getItem")
    .mockImplementation(function (this: Storage, key: string) {
      if (
        this === window.localStorage &&
        key === KEPT_UNDO_KEYS.reviewLog &&
        failNextReviewRead
      ) {
        failNextReviewRead = false;
        throw new Error("Storage blocked");
      }
      return originalGetItem.call(this, key);
    });
  try {
    await React.act(async () => {
      buttonByText("Undo all", container).click();
    });
  } finally {
    getItemSpy.mockRestore();
  }
  expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
    "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.",
  );
  await React.act(async () => {
    buttonByText("Continue", container).click();
  });
  expect(container.querySelector("[data-kept-undo-all-message]")?.textContent).toBe(
    "Skipped Review move log clear. 1 kept copy undone.",
  );
  const storage = getBrowserUndoStorage();
  if (!storage) throw new Error("missing storage");
  const skipped = readStoredSkippedUndoAllCopies(storage);
  expect(skipped).toHaveLength(1);
  expect(skipped[0]).toMatchObject({
    id: "reviewLog",
    savedAt: reviewSavedAt,
    label: "Review move log clear",
  });
  expect(skipped[0]!.fingerprint.length).toBeGreaterThan(0);
  const skippedCopy = skipped[0]!;
  expect(hasButton("Undo all", container)).toBe(false);
  expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(raw);
  return { container, reviewSavedAt, rawCopy: raw, skippedCopy, now };
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  await unmountAll();
  window.localStorage.clear();
});

describe("skipped Undo-all copies in Recovery", () => {
  it("keeps a skipped copy skipped after a reload", async () => {
    const now = Date.now();
    const { rawCopy, skippedCopy } = await createSkippedSession(now);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");

    await unmountAll();
    const reloaded = await mountRecovery();

    const rows = reloaded.querySelectorAll("[data-kept-undo-history-row]");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.getAttribute("data-kept-undo-history-row")).toBe("reviewLog");
    expect(reloaded.textContent).toContain("Review move log clear");
    expect(hasButton("Undo all", reloaded)).toBe(false);
    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([skippedCopy]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(rawCopy);
  });

  it("clears a skip when that copy is replaced at the same made time", async () => {
    const now = Date.now();
    const { container, rawCopy } = await createSkippedSession(now);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");

    const replaced = JSON.parse(rawCopy) as {
      entries: Array<{ itemTitle: string }>;
      clearedAt: string;
    };
    replaced.entries[0]!.itemTitle = "Replaced Card";
    const replacedRaw = JSON.stringify(replaced);
    window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, replacedRaw);
    await React.act(async () => {
      notifyBrowserStorageKey(KEPT_UNDO_KEYS.reviewLog, replacedRaw);
    });

    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([]);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(hasButton("Undo all", container)).toBe(true);
  });

  it("clears a skip when that copy is replaced", async () => {
    const now = Date.now();
    const { container } = await createSkippedSession(now);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");

    persistStoredReviewClearUndo(
      storage,
      createReviewClearUndoRecord(
        [
          {
            id: "move-new",
            movedAt: new Date(now - 30 * 60 * 1000).toISOString(),
            itemId: "card-2",
            itemTitle: "Card 2",
            fromDate: "2026-12-20",
            toDate: "2026-12-24",
          },
        ],
        new Date(now - 5 * 60 * 1000),
      ),
    );
    await React.act(async () => {
      notifyBrowserStorageKey(
        KEPT_UNDO_KEYS.reviewLog,
        window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog),
      );
    });

    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([]);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(hasButton("Undo all", container)).toBe(true);
    expect(container.textContent).toContain("Review move log clear");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
  });

  it("clears a skip when that copy is cleared", async () => {
    const now = Date.now();
    const { container } = await createSkippedSession(now);
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");

    const clear = container.querySelector(
      'button[aria-label="Clear kept Undo: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!clear) throw new Error("missing clear button");
    await React.act(async () => {
      clear.click();
    });

    expect(readStoredSkippedUndoAllCopies(storage)).toEqual([]);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(hasButton("Undo all", container)).toBe(false);
  });
});
