// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { getBrowserUndoStorage } from "../lib/browser-storage";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { usePantryShopping, type PantryShoppingState } from "../components/use-pantry-shopping";
import { ToastProvider } from "../components/ui/toast";
import {
  CLEARED_UNDO_ALL_STORAGE_KEY,
  restoreClearedUndoSnapshot,
  type ClearedUndoSnapshot,
} from "../lib/kept-undo-cleared";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { batchBusyMessage } from "../lib/kept-undo-batch";
import { UNDO_ALL_CLAIM_STORAGE_KEY } from "../lib/kept-undo-batch-claim";
import { PENDING_UNDO_ALL_STORAGE_KEY } from "../lib/kept-undo-pending";
import { SKIPPED_UNDO_ALL_STORAGE_KEY } from "../lib/kept-undo-skipped";
import {
  clearedOldCopiesMessage,
  clearOldCopiesDialogDescription,
  measureOldKeptUndoCopies,
  oldCopiesButtonText,
} from "../lib/kept-undo-old-copies";
import {
  KEPT_UNDO_STORAGE_FULL_MESSAGE,
  KEPT_UNDO_STORAGE_FULL_TITLE,
  keptUndoStorageFullGuidance,
} from "../lib/kept-undo-storage";
import {
  STORAGE_FULL_SESSION_KEY,
  resetStorageFullNotice,
  writeLocalStorageValue,
} from "../lib/storage-write";
import type { FocusLogEntry } from "../lib/focus-log";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import {
  SHOPPING_TRIP_SUMMARY_CHANGED_EVENT,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
} from "../lib/shopping-trip";
import {
  buildKeptUndoBaseStorage,
  buildKeptUndoScenario,
  makeScenarioItem,
} from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const originalGetItem = Storage.prototype.getItem;
const originalSetItem = Storage.prototype.setItem;
let warnSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeAll(() => {
  if (typeof HTMLDialogElement === "undefined") return;
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value: function showModal(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value: function close(this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      this.dispatchEvent(new Event("close"));
    },
  });
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
  Storage.prototype.getItem = originalGetItem;
  Storage.prototype.setItem = originalSetItem;
  while (roots.length > 0) {
    const active = roots.pop()!;
    await React.act(async () => {
      active.unmount();
    });
  }
  resetStorageFullNotice();
  warnSpy?.mockRestore();
  warnSpy = null;
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function seedStorage(storage: Record<string, string>): void {
  for (const [key, value] of Object.entries(storage)) {
    window.localStorage.setItem(key, value);
  }
}

function combinedStorage(now: Date): Record<string, string> {
  const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 30 * 60 * 1000));
  const review = buildKeptUndoScenario("reviewLog", now);
  return {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  };
}

async function mount(element: React.ReactElement): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(element);
  });
  return container;
}

async function unmountLastRoot(): Promise<void> {
  const active = roots.pop();
  if (!active) throw new Error("No mounted root to unmount.");
  await React.act(async () => {
    active.unmount();
  });
  document.body.innerHTML = "";
}

function mountCard(): Promise<HTMLDivElement> {
  return mount(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(KeptUndoRecoveryCard),
      ),
    ),
  );
}

function byData<T extends HTMLElement = HTMLElement>(attr: string, scope: ParentNode = document.body): T | null {
  return scope.querySelector<T>(`[${attr}]`);
}

function buttonByText(text: string, scope: ParentNode = document.body): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function countText(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

function failAllStorageWrites(): void {
  Storage.prototype.setItem = function setItem(): void {
    throw new DOMException("Quota exceeded", "QuotaExceededError");
  };
}

function allowStorageWrites(): void {
  Storage.prototype.setItem = originalSetItem;
}

function failLocalStorageWrites(): void {
  Storage.prototype.setItem = function setItem(this: Storage, key: string, value: string): void {
    if (this === window.localStorage) {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    }
    return originalSetItem.call(this, key, value);
  };
}

describe("kept Undo when browser storage is full", () => {
  it("shows one message and keeps copies when a save fails, then saves again once storage frees", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 60 * 60 * 1000));
    const focus = buildKeptUndoScenario("focusHistory", new Date(now.getTime() - 90 * 60 * 1000));
    seedStorage(deleted.storage);
    window.localStorage.setItem(KEPT_UNDO_KEYS.focusHistory, focus.storage[focus.copyKey]!);
    const oldFocusRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.focusHistory);
    const oldDeletedRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    let saved = false;
    const newFocus: FocusLogEntry = {
      id: "f-new",
      itemId: "milk",
      itemTitle: "Milk",
      minutes: 15,
      finishedAt: new Date(now.getTime() - 10 * 60 * 1000).toISOString(),
    };
    function SaveAction() {
      const app = useApp();
      return React.createElement(
        "button",
        {
          type: "button",
          onClick: () => {
            saved = app.recordFocusHistoryClear([newFocus]);
          },
        },
        "Save focus clear",
      );
    }
    const container = await mount(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(
            React.Fragment,
            null,
            React.createElement(SaveAction),
            React.createElement(KeptUndoRecoveryCard),
          ),
        ),
      ),
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);

    failAllStorageWrites();
    await React.act(async () => {
      buttonByText("Save focus clear", container).click();
    });
    expect(saved).toBe(false);
    expect(countText(document.body.textContent ?? "", KEPT_UNDO_STORAGE_FULL_MESSAGE)).toBe(1);
    expect(countText(document.body.textContent ?? "", KEPT_UNDO_STORAGE_FULL_TITLE)).toBe(1);
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.focusHistory)).toBe(oldFocusRaw);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(oldDeletedRaw);

    allowStorageWrites();
    await React.act(async () => {
      buttonByText("Save focus clear", container).click();
    });
    expect(saved).toBe(true);
    const newFocusRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.focusHistory);
    expect(newFocusRaw).not.toBeNull();
    expect(newFocusRaw).not.toBe(oldFocusRaw);
    expect(newFocusRaw).toContain("f-new");
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
  });

  it("keeps every copy when Clear all cannot save the safety copy, then clears after storage frees", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const oldDeletedRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    const oldReviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const container = await mountCard();
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);

    failAllStorageWrites();
    await React.act(async () => {
      byData<HTMLButtonElement>("data-kept-undo-clear-all", container)!.click();
    });
    await React.act(async () => {
      buttonByText("Clear all copies", document.querySelector("dialog[open]")!).click();
    });
    expect(byData("data-kept-undo-all-message", container)?.textContent).toBe(
      KEPT_UNDO_STORAGE_FULL_MESSAGE,
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(oldDeletedRaw);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(oldReviewRaw);
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(byData("data-kept-undo-undo-clear", container)).toBeNull();
    expect(byData("data-kept-undo-storage-full-guidance", container)?.textContent).toBe(
      keptUndoStorageFullGuidance(true),
    );

    allowStorageWrites();
    await React.act(async () => {
      byData<HTMLButtonElement>("data-kept-undo-clear-all", container)!.click();
    });
    await React.act(async () => {
      buttonByText("Clear all copies", document.querySelector("dialog[open]")!).click();
    });
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(byData("data-kept-undo-all-message", container)?.textContent).toBe(
      "Cleared 2 active copies.",
    );
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(byData("data-kept-undo-undo-clear", container)).not.toBeNull();
    expect(byData("data-kept-undo-storage-full-guidance", container)).toBeNull();
  });

  it("shows free-space guidance after a failed save with no copies, then clears it after a save works", async () => {
    seedStorage(buildKeptUndoBaseStorage(new Date(), []));
    const container = await mountCard();
    const guidance = () => byData("data-kept-undo-storage-full-guidance", container);
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(guidance()).toBeNull();

    failAllStorageWrites();
    await React.act(async () => {
      writeLocalStorageValue("probe-storage-key", "one");
    });
    expect(guidance()?.textContent).toBe(keptUndoStorageFullGuidance(false));
    expect(byData("data-kept-undo-clear-all", container)).toBeNull();
    expect(window.localStorage.getItem("probe-storage-key")).toBeNull();

    allowStorageWrites();
    await React.act(async () => {
      writeLocalStorageValue("probe-storage-key", "two");
    });
    expect(guidance()).toBeNull();
    expect(window.localStorage.getItem("probe-storage-key")).toBe("two");
  });

  it("keeps the free-space guidance after a reload while storage is still full", async () => {
    seedStorage(buildKeptUndoBaseStorage(new Date(), []));
    const first = await mountCard();
    const guidance = (scope: ParentNode) =>
      byData("data-kept-undo-storage-full-guidance", scope);
    expect(guidance(first)).toBeNull();

    failLocalStorageWrites();
    await React.act(async () => {
      writeLocalStorageValue("probe-storage-key", "one");
    });
    expect(guidance(first)?.textContent).toBe(keptUndoStorageFullGuidance(false));
    expect(window.sessionStorage.getItem(STORAGE_FULL_SESSION_KEY)).toBe("1");
    expect(window.localStorage.getItem("probe-storage-key")).toBeNull();

    await unmountLastRoot();
    const reloaded = await mount(React.createElement(KeptUndoRecoveryCard));
    expect(guidance(reloaded)?.textContent).toBe(keptUndoStorageFullGuidance(false));
    expect(window.localStorage.getItem("probe-storage-key")).toBeNull();

    allowStorageWrites();
  });

  it("clears the free-space guidance after a shared save works following a reload", async () => {
    seedStorage(buildKeptUndoBaseStorage(new Date(), []));
    const first = await mountCard();
    const guidance = (scope: ParentNode) =>
      byData("data-kept-undo-storage-full-guidance", scope);
    failLocalStorageWrites();
    await React.act(async () => {
      writeLocalStorageValue("probe-storage-key", "one");
    });
    expect(guidance(first)?.textContent).toBe(keptUndoStorageFullGuidance(false));

    await unmountLastRoot();
    const reloaded = await mount(React.createElement(KeptUndoRecoveryCard));
    expect(guidance(reloaded)?.textContent).toBe(keptUndoStorageFullGuidance(false));

    allowStorageWrites();
    await React.act(async () => {
      writeLocalStorageValue("probe-storage-key", "two");
    });
    expect(guidance(reloaded)).toBeNull();
    expect(window.localStorage.getItem("probe-storage-key")).toBe("two");
    expect(window.sessionStorage.getItem(STORAGE_FULL_SESSION_KEY)).toBeNull();
  });

  it("clears the free-space guidance after a successful kept Undo save following a reload", async () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", new Date(now.getTime() - 60 * 60 * 1000));
    const focus = buildKeptUndoScenario("focusHistory", new Date(now.getTime() - 90 * 60 * 1000));
    seedStorage(deleted.storage);
    window.localStorage.setItem(KEPT_UNDO_KEYS.focusHistory, focus.storage[focus.copyKey]!);
    const oldFocusRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.focusHistory);
    let saved = false;
    const newFocus: FocusLogEntry = {
      id: "f-new",
      itemId: "milk",
      itemTitle: "Milk",
      minutes: 15,
      finishedAt: new Date(now.getTime() - 10 * 60 * 1000).toISOString(),
    };
    function SaveAction() {
      const app = useApp();
      return React.createElement(
        "button",
        {
          type: "button",
          onClick: () => {
            saved = app.recordFocusHistoryClear([newFocus]);
          },
        },
        "Save focus clear",
      );
    }
    const tree = () =>
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(
            React.Fragment,
            null,
            React.createElement(SaveAction),
            React.createElement(KeptUndoRecoveryCard),
          ),
        ),
      );
    const first = await mount(tree());
    expect(first.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(byData("data-kept-undo-storage-full-guidance", first)).toBeNull();

    failLocalStorageWrites();
    await React.act(async () => {
      buttonByText("Save focus clear", first).click();
    });
    expect(saved).toBe(false);
    expect(byData("data-kept-undo-storage-full-guidance", first)?.textContent).toBe(
      keptUndoStorageFullGuidance(true),
    );
    expect(window.sessionStorage.getItem(STORAGE_FULL_SESSION_KEY)).toBe("1");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.focusHistory)).toBe(oldFocusRaw);

    await unmountLastRoot();
    const reloaded = await mount(tree());
    expect(byData("data-kept-undo-storage-full-guidance", reloaded)?.textContent).toBe(
      keptUndoStorageFullGuidance(true),
    );
    expect(reloaded.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);

    allowStorageWrites();
    await React.act(async () => {
      buttonByText("Save focus clear", reloaded).click();
    });
    expect(saved).toBe(true);
    expect(byData("data-kept-undo-storage-full-guidance", reloaded)).toBeNull();
    expect(window.sessionStorage.getItem(STORAGE_FULL_SESSION_KEY)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.focusHistory)).not.toBe(oldFocusRaw);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.focusHistory)).toContain("f-new");
    expect(reloaded.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
  });

  it("keeps the safety copy and visible copies when Undo clear cannot write, then restores after storage frees", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    const oldDeletedRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    const rawReview = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const clear = container.querySelector(
      'button[aria-label="Clear kept Undo: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!clear) throw new Error("missing row Clear button");
    await React.act(async () => {
      clear.click();
    });
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(1);
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(byData("data-kept-undo-undo-clear", container)).not.toBeNull();

    failAllStorageWrites();
    const undoClear = byData<HTMLButtonElement>("data-kept-undo-undo-clear", container)!;
    undoClear.focus();
    await React.act(async () => {
      undoClear.click();
    });
    expect(byData("data-kept-undo-all-message", container)?.textContent).toBe(
      KEPT_UNDO_STORAGE_FULL_MESSAGE,
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(1);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(oldDeletedRaw);
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(byData("data-kept-undo-undo-clear", container)).toBe(undoClear);
    expect(document.activeElement).toBe(undoClear);

    allowStorageWrites();
    await React.act(async () => {
      undoClear.click();
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(rawReview);
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(byData("data-kept-undo-all-message", container)?.textContent).toBe(
      "Restored 1 cleared copy.",
    );
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(byData("data-kept-undo-undo-clear", container)).toBeNull();
    expect(document.activeElement).toBe(
      byData("data-kept-undo-all-message", container),
    );
  });

  it("shows one message and keeps the earlier summary when a shopping trip save fails", async () => {
    const now = new Date();
    const base = buildKeptUndoScenario("deletedItem", now);
    seedStorage(base.storage);
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({
        items: [makeScenarioItem(now, { quantity: 0, lowStockThreshold: 1 })],
        reset: emptyReset(now),
      }),
    );
    const oldSummary = buildKeptUndoScenario("shoppingTrip", now);
    const oldSummaryRaw = oldSummary.storage[SHOPPING_TRIP_SUMMARY_STORAGE_KEY]!;
    const latest: { current: PantryShoppingState | null } = { current: null };
    function ShoppingProbe() {
      latest.current = usePantryShopping(new Date());
      return null;
    }
    await mount(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(ShoppingProbe),
        ),
      ),
    );
    await React.act(async () => {
      latest.current!.startTrip();
    });
    const row = latest.current!.shopping.find((entry) => entry.group !== "restock");
    if (!row) throw new Error("missing shopping row");
    await React.act(async () => {
      latest.current!.toggleTripRow(row);
    });
    expect(latest.current!.tripReady).toBe(true);
    window.localStorage.setItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY, oldSummaryRaw);
    await React.act(async () => {
      window.dispatchEvent(new Event(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT));
    });
    const previousSummary = latest.current!.tripSummary;
    expect(previousSummary).not.toBeNull();

    failAllStorageWrites();
    await React.act(async () => {
      latest.current!.completeTrip();
    });
    expect(countText(document.body.textContent ?? "", KEPT_UNDO_STORAGE_FULL_MESSAGE)).toBe(1);
    expect(latest.current!.tripSummary).toBe(previousSummary);
    expect(window.localStorage.getItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBe(oldSummaryRaw);
  });

  it("rolls back earlier copies when Undo clear fails on a later write", () => {
    const data = new Map<string, string>();
    const removed: string[] = [];
    const storage = {
      getItem(key: string) {
        return data.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        if (key === KEPT_UNDO_KEYS.reviewLog) {
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        }
        data.set(key, value);
      },
      removeItem(key: string) {
        removed.push(key);
        data.delete(key);
      },
    };
    const snapshot: ClearedUndoSnapshot = {
      kind: "all",
      clearedAt: 1000,
      copies: [
        { key: KEPT_UNDO_KEYS.deletedItem, raw: '{"deleted":1}' },
        { key: KEPT_UNDO_KEYS.reviewLog, raw: '{"review":1}' },
      ],
      skipped: [],
    };
    const result = restoreClearedUndoSnapshot(storage, snapshot);
    expect(result.storageFailed).toBe(true);
    expect(result.restoredKeys).toEqual([]);
    expect(result.keptKeys).toEqual([]);
    expect(data.has(KEPT_UNDO_KEYS.deletedItem)).toBe(false);
    expect(removed).toContain(KEPT_UNDO_KEYS.deletedItem);
  });

  it("keeps one copy when a row Clear cannot save the safety copy", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const oldReviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const container = await mountCard();
    const clear = container.querySelector(
      'button[aria-label="Clear kept Undo: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!clear) throw new Error("missing row Clear button");

    failAllStorageWrites();
    await React.act(async () => {
      clear.click();
    });
    expect(byData("data-kept-undo-all-message", container)?.textContent).toBe(
      KEPT_UNDO_STORAGE_FULL_MESSAGE,
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(oldReviewRaw);
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(byData("data-kept-undo-undo-clear", container)).toBeNull();
  });

  it("shows the same storage-full message and keeps copies when a skip-list write fails", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const oldReviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const oldDeletedRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    const container = await mountCard();
    await React.act(async () => {
      byData<HTMLButtonElement>("data-kept-undo-batch-preview-toggle", container)!.click();
    });
    const reviewRow = container.querySelector('[data-kept-undo-batch-row="reviewLog"]');
    if (!reviewRow) throw new Error("missing review batch row");
    const skipButton = () =>
      reviewRow.querySelector<HTMLButtonElement>("[data-kept-undo-batch-row-skip]")!;

    failAllStorageWrites();
    await React.act(async () => {
      skipButton().click();
    });
    expect(byData("data-kept-undo-all-message", container)?.textContent).toBe(
      KEPT_UNDO_STORAGE_FULL_MESSAGE,
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(oldReviewRaw);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(oldDeletedRaw);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    // The skip still applies on this screen, and the copy stays listed.
    expect(reviewRow.querySelector("[data-kept-undo-batch-skipped-badge]")).not.toBeNull();
    expect(byData("data-kept-undo-storage-full-guidance", container)?.textContent).toBe(
      keptUndoStorageFullGuidance(true),
    );

    allowStorageWrites();
    await React.act(async () => {
      skipButton().click();
    });
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(byData("data-kept-undo-storage-full-guidance", container)).toBeNull();
    await React.act(async () => {
      skipButton().click();
    });
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
  });

  it("shows the same storage-full message and keeps the pending run when its save fails", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const oldReviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const oldDeletedRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    const container = await mountCard();

    // Fail the batch's own review read so Undo all stops at Review with
    // Deleted waiting, then fail every session-storage write.
    let reviewReads = 0;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      if (this === window.localStorage && key === KEPT_UNDO_KEYS.reviewLog) {
        reviewReads += 1;
        if (reviewReads === 2) {
          Storage.prototype.getItem = originalGetItem;
          throw new Error("Storage blocked");
        }
      }
      return originalGetItem.call(this, key);
    };
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      if (this === window.sessionStorage) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    };
    await React.act(async () => {
      buttonByText("Undo all", container).click();
    });
    Storage.prototype.getItem = originalGetItem;
    Storage.prototype.setItem = originalSetItem;

    expect(byData("data-kept-undo-all-message", container)?.textContent).toBe(
      KEPT_UNDO_STORAGE_FULL_MESSAGE,
    );
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(oldReviewRaw);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(oldDeletedRaw);
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(buttonByText("Continue", container)).not.toBeNull();
  });

  it("keeps the storage-full message after a stopped batch result when the skip save fails", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const oldReviewRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
    const oldDeletedRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    const container = await mountCard();

    let reviewReads = 0;
    Storage.prototype.getItem = function (this: Storage, key: string) {
      if (this === window.localStorage && key === KEPT_UNDO_KEYS.reviewLog) {
        reviewReads += 1;
        if (reviewReads === 2) {
          Storage.prototype.getItem = originalGetItem;
          throw new Error("Storage blocked");
        }
      }
      return originalGetItem.call(this, key);
    };
    Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
      if (this === window.localStorage) {
        throw new DOMException("Quota exceeded", "QuotaExceededError");
      }
      return originalSetItem.call(this, key, value);
    };
    await React.act(async () => {
      buttonByText("Undo all", container).click();
    });
    Storage.prototype.getItem = originalGetItem;
    Storage.prototype.setItem = originalSetItem;

    const message = byData("data-kept-undo-all-message", container)?.textContent ?? "";
    const stopped =
      "Undid 0 of 2. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment.";
    expect(message).toBe(`${stopped} ${KEPT_UNDO_STORAGE_FULL_MESSAGE}`);
    expect(countText(message, KEPT_UNDO_STORAGE_FULL_MESSAGE)).toBe(1);
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBe(oldReviewRaw);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(oldDeletedRaw);
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(buttonByText("Continue", container)).not.toBeNull();
    expect(byData("data-kept-undo-storage-full-guidance", container)?.textContent).toBe(
      keptUndoStorageFullGuidance(true),
    );
    expect(window.sessionStorage.getItem(STORAGE_FULL_SESSION_KEY)).toBe("1");

    // A reload restores the pending run from sessionStorage and keeps the note
    // while localStorage still refuses writes.
    await unmountLastRoot();
    failLocalStorageWrites();
    const reloaded = await mountCard();
    expect(byData("data-kept-undo-storage-full-guidance", reloaded)?.textContent).toBe(
      keptUndoStorageFullGuidance(true),
    );
    expect(window.sessionStorage.getItem(STORAGE_FULL_SESSION_KEY)).toBe("1");
    expect(window.sessionStorage.getItem(PENDING_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(buttonByText("Continue", reloaded)).not.toBeNull();
    allowStorageWrites();
  });

  it("keeps Clear old copies visible with only a safety copy and blocks it under another tab's claim", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    const message = () => byData("data-kept-undo-all-message", container);
    await React.act(async () => {
      byData<HTMLButtonElement>("data-kept-undo-clear-all", container)!.click();
    });
    let dialog = document.querySelector("dialog[open]")!;
    await React.act(async () => {
      buttonByText("Clear all copies", dialog).click();
    });
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(message()?.textContent).toBe("Cleared 2 active copies.");

    const oldButton = () =>
      byData<HTMLButtonElement>("data-kept-undo-clear-old-copies", container);
    expect(oldButton()).not.toBeNull();
    expect(byData("data-kept-undo-old-copies-row", container)).not.toBeNull();
    const summary = measureOldKeptUndoCopies(getBrowserUndoStorage());
    expect(summary.copies).toBe(2);
    expect(oldButton()!.textContent).toContain(oldCopiesButtonText(summary));

    window.localStorage.setItem(
      UNDO_ALL_CLAIM_STORAGE_KEY,
      JSON.stringify({ version: 1, owner: "other-tab", expiresAt: Date.now() + 8000 }),
    );
    await React.act(async () => {
      oldButton()!.click();
    });
    dialog = document.querySelector("dialog[open]")!;
    await React.act(async () => {
      buttonByText("Clear old copies", dialog).click();
    });
    expect(message()?.textContent).toBe(batchBusyMessage());
    expect(oldButton()).not.toBeNull();
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).not.toBeNull();
    expect(document.activeElement).toBe(message());

    window.localStorage.removeItem(UNDO_ALL_CLAIM_STORAGE_KEY);
    await React.act(async () => {
      oldButton()!.click();
    });
    dialog = document.querySelector("dialog[open]")!;
    await React.act(async () => {
      buttonByText("Clear old copies", dialog).click();
    });
    expect(oldButton()).toBeNull();
    expect(message()?.textContent).toBe(clearedOldCopiesMessage(summary));
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
  });

  it("shows Clear old copies with count and size, frees space when full, and keeps focus", async () => {
    const now = new Date();
    seedStorage(combinedStorage(now));
    const container = await mountCard();
    const summary = measureOldKeptUndoCopies(getBrowserUndoStorage());
    expect(summary.copies).toBe(2);
    const clearOld = byData<HTMLButtonElement>("data-kept-undo-clear-old-copies", container)!;
    expect(clearOld.textContent).toContain(oldCopiesButtonText(summary));

    clearOld.focus();
    await React.act(async () => {
      clearOld.click();
    });
    let dialog = document.querySelector("dialog[open]")!;
    expect(dialog.textContent).toContain(clearOldCopiesDialogDescription(summary));
    await React.act(async () => {
      buttonByText("Cancel", dialog).click();
    });
    expect(document.activeElement).toBe(clearOld);
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(2);

    failAllStorageWrites();
    await React.act(async () => {
      clearOld.click();
    });
    dialog = document.querySelector("dialog[open]")!;
    await React.act(async () => {
      buttonByText("Clear old copies", dialog).click();
    });
    expect(container.querySelectorAll("[data-kept-undo-history-row]")).toHaveLength(0);
    expect(byData("data-kept-undo-all-message", container)?.textContent).toBe(
      clearedOldCopiesMessage(summary),
    );
    expect(byData("data-kept-undo-clear-old-copies", container)).toBeNull();
    for (const key of Object.values(KEPT_UNDO_KEYS)) {
      expect(window.localStorage.getItem(key)).toBeNull();
    }
    expect(window.localStorage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY)).toBeNull();
    expect(document.activeElement).toBe(
      byData("data-kept-undo-all-message", container),
    );
    allowStorageWrites();
  });
});
