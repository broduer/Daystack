// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { KeptUndoNotices } from "../components/kept-undo-notices";
import { KeptUndoRecoveryCard } from "../components/kept-undo-recovery-card";
import { ToastProvider } from "../components/ui/toast";
import { getBrowserUndoStorage, notifyBrowserStorageKey } from "../lib/browser-storage";
import { toDateInputValue } from "../lib/dates";
import {
  cardEditUndoStore,
  createCardEditUndoRecord,
  createDeletedItemUndoRecord,
  deletedItemUndoStore,
} from "../lib/kept-action-undo";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { keptUndoCopyToken } from "../lib/kept-undo";
import {
  emptyRestockState,
  type ShoppingItem,
} from "../lib/pantry";
import {
  completeShoppingTrip,
  type PantryDataState,
} from "../lib/pantry-actions";
import {
  pantrySectionStorageKey,
  serializePantrySection,
  type PantrySectionName,
} from "../lib/pantry-store";
import {
  createReminderClearUndoRecord,
  reminderClearUndoStore,
} from "../lib/reminder-clear-undo";
import {
  REMINDER_HISTORY_LIMIT,
  REMINDER_HISTORY_STORAGE_KEY,
  reminderOccurrenceId,
  serializeReminderHistory,
  type ReminderHistoryEntry,
} from "../lib/reminder-history";
import {
  createReviewClearUndoRecord,
  persistStoredReviewClearUndo,
} from "../lib/review-clear-undo";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  serializeReviewMoveLog,
  type ReviewMoveLogEntry,
} from "../lib/review-log";
import {
  createRestoreUndoRecord,
  persistStoredRestoreUndo,
  RESTORE_UNDO_STORAGE_KEY,
} from "../lib/restore-undo";
import { emptyShoppingState } from "../lib/shopping";
import {
  persistStoredShoppingTripSummary,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
} from "../lib/shopping-trip";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import type { LocalBackupState } from "../lib/backup-restore";
import type { Item } from "../lib/types";
import { buildKeptUndoScenario } from "./helpers/kept-undo-scenarios";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const roots: Root[] = [];

function makeItem(overrides: Partial<Item> = {}): Item {
  const now = new Date().toISOString();
  return {
    id: "task",
    title: "Task",
    category: "Home",
    nextAction: "Do the next step.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: now,
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: null,
    ...overrides,
  };
}

function seedItems(items: Item[], now = new Date()): void {
  window.localStorage.setItem(
    STORAGE_KEY,
    serializePersisted({ items, reset: emptyReset(now) }),
  );
}

function readStoredItems(): Item[] {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  const parsed = JSON.parse(raw) as { items?: Item[] };
  return parsed.items ?? [];
}

function seedPantrySections(data: PantryDataState): void {
  for (const section of ["itemHistory", "restockState", "shoppingState"] as const) {
    const value = data[section];
    window.localStorage.setItem(
      pantrySectionStorageKey(section as PantrySectionName),
      serializePantrySection(section, value),
    );
  }
}

async function mountTree(element: React.ReactElement): Promise<HTMLDivElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  await React.act(async () => {
    root.render(element);
  });
  return container;
}

type AppApi = ReturnType<typeof useApp>;

async function mountApp(options: {
  notices?: boolean;
  recovery?: boolean;
  toast?: boolean;
  onApp?: (app: AppApi) => void;
} = {}) {
  const captured: { app: AppApi | null } = { app: null };
  function Probe() {
    const app = useApp();
    captured.app = app;
    options.onApp?.(app);
    return null;
  }
  const tree = React.createElement(
    AppProvider,
    null,
    React.createElement(Probe),
    options.notices ? React.createElement(KeptUndoNotices) : null,
    options.recovery ? React.createElement(KeptUndoRecoveryCard) : null,
  );
  const container = await mountTree(
    options.toast === false ? tree : React.createElement(ToastProvider, null, tree),
  );
  if (!captured.app?.hydrated) throw new Error("app did not hydrate");
  return {
    container,
    get app(): AppApi {
      if (!captured.app) throw new Error("missing app");
      return captured.app;
    },
  };
}

function buttonByText(text: string, scope: ParentNode = document.body): HTMLButtonElement {
  const match = Array.from(scope.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Missing button: ${text}`);
  return match;
}

function noticeNodes(scope: ParentNode): Element[] {
  return Array.from(scope.querySelectorAll("[data-kept-undo-notice]"));
}

function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  while (roots.length > 0) {
    const root = roots.pop()!;
    await React.act(async () => {
      root.unmount();
    });
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
});

function reviewEntry(now: number): ReviewMoveLogEntry {
  return {
    id: "move-1",
    movedAt: new Date(now - 2 * HOUR).toISOString(),
    itemId: "card-1",
    itemTitle: "Card 1",
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
}

const EMPTY_SECTIONS: LocalBackupState = {
  focusHistory: [],
  savedSearches: [],
  itemHistory: [],
  reminderHistory: [],
  restockState: emptyRestockState(),
  shoppingState: emptyShoppingState(),
  reviewMoveLog: [],
  focusGoalMinutes: 30,
  heatmapRange: 30,
  calendarReminderMinutes: 60,
};

describe("Recovery Undo for every slot kind after a reload", () => {
  it("restores an action copy and clears its Recovery row", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({
      id: "milk",
      title: "Milk",
      category: "Food",
      quantity: 1,
      unit: "L",
      locationHint: "Fridge",
      lowStockThreshold: 1,
    });
    seedItems([]);
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - HOUR),
      ),
    );

    const session = await mountApp({ recovery: true });
    expect(session.container.textContent).toContain("Deleted Pantry item");
    const undo = session.container.querySelector(
      'button[aria-label="Undo kept copy: Deleted Pantry item"]',
    ) as HTMLButtonElement | null;
    if (!undo) throw new Error("missing Recovery Undo button");
    expect(undo.disabled).toBe(false);

    await React.act(async () => {
      undo.click();
    });

    expect(readStoredItems().some((item) => item.id === "milk")).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(session.container.textContent).not.toContain("Deleted Pantry item");
    expect(document.body.textContent).toContain("Item restored");
  });

  it("restores a cleared-log copy and clears its Recovery row", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    window.localStorage.setItem(REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog([]));
    persistStoredReviewClearUndo(
      storage,
      createReviewClearUndoRecord([reviewEntry(now)], new Date(now - 2 * HOUR)),
    );

    const session = await mountApp({ recovery: true });
    expect(session.container.textContent).toContain("Review move log clear");
    expect(session.container.textContent).toContain("Restores 1 cleared move in the Week review move log.");
    const undo = session.container.querySelector(
      'button[aria-label="Undo kept copy: Review move log clear"]',
    ) as HTMLButtonElement | null;
    if (!undo) throw new Error("missing Recovery Undo button");
    await React.act(async () => {
      undo.click();
    });

    expect(session.app.reviewLog.map((entry) => entry.id)).toEqual(["move-1"]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(session.container.textContent).not.toContain("Review move log clear");
    expect(document.body.textContent).toContain("Move log restored");
  });

  it("restores a pre-restore snapshot and clears its Recovery row", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const restored = makeItem({ id: "restored", title: "Restored card", nextAction: "Back again." });
    const current = makeItem({ id: "current", title: "Current card" });
    seedItems([current]);
    persistStoredRestoreUndo(
      storage,
      createRestoreUndoRecord(
        { items: [restored], reset: emptyReset(new Date(now - HOUR)) },
        EMPTY_SECTIONS,
        new Date(now - HOUR),
      ),
    );

    const session = await mountApp({ recovery: true });
    expect(session.container.textContent).toContain("Restore undo");
    const undo = session.container.querySelector(
      'button[aria-label="Undo kept copy: Restore undo"]',
    ) as HTMLButtonElement | null;
    if (!undo) throw new Error("missing Recovery Undo button");
    expect(undo.disabled).toBe(false);
    await React.act(async () => {
      undo.click();
    });

    const restoredItems = readStoredItems();
    expect(restoredItems.map((item) => item.id)).toEqual(["restored"]);
    expect(window.localStorage.getItem(RESTORE_UNDO_STORAGE_KEY)).toBeNull();
    expect(session.container.textContent).not.toContain("Restore undo");
    expect(document.body.textContent).toContain("Restore undone");
  });

  it("restores a completed shopping trip and clears its Recovery row", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const pasta = makeItem({
      id: "pasta",
      title: "Pasta",
      category: "Food",
      nextAction: "Cook it.",
      locationHint: "Cupboard",
      quantity: 0,
      unit: "box",
      lowStockThreshold: 2,
      expiresAt: new Date(now + 5 * DAY).toISOString(),
    });
    const row: ShoppingItem = {
      key: "pasta",
      title: "Pasta",
      quantity: 0,
      unit: "box",
      group: "low",
      reasons: ["Low stock"],
    };
    const data: PantryDataState = {
      items: [pasta],
      restockState: emptyRestockState(),
      itemHistory: [],
      shoppingState: emptyShoppingState(),
    };
    let nextId = 0;
    const outcome = completeShoppingTrip(
      data,
      [{ entry: row, newExpiry: toDateInputValue(new Date(now + 7 * DAY)), quantity: 2 }],
      new Date(now),
      () => `trip-${++nextId}`,
    );
    if (!outcome) throw new Error("trip did not complete");
    seedItems(outcome.data.items);
    seedPantrySections(outcome.data);
    persistStoredShoppingTripSummary(storage, {
      summary: outcome.result,
      completedAt: new Date(now - HOUR).toISOString(),
    });

    const session = await mountApp({ recovery: true });
    expect(session.container.textContent).toContain("Shopping trip");
    const undo = session.container.querySelector(
      'button[aria-label="Undo kept copy: Shopping trip"]',
    ) as HTMLButtonElement | null;
    if (!undo) throw new Error("missing Recovery Undo button");
    expect(undo.disabled).toBe(false);
    await React.act(async () => {
      undo.click();
    });

    expect(readStoredItems().find((item) => item.id === "pasta")?.quantity).toBe(0);
    expect(window.localStorage.getItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBeNull();
    expect(session.container.textContent).not.toContain("Shopping trip");
    expect(document.body.textContent).toContain("Shopping trip undone");
  });
});

describe("Recovery Undo refuses stale and expired copies and tells why", () => {
  it("refuses a stale copy token, leaves the newer copy in place, and still lets the newer copy undo", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    const eggs = makeItem({ id: "eggs", title: "Eggs", category: "Food", quantity: 6 });
    seedItems([eggs]);
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - HOUR),
      ),
    );

    const session = await mountApp({ recovery: true });
    const staleToken = session.app.getKeptUndoCopyToken("deletedItem");
    expect(staleToken).not.toBeNull();

    await React.act(async () => {
      session.app.deleteItem("eggs");
    });
    const outcome = session.app.undoKeptCopy("deletedItem", staleToken!);
    expect(outcome).toEqual({ undone: false, reason: "replaced" });

    // The newer copy stays, and the stale call overwrote neither copy nor data.
    const stored = JSON.parse(
      window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem) ?? "{}",
    ) as { title?: string };
    expect(stored.title).toBe("Eggs");
    expect(readStoredItems().some((item) => item.id === "eggs")).toBe(false);
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(false);
    expect(session.container.textContent).toContain(
      "Restores Deleted Pantry item “Eggs” and its stock.",
    );

    const undo = session.container.querySelector(
      'button[aria-label="Undo kept copy: Deleted Pantry item"]',
    ) as HTMLButtonElement | null;
    if (!undo) throw new Error("missing Recovery Undo button");
    await React.act(async () => {
      undo.click();
    });
    expect(readStoredItems().some((item) => item.id === "eggs")).toBe(true);
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(false);
  });

  it("refuses a copy another tab replaced before its storage event, then undoes the newer copy from Recovery", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    const eggs = makeItem({ id: "eggs", title: "Eggs", category: "Food", quantity: 6 });
    seedItems([]);
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 2 * HOUR),
      ),
    );

    const session = await mountApp({ recovery: true });
    const undo = session.container.querySelector(
      'button[aria-label="Undo kept copy: Deleted Pantry item"]',
    ) as HTMLButtonElement | null;
    if (!undo) throw new Error("missing Recovery Undo button");

    // Another tab saves a newer copy in the same slot, but this tab has not
    // received the storage event yet, so its Recovery row still holds the old token.
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: eggs, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 10 * 60 * 1000),
      ),
    );
    const newerRaw = window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem);
    expect(newerRaw).not.toBeNull();

    await React.act(async () => {
      undo.click();
    });
    expect(readStoredItems()).toEqual([]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBe(newerRaw);
    expect(document.body.textContent).toContain("Could not undo delete");
    expect(document.body.textContent).toContain(
      "A newer change replaced this copy. Nothing changed.",
    );

    // Once the storage event arrives, the newer copy shows in Recovery and undoes.
    await React.act(async () => {
      notifyBrowserStorageKey(KEPT_UNDO_KEYS.deletedItem, newerRaw!);
    });
    expect(session.container.textContent).toContain(
      "Restores Deleted Pantry item “Eggs” and its stock.",
    );
    const newerUndo = session.container.querySelector(
      'button[aria-label="Undo kept copy: Deleted Pantry item"]',
    ) as HTMLButtonElement | null;
    if (!newerUndo) throw new Error("missing newer Recovery Undo button");
    await React.act(async () => {
      newerUndo.click();
    });
    expect(readStoredItems().map((item) => item.id)).toEqual(["eggs"]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  });

  it("refuses an expired copy with an expiry reason and leaves data unchanged", async () => {
    vi.useFakeTimers();
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    vi.setSystemTime(base);
    try {
      const storage = getBrowserUndoStorage();
      if (!storage) throw new Error("missing storage");
      const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
      seedItems([]);
      deletedItemUndoStore.persist(
        storage,
        createDeletedItemUndoRecord(
          { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
          new Date(base - (DAY - 1000)),
        ),
      );

      const session = await mountApp({ recovery: true });
      expect(session.container.textContent).toContain("Deleted Pantry item");
      const undo = session.container.querySelector(
        'button[aria-label="Undo kept copy: Deleted Pantry item"]',
      ) as HTMLButtonElement | null;
      if (!undo) throw new Error("missing Recovery Undo button");
      expect(undo.disabled).toBe(false);

      // Move past 24 hours without firing timers, then press the still-visible Undo.
      vi.setSystemTime(base + 2000);
      await React.act(async () => {
        undo.click();
      });

      expect(readStoredItems()).toEqual([]);
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
      expect(document.body.textContent).toContain("Could not undo delete");
      expect(document.body.textContent).toContain(
        "The 24-hour Undo copy has expired. Nothing changed.",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Shared kept notices everywhere", () => {
  it("shows one notice per active copy and Undo clears that notice", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    seedItems([]);
    window.localStorage.setItem(REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog([]));
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 2 * HOUR),
      ),
    );
    persistStoredReviewClearUndo(
      storage,
      createReviewClearUndoRecord([reviewEntry(now)], new Date(now - HOUR)),
    );

    const session = await mountApp({ notices: true });
    const text = session.container.textContent ?? "";
    expect(noticeNodes(session.container)).toHaveLength(2);
    expect(occurrences(text, "Deleted “Milk” is kept for Undo for 24 hours.")).toBe(1);
    expect(occurrences(text, "1 cleared move is kept for Undo for 24 hours.")).toBe(1);

    await React.act(async () => {
      buttonByText("Undo delete", session.container).click();
    });
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
    expect(noticeNodes(session.container)).toHaveLength(1);
    expect(occurrences(session.container.textContent ?? "", "Deleted “Milk”")).toBe(0);
    expect(document.body.textContent).toContain("Item restored");

    await React.act(async () => {
      buttonByText("Undo clear", session.container).click();
    });
    expect(session.app.reviewLog.map((entry) => entry.id)).toEqual(["move-1"]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(noticeNodes(session.container)).toHaveLength(0);
    expect(session.container.querySelector("[data-kept-undo-notices]")).toBeNull();
    expect(document.body.textContent).toContain("Move log restored");
  });

  it("shows a restore notice with time left and Undo from the notice restores the backup", async () => {
    const scenario = buildKeptUndoScenario("restore", new Date());
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }

    const session = await mountApp({ notices: true });
    const notices = noticeNodes(session.container);
    expect(notices).toHaveLength(1);
    const notice = notices[0]!;
    expect(notice.textContent).toContain(
      "Restore backup (1 card) is kept for Undo for 24 hours.",
    );
    expect(notice.textContent).toContain("23h left");
    expect(notice.querySelector("[data-kept-undo-time-left]")?.textContent).toBe("23h left");

    await React.act(async () => {
      buttonByText("Undo restore", notice).click();
    });
    expect(readStoredItems().map((item) => item.id)).toEqual(["restored-card"]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.restore)).toBeNull();
    expect(noticeNodes(session.container)).toHaveLength(0);
    expect(document.body.textContent).toContain("Restore undone");
  });

  it("shows a shopping-trip notice with time left and Undo from the notice restores stock", async () => {
    const scenario = buildKeptUndoScenario("shoppingTrip", new Date());
    for (const [key, value] of Object.entries(scenario.storage)) {
      window.localStorage.setItem(key, value);
    }

    const session = await mountApp({ notices: true });
    const notices = noticeNodes(session.container);
    expect(notices).toHaveLength(1);
    const notice = notices[0]!;
    expect(notice.textContent).toContain(
      "Shopping trip (1 row) is kept for Undo for 24 hours.",
    );
    expect(notice.textContent).toContain("23h left");
    expect(notice.querySelector("[data-kept-undo-time-left]")?.textContent).toBe("23h left");

    await React.act(async () => {
      buttonByText("Undo trip", notice).click();
    });
    expect(readStoredItems().find((item) => item.id === "pasta")?.quantity).toBe(0);
    expect(window.localStorage.getItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY)).toBeNull();
    expect(noticeNodes(session.container)).toHaveLength(0);
    expect(document.body.textContent).toContain("Shopping trip undone");
  });

  it("removes restore and shopping-trip notices at their 24-hour expiry", async () => {
    vi.useFakeTimers();
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    vi.setSystemTime(base);
    try {
      const restore = buildKeptUndoScenario("restore", new Date(base));
      const trip = buildKeptUndoScenario("shoppingTrip", new Date(base));
      const nearExpiry = new Date(base - (DAY - 1000)).toISOString();
      for (const [key, value] of Object.entries(restore.storage)) {
        window.localStorage.setItem(key, value);
      }
      const restoreFile = JSON.parse(
        restore.storage[restore.copyKey],
      ) as { savedAt: string };
      restoreFile.savedAt = nearExpiry;
      window.localStorage.setItem(restore.copyKey, JSON.stringify(restoreFile));
      const tripFile = JSON.parse(trip.storage[trip.copyKey]) as {
        completedAt: string;
      };
      tripFile.completedAt = nearExpiry;
      window.localStorage.setItem(trip.copyKey, JSON.stringify(tripFile));

      const session = await mountApp({ notices: true });
      expect(noticeNodes(session.container)).toHaveLength(2);
      expect(session.container.textContent).toContain("Restore backup (1 card)");
      expect(session.container.textContent).toContain("Shopping trip (1 row)");
      expect(window.localStorage.getItem(restore.copyKey)).not.toBeNull();
      expect(window.localStorage.getItem(trip.copyKey)).not.toBeNull();

      vi.setSystemTime(base + 2000);
      await React.act(async () => {
        vi.advanceTimersByTime(2000);
      });

      expect(noticeNodes(session.container)).toHaveLength(0);
      expect(session.container.textContent).not.toContain("Restore backup (1 card)");
      expect(session.container.textContent).not.toContain("Shopping trip (1 row)");
      expect(window.localStorage.getItem(restore.copyKey)).toBeNull();
      expect(window.localStorage.getItem(trip.copyKey)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows one notice per copy in two open screens and Undo clears both screens", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    seedItems([]);
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - HOUR),
      ),
    );

    const screenA = await mountApp({ notices: true });
    const screenB = await mountApp({ notices: true });
    for (const screen of [screenA, screenB]) {
      expect(noticeNodes(screen.container)).toHaveLength(1);
      expect(
        occurrences(
          screen.container.textContent ?? "",
          "Deleted “Milk” is kept for Undo for 24 hours.",
        ),
      ).toBe(1);
      expect(
        screen.container.querySelectorAll('[data-kept-newest-undo]'),
      ).toHaveLength(1);
    }

    await React.act(async () => {
      buttonByText("Undo delete", screenA.container).click();
    });
    await React.act(async () => {});

    expect(noticeNodes(screenA.container)).toHaveLength(0);
    expect(noticeNodes(screenB.container)).toHaveLength(0);
    expect(screenB.container.querySelector("[data-kept-undo-notices]")).toBeNull();
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  });
});

describe("One Undo command for the newest kept copy", () => {
  it("names the newest action before running, undoes it, and leaves the older copy alone", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    const before = makeItem({ id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    seedItems([after]);
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 2 * HOUR),
      ),
    );
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(now - HOUR),
      ),
    );

    const session = await mountApp({ notices: true });
    const newestBar = session.container.querySelector("[data-kept-newest-undo]");
    if (!newestBar) throw new Error("missing newest copy command");
    expect(newestBar.textContent).toContain("Newest kept copy: Card edit to “Card B”");
    const newestButton = session.container.querySelector(
      'button[aria-label="Undo newest copy: Card edit to “Card B”"]',
    ) as HTMLButtonElement | null;
    if (!newestButton) throw new Error("missing newest copy button");

    await React.act(async () => {
      newestButton.click();
    });

    const items = readStoredItems();
    expect(items.find((item) => item.id === "b")?.nextAction).toBe("Old next step.");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
    expect(
      occurrences(
        session.container.textContent ?? "",
        "Deleted “Milk” is kept for Undo for 24 hours.",
      ),
    ).toBe(1);
    expect(session.container.textContent).toContain("Newest kept copy: Delete “Milk”");
    expect(document.body.textContent).toContain("Edit undone");

    await React.act(async () => {
      buttonByText("Undo delete", session.container).click();
    });
    expect(readStoredItems().find((item) => item.id === "milk")?.title).toBe("Milk");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
  });

  it("refuses a stale newest-copy command and keeps both copies intact", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const repeatCard = makeItem({
      id: "a",
      title: "Repeat card",
      repeatCycle: "weekly",
    });
    const other = makeItem({ id: "b", title: "Other card" });
    seedItems([repeatCard, other]);
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: other, after: other, historyEntryIds: [] },
        "Other card",
        new Date(now - 2 * HOUR),
      ),
    );

    const session = await mountApp({ notices: true });
    const shown = session.app.keptUndoActiveCopies[0];
    expect(shown?.id).toBe("cardEdit");
    const staleToken = keptUndoCopyToken(shown!);

    await React.act(async () => {
      session.app.quickRepeatAction("a", "pause");
    });
    const current = session.app.keptUndoActiveCopies[0];
    expect(current?.id).toBe("repeat");
    const outcome = session.app.undoNewestKeptCopy(staleToken);
    expect(outcome).toEqual({ undone: false, reason: "replaced" });

    // Neither copy is touched: the repeat copy stays newest and the card edit stays older.
    expect(session.app.items.find((item) => item.id === "a")?.repeatPaused).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.repeat)).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).not.toBeNull();

    let freshOutcome: { undone: boolean; reason?: string } | null = null;
    await React.act(async () => {
      freshOutcome = session.app.undoNewestKeptCopy(keptUndoCopyToken(current!));
    });
    expect(freshOutcome).toEqual({ undone: true });
    expect(Boolean(session.app.items.find((item) => item.id === "a")?.repeatPaused)).toBe(false);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.repeat)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).not.toBeNull();
  });
});

describe("shared kept notice time left for a fresh copy", () => {
  it("shows 24h left when a copy is created after the notices first mounted", async () => {
    vi.useFakeTimers();
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    vi.setSystemTime(base);
    try {
      seedItems([makeItem({ id: "eggs", title: "Eggs" })], new Date(base));
      const session = await mountApp({ notices: true });
      expect(noticeNodes(session.container)).toHaveLength(0);

      vi.setSystemTime(base + 5_000);
      await React.act(async () => {
        session.app.deleteItem("eggs");
      });

      const notice = noticeNodes(session.container)[0];
      expect(notice).toBeDefined();
      const timeLeft = notice!.querySelector("[data-kept-undo-time-left]")?.textContent;
      expect(timeLeft).toBe("24h left");
      expect(notice!.textContent).not.toContain("24h 1m");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Recovery Undo history and Undo all", () => {
  it("lists Undo history newest first with made time, and Undo all restores every copy", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    const before = makeItem({ id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    seedItems([after]);
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 2 * HOUR),
      ),
    );
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(now - HOUR),
      ),
    );

    const session = await mountApp({ recovery: true });
    const rows = Array.from(
      session.container.querySelectorAll("[data-kept-undo-history-row]"),
    );
    expect(rows.map((row) => row.getAttribute("data-kept-undo-history-row"))).toEqual([
      "cardEdit",
      "deletedItem",
    ]);
    for (const row of rows) {
      expect(row.querySelector("[data-kept-undo-made]")?.textContent).toMatch(/^Made /);
      expect(row.textContent).toMatch(/left/);
    }

    await React.act(async () => {
      buttonByText("Undo all", session.container).click();
    });

    expect(
      session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe("2 kept copies undone.");
    expect(document.body.textContent).toContain("Kept copies undone");
    expect(readStoredItems().find((item) => item.id === "b")?.nextAction).toBe("Old next step.");
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(session.container.querySelector("[data-kept-undo-history-row]")).toBeNull();
    expect(
      Array.from(session.container.querySelectorAll("button")).some(
        (button) => button.textContent?.trim() === "Undo all",
      ),
    ).toBe(false);

    // A later copy clears the stale Undo all message and shows in the history again.
    await React.act(async () => {
      cardEditUndoStore.persist(
        storage,
        createCardEditUndoRecord(
          { itemId: "b", previous: after, after: before, historyEntryIds: [] },
          "Card B",
          new Date(now - 5 * 60 * 1000),
        ),
      );
      notifyBrowserStorageKey(KEPT_UNDO_KEYS.cardEdit, storage.getItem(KEPT_UNDO_KEYS.cardEdit));
    });
    expect(session.container.querySelector("[data-kept-undo-all-message]")).toBeNull();
    expect(session.container.querySelector("[data-kept-undo-history-row]")).not.toBeNull();
  });

  it("stops Undo all at the first copy that cannot restore, says why, and leaves later copies", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    const before = makeItem({ id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    const clearedEntries: ReviewMoveLogEntry[] = [1, 2].map((index) => ({
      id: `move-old-${index}`,
      movedAt: new Date(now - 3 * HOUR - index * 60_000).toISOString(),
      itemId: `card-${index}`,
      itemTitle: `Card ${index}`,
      fromDate: "2026-12-20",
      toDate: "2026-12-23",
    }));
    const liveEntries: ReviewMoveLogEntry[] = Array.from({ length: 20 }, (_, index) => ({
      id: `move-new-${index}`,
      movedAt: new Date(now - index * 60_000).toISOString(),
      itemId: `new-${index}`,
      itemTitle: `New ${index}`,
      fromDate: "2026-12-20",
      toDate: "2026-12-23",
    }));
    seedItems([after]);
    window.localStorage.setItem(REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog(liveEntries));
    persistStoredReviewClearUndo(
      storage,
      createReviewClearUndoRecord(clearedEntries, new Date(now - 90 * 60 * 1000)),
    );
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 2 * HOUR),
      ),
    );
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(now - 30 * 60 * 1000),
      ),
    );

    const session = await mountApp({ recovery: true });
    const rows = Array.from(
      session.container.querySelectorAll("[data-kept-undo-history-row]"),
    );
    expect(rows.map((row) => row.getAttribute("data-kept-undo-history-row"))).toEqual([
      "cardEdit",
      "reviewLog",
      "deletedItem",
    ]);

    await React.act(async () => {
      buttonByText("Undo all", session.container).click();
    });

    expect(
      session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe(
      "Undid 1 of 3. Stopped at Review move log clear: The move log changed while Undo was running. Nothing changed.",
    );
    expect(document.body.textContent).toContain("Could not undo all copies");
    expect(readStoredItems().find((item) => item.id === "b")?.nextAction).toBe("Old next step.");
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(false);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
    expect(session.container.textContent).toContain("Restores Deleted Pantry item “Milk” and its stock.");
    expect(
      Array.from(session.container.querySelectorAll("button")).some(
        (button) => button.textContent?.trim() === "Undo all",
      ),
    ).toBe(false);

    // Continue skips the stopped copy and undoes the older usable copy.
    await React.act(async () => {
      buttonByText("Continue", session.container).click();
    });
    expect(
      session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe("Skipped Review move log clear. 1 kept copy undone.");
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(
      Array.from(session.container.querySelectorAll("button")).some(
        (button) => button.textContent?.trim() === "Continue",
      ),
    ).toBe(false);
  });

  it("skips two stopped copies with Continue and undoes the usable copy after them", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    const before = makeItem({ id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    const dueAt = new Date(now + 3 * HOUR).toISOString();
    const clearedMoves: ReviewMoveLogEntry[] = [1, 2].map((index) => ({
      id: `move-old-${index}`,
      movedAt: new Date(now - 3 * HOUR - index * 60_000).toISOString(),
      itemId: `card-${index}`,
      itemTitle: `Card ${index}`,
      fromDate: "2026-12-20",
      toDate: "2026-12-23",
    }));
    const liveMoves: ReviewMoveLogEntry[] = Array.from({ length: 20 }, (_, index) => ({
      id: `move-new-${index}`,
      movedAt: new Date(now - index * 60_000).toISOString(),
      itemId: `new-${index}`,
      itemTitle: `New ${index}`,
      fromDate: "2026-12-20",
      toDate: "2026-12-23",
    }));
    const clearedReminders: ReminderHistoryEntry[] = [1, 2].map((index) => ({
      id: reminderOccurrenceId(`rem-old-${index}`, dueAt),
      itemId: `rem-old-${index}`,
      itemTitle: `Old reminder ${index}`,
      dueAt,
      outcome: "shown",
      snoozedTo: null,
      occurredAt: new Date(now - 4 * HOUR - index * 60_000).toISOString(),
    }));
    const liveReminders: ReminderHistoryEntry[] = Array.from(
      { length: REMINDER_HISTORY_LIMIT },
      (_, index) => ({
        id: reminderOccurrenceId(`rem-new-${index}`, dueAt),
        itemId: `rem-new-${index}`,
        itemTitle: `New reminder ${index}`,
        dueAt,
        outcome: "shown" as const,
        snoozedTo: null,
        occurredAt: new Date(now - 10 * 60 * 1000 + index * 1000).toISOString(),
      }),
    );
    seedItems([after]);
    window.localStorage.setItem(REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog(liveMoves));
    window.localStorage.setItem(
      REMINDER_HISTORY_STORAGE_KEY,
      serializeReminderHistory(liveReminders),
    );
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(now - 30 * 60 * 1000),
      ),
    );
    persistStoredReviewClearUndo(
      storage,
      createReviewClearUndoRecord(clearedMoves, new Date(now - HOUR)),
    );
    reminderClearUndoStore.persist(
      storage,
      createReminderClearUndoRecord(clearedReminders, new Date(now - 2 * HOUR)),
    );
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 3 * HOUR),
      ),
    );

    const session = await mountApp({ recovery: true });
    const rows = Array.from(
      session.container.querySelectorAll("[data-kept-undo-history-row]"),
    );
    expect(rows.map((row) => row.getAttribute("data-kept-undo-history-row"))).toEqual([
      "cardEdit",
      "reviewLog",
      "reminderHistory",
      "deletedItem",
    ]);

    await React.act(async () => {
      buttonByText("Undo all", session.container).click();
    });
    expect(
      session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe(
      "Undid 1 of 4. Stopped at Review move log clear: The move log changed while Undo was running. Nothing changed.",
    );
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(false);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();

    await React.act(async () => {
      buttonByText("Continue", session.container).click();
    });
    expect(
      session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe(
      "Undid 0 of 2. Skipped Review move log clear. Stopped at Reminder history clear: Reminder history changed while Undo was running. Nothing changed.",
    );
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(false);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reminderHistory)).toBeNull();

    await React.act(async () => {
      buttonByText("Continue", session.container).click();
    });
    expect(
      session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe("Skipped Review move log clear and Reminder history clear. 1 kept copy undone.");
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(true);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(
      Array.from(session.container.querySelectorAll("button")).some((button) => {
        const text = button.textContent?.trim();
        return text === "Continue" || text === "Undo all";
      }),
    ).toBe(false);
  });

  it("does not undo a newer copy or retry the skipped copy after Continue", async () => {
    const now = Date.now();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing storage");
    const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
    const before = makeItem({ id: "b", title: "Card B", nextAction: "Old next step." });
    const after = { ...before, nextAction: "New next step." };
    const newerBefore = { ...before, nextAction: "Earlier next step." };
    const clearedEntries: ReviewMoveLogEntry[] = [
      {
        id: "move-old",
        movedAt: new Date(now - 3 * HOUR).toISOString(),
        itemId: "card-1",
        itemTitle: "Card 1",
        fromDate: "2026-12-20",
        toDate: "2026-12-23",
      },
    ];
    const liveEntries: ReviewMoveLogEntry[] = [
      {
        id: "move-new",
        movedAt: new Date(now - 2 * HOUR).toISOString(),
        itemId: "card-2",
        itemTitle: "Card 2",
        fromDate: "2026-12-20",
        toDate: "2026-12-23",
      },
    ];
    seedItems([after]);
    window.localStorage.setItem(REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog(liveEntries));
    persistStoredReviewClearUndo(
      storage,
      createReviewClearUndoRecord(clearedEntries, new Date(now - 10 * 60 * 1000)),
    );
    cardEditUndoStore.persist(
      storage,
      createCardEditUndoRecord(
        { itemId: "b", previous: before, after, historyEntryIds: [] },
        "Card B",
        new Date(now - 20 * 60 * 1000),
      ),
    );
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
        new Date(now - 2 * HOUR),
      ),
    );

    const session = await mountApp({ recovery: true });
    const rows = Array.from(
      session.container.querySelectorAll("[data-kept-undo-history-row]"),
    );
    expect(rows.map((row) => row.getAttribute("data-kept-undo-history-row"))).toEqual([
      "reviewLog",
      "cardEdit",
      "deletedItem",
    ]);

    // Replace the newest review-log copy in storage, without a storage event.
    await React.act(async () => {
      const raw = window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog);
      if (!raw) throw new Error("missing stored review log copy");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      parsed.clearedAt = new Date(now + 1000).toISOString();
      window.localStorage.setItem(KEPT_UNDO_KEYS.reviewLog, JSON.stringify(parsed));
    });
    await React.act(async () => {
      buttonByText("Undo all", session.container).click();
    });
    expect(
      session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe(
      "Undid 0 of 3. Stopped at Review move log clear: A newer change replaced this copy. Nothing changed.",
    );
    expect(buttonByText("Continue", session.container)).toBeTruthy();

    // Another tab saves a new card-edit copy while Continue is pending.
    await React.act(async () => {
      cardEditUndoStore.persist(
        storage,
        createCardEditUndoRecord(
          { itemId: "b", previous: newerBefore, after, historyEntryIds: [] },
          "Card B",
          new Date(now - 5 * 60 * 1000),
        ),
      );
      notifyBrowserStorageKey(
        KEPT_UNDO_KEYS.cardEdit,
        window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit),
      );
    });

    await React.act(async () => {
      buttonByText("Continue", session.container).click();
    });
    expect(
      session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
    ).toBe("Skipped Review move log clear. 1 kept copy undone.");
    expect(readStoredItems().some((item) => item.id === "milk")).toBe(true);
    expect(readStoredItems().find((item) => item.id === "b")?.nextAction).toBe("New next step.");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewLog)).not.toBeNull();
    expect(
      Array.from(session.container.querySelectorAll("button")).some(
        (button) => button.textContent?.trim() === "Continue",
      ),
    ).toBe(false);
    // The new card-edit copy is a different copy and can still be undone.
    expect(buttonByText("Undo all", session.container)).toBeTruthy();
  });

  it("restores a newer copy, refuses an expired copy with its own reason, and stops", async () => {
    // Fake only Date: the UI stays on its rendered rows while the clock moves past 24 hours.
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    vi.setSystemTime(base);
    try {
      const storage = getBrowserUndoStorage();
      if (!storage) throw new Error("missing storage");
      const milk = makeItem({ id: "milk", title: "Milk", category: "Food", quantity: 1 });
      const before = makeItem({ id: "b", title: "Card B", nextAction: "Old next step." });
      const after = { ...before, nextAction: "New next step." };
      seedItems([after]);
      deletedItemUndoStore.persist(
        storage,
        createDeletedItemUndoRecord(
          { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
          new Date(base - 2 * HOUR),
        ),
      );
      cardEditUndoStore.persist(
        storage,
        createCardEditUndoRecord(
          { itemId: "b", previous: before, after, historyEntryIds: [] },
          "Card B",
          new Date(base - (DAY - 1000)),
        ),
      );

      const session = await mountApp({ recovery: true });
      const rows = Array.from(
        session.container.querySelectorAll("[data-kept-undo-history-row]"),
      );
      expect(rows.map((row) => row.getAttribute("data-kept-undo-history-row"))).toEqual([
        "deletedItem",
        "cardEdit",
      ]);

      vi.setSystemTime(base + 2000);
      await React.act(async () => {
        buttonByText("Undo all", session.container).click();
      });

      expect(
        session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
      ).toBe(
        "Undid 1 of 2. Stopped at Card edit: The 24-hour Undo copy has expired. Nothing changed.",
      );
      expect(document.body.textContent).toContain("Could not undo all copies");
      expect(readStoredItems().some((item) => item.id === "milk")).toBe(true);
      expect(readStoredItems().find((item) => item.id === "b")?.nextAction).toBe("New next step.");
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.deletedItem)).toBeNull();
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardEdit)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports an expired shopping trip copy from Undo all instead of trying it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const base = new Date(2026, 11, 24, 12, 0, 0).getTime();
    vi.setSystemTime(base);
    try {
      const storage = getBrowserUndoStorage();
      if (!storage) throw new Error("missing storage");
      const pasta = makeItem({
        id: "pasta",
        title: "Pasta",
        category: "Food",
        nextAction: "Cook it.",
        locationHint: "Cupboard",
        quantity: 0,
        unit: "box",
        lowStockThreshold: 2,
        expiresAt: new Date(base + 5 * DAY).toISOString(),
      });
      const row: ShoppingItem = {
        key: "pasta",
        title: "Pasta",
        quantity: 0,
        unit: "box",
        group: "low",
        reasons: ["Low stock"],
      };
      const data: PantryDataState = {
        items: [pasta],
        restockState: emptyRestockState(),
        itemHistory: [],
        shoppingState: emptyShoppingState(),
      };
      let nextId = 0;
      const outcome = completeShoppingTrip(
        data,
        [{ entry: row, newExpiry: toDateInputValue(new Date(base + 7 * DAY)), quantity: 2 }],
        new Date(base),
        () => `trip-${++nextId}`,
      );
      if (!outcome) throw new Error("trip did not complete");
      seedItems(outcome.data.items);
      seedPantrySections(outcome.data);
      persistStoredShoppingTripSummary(storage, {
        summary: outcome.result,
        completedAt: new Date(base - (DAY - 1000)).toISOString(),
      });

      const session = await mountApp({ recovery: true });
      expect(session.container.textContent).toContain("Shopping trip");

      vi.setSystemTime(base + 2000);
      await React.act(async () => {
        buttonByText("Undo all", session.container).click();
      });

      expect(
        session.container.querySelector("[data-kept-undo-all-message]")?.textContent,
      ).toBe(
        "Undid 0 of 1. Stopped at Shopping trip: The 24-hour Undo copy has expired. Nothing changed.",
      );
      expect(document.body.textContent).toContain("Could not undo all copies");
    } finally {
      vi.useRealTimers();
    }
  });
});

