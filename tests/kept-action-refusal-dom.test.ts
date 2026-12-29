// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { ItemCard } from "../components/item-card";
import { SearchView } from "../components/search-view";
import { ToastProvider } from "../components/ui/toast";
import { usePantryShopping, type PantryShoppingState } from "../components/use-pantry-shopping";
import { WeekReviewPanel } from "../components/week-review-panel";
import { cardEditInputFromItem } from "../lib/card-edit";
import { keptUndoCopyToken } from "../lib/kept-undo";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { STORAGE_KEY } from "../lib/storage";
import type { ScoredItem } from "../lib/stack";
import type { Item } from "../lib/types";
import {
  buildKeptUndoBaseStorage,
  makeScenarioItem,
} from "./helpers/kept-undo-scenarios";
import {
  byAria,
  buttonByText,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
  toastByTitle,
} from "./helpers/storage-full-dom";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    replace: vi.fn(),
    push: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/search",
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = 24 * 60 * 60 * 1000;
const roots: Root[] = [];
let currentApp: ReturnType<typeof useApp> | null = null;

beforeAll(() => {
  installDialogClosePolyfill();
});

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
  currentApp = null;
});

afterEach(async () => {
  while (roots.length > 0) {
    const active = roots.pop()!;
    await React.act(async () => {
      active.unmount();
    });
  }
  currentApp = null;
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function AppProbe() {
  currentApp = useApp();
  return null;
}

function app(): ReturnType<typeof useApp> {
  if (!currentApp) throw new Error("App is not mounted");
  return currentApp;
}

async function mountApp(element: React.ReactElement): Promise<HTMLDivElement> {
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(
          CalendarSettingsProvider,
          null,
          React.createElement(React.Fragment, null, element, React.createElement(AppProbe)),
        ),
      ),
    ),
  );
  roots.push(root);
  if (!currentApp) throw new Error("App probe did not render");
  return container;
}

function toastButton(toast: HTMLElement, label: string): HTMLButtonElement {
  const match = Array.from(toast.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === label,
  );
  if (!match) throw new Error(`Missing toast button: ${label}`);
  return match;
}

function readItems(): Item[] {
  const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as {
    items?: Item[];
  };
  return parsed.items ?? [];
}

function confirmDialogButton(label: string): HTMLButtonElement {
  const dialog = document.querySelector("dialog[open]");
  if (!dialog) throw new Error("No open confirm dialog");
  return buttonByText(label, dialog);
}

async function renameItem(id: string, title: string): Promise<void> {
  await React.act(async () => {
    const item = app().items.find((entry) => entry.id === id);
    if (!item) throw new Error(`Missing item ${id}`);
    const outcome = app().updateItem(id, {
      ...cardEditInputFromItem(item),
      title,
    });
    if (!outcome?.ok) throw new Error(`Could not rename ${id}`);
  });
}

async function selectCards(container: HTMLDivElement, titles: string[]): Promise<void> {
  await React.act(async () => {
    buttonByText("Select cards", container).click();
  });
  await React.act(async () => {
    for (const title of titles) byAria(`Select ${title}`, container).click();
  });
}

function entryFor(item: Item): ScoredItem {
  return {
    item,
    score: 80,
    bucket: "now",
    reason: { label: "Use it soon", tone: "warn" },
  };
}

function overdueItem(now: Date, id: string, title: string): Item {
  return makeScenarioItem(now, {
    id,
    title,
    dueAt: new Date(now.getTime() - 2 * DAY).toISOString(),
    expiresAt: null,
  });
}

describe("kept-action Undo refusal toasts name the real reason", () => {
  it("bulk Search close says a card changed after both closed cards were edited", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, { id: "a", title: "Alpha" }),
      makeScenarioItem(now, { id: "b", title: "Beta" }),
    ];
    seedStorage(buildKeptUndoBaseStorage(now, items));
    const container = await mountApp(React.createElement(SearchView));

    await selectCards(container, ["Alpha", "Beta"]);
    await React.act(async () => {
      buttonByText("Close", container).click();
    });
    const closedToast = toastByTitle("Closed 2 cards");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).not.toBeNull();

    await renameItem("a", "Alpha changed by hand");
    await renameItem("b", "Beta changed by hand");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(readItems().every((item) => item.status === "done")).toBe(true);

    await React.act(async () => {
      toastButton(closedToast, "Undo").click();
    });

    const refused = toastByTitle("Could not undo close");
    expect(refused.textContent).toContain(
      "A card in the bulk change changed after the copy was made. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(readItems().map((item) => item.title)).toEqual([
      "Alpha changed by hand",
      "Beta changed by hand",
    ]);
    expect(readItems().every((item) => item.status === "done")).toBe(true);
  });

  it("bulk Search snooze says a card changed after both snoozed cards were edited", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, { id: "a", title: "Alpha" }),
      makeScenarioItem(now, { id: "b", title: "Beta" }),
    ];
    seedStorage(buildKeptUndoBaseStorage(now, items));
    const container = await mountApp(React.createElement(SearchView));

    await selectCards(container, ["Alpha", "Beta"]);
    await React.act(async () => {
      buttonByText("Snooze", container).click();
    });
    const snoozedToast = toastByTitle("Snoozed 2 cards");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).not.toBeNull();

    await renameItem("a", "Alpha changed by hand");
    await renameItem("b", "Beta changed by hand");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();

    await React.act(async () => {
      toastButton(snoozedToast, "Undo").click();
    });

    const refused = toastByTitle("Could not undo snooze");
    expect(refused.textContent).toContain(
      "A card in the bulk change changed after the copy was made. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(readItems().every((item) => item.status === "snoozed")).toBe(true);
  });

  it("bulk Search delete says deleted cards are already back when they return", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, { id: "a", title: "Alpha" }),
      makeScenarioItem(now, { id: "b", title: "Beta" }),
    ];
    const base = buildKeptUndoBaseStorage(now, items);
    seedStorage(base);
    const originalRaw = base[STORAGE_KEY]!;
    const container = await mountApp(React.createElement(SearchView));

    await selectCards(container, ["Alpha", "Beta"]);
    await React.act(async () => {
      buttonByText("Delete", container).click();
    });
    await React.act(async () => {
      confirmDialogButton("Delete cards").click();
    });
    const deletedToast = toastByTitle("Deleted 2 cards");
    expect(readItems()).toEqual([]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).not.toBeNull();

    // Another tab puts both deleted cards back, so neither stays undoable.
    await React.act(async () => {
      window.localStorage.setItem(STORAGE_KEY, originalRaw);
      window.dispatchEvent(
        new StorageEvent("storage", { key: STORAGE_KEY, newValue: originalRaw }),
      );
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(readItems().map((item) => item.id)).toEqual(["a", "b"]);

    await React.act(async () => {
      toastButton(deletedToast, "Undo").click();
    });

    const refused = toastByTitle("Could not undo delete");
    expect(refused.textContent).toContain(
      "A deleted card is already back or changed. Nothing changed.",
    );
    expect(readItems().map((item) => item.id)).toEqual(["a", "b"]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
  });

  it("bulk Search close says a newer bulk change replaced the older toast copy", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, { id: "a", title: "Alpha" }),
      makeScenarioItem(now, { id: "b", title: "Beta" }),
      makeScenarioItem(now, { id: "c", title: "Gamma" }),
      makeScenarioItem(now, { id: "d", title: "Delta" }),
    ];
    seedStorage(buildKeptUndoBaseStorage(now, items));
    const container = await mountApp(React.createElement(SearchView));

    await selectCards(container, ["Alpha", "Beta"]);
    await React.act(async () => {
      buttonByText("Close", container).click();
    });
    const olderToast = toastByTitle("Closed 2 cards");
    await React.act(async () => {
      byAria("Select Gamma", container).click();
      byAria("Select Delta", container).click();
    });
    await React.act(async () => {
      buttonByText("Snooze", container).click();
    });
    const newerToast = toastByTitle("Snoozed 2 cards");

    await React.act(async () => {
      toastButton(olderToast, "Undo").click();
    });

    const refused = toastByTitle("Could not undo close");
    expect(refused.textContent).toContain(
      "A newer change replaced this copy. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).not.toBeNull();
    expect(readItems().find((item) => item.id === "a")?.status).toBe("done");
    expect(readItems().find((item) => item.id === "c")?.status).toBe("snoozed");

    await React.act(async () => {
      toastButton(newerToast, "Undo").click();
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();
    expect(readItems().find((item) => item.id === "c")?.status).toBe("open");
    expect(readItems().find((item) => item.id === "a")?.status).toBe("done");
  });

  it("single-card snooze says the card changed after it was snoozed", async () => {
    const now = new Date();
    const item = makeScenarioItem(now);
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountApp(
      React.createElement(ItemCard, { entry: entryFor(item), now }),
    );

    await React.act(async () => {
      byAria("Snooze Milk until tomorrow morning", container).click();
      await new Promise((resolve) => setTimeout(resolve, 240));
    });
    const snoozeToast = toastByTitle("Snoozed · Milk");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).not.toBeNull();

    await renameItem("milk", "Oat milk");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).toBeNull();

    await React.act(async () => {
      toastButton(snoozeToast, "Undo").click();
    });

    const refused = toastByTitle("Could not undo snooze");
    expect(refused.textContent).toContain(
      "The card changed after it was snoozed. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.cardSnooze)).toBeNull();
    expect(readItems()).toHaveLength(1);
    expect(readItems()[0]?.title).toBe("Oat milk");
    expect(readItems()[0]?.status).toBe("snoozed");
  });

  it("single-card Week review move says the moved card changed", async () => {
    const now = new Date();
    const item = overdueItem(now, "overdue-a", "Overdue A");
    seedStorage(buildKeptUndoBaseStorage(now, [item]));
    const container = await mountApp(
      React.createElement(WeekReviewPanel, { items: [item], now }),
    );

    await React.act(async () => {
      byAria("Move Overdue A to today", container).click();
    });
    const moveToast = toastByTitle("Moved to today");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).not.toBeNull();

    await renameItem("overdue-a", "Overdue A changed by hand");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();

    await React.act(async () => {
      toastButton(moveToast, "Undo").click();
    });

    const refused = toastByTitle("Could not undo move");
    expect(refused.textContent).toContain(
      "A moved card changed after the copy was made. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
    expect(readItems()[0]?.title).toBe("Overdue A changed by hand");
    expect(readItems()[0]?.dueAt).not.toBe(item.dueAt);
  });

  it("bulk Week review move says a moved card changed", async () => {
    const now = new Date();
    const items = [
      overdueItem(now, "overdue-a", "Overdue A"),
      overdueItem(now, "overdue-b", "Overdue B"),
    ];
    seedStorage(buildKeptUndoBaseStorage(now, items));
    const container = await mountApp(
      React.createElement(WeekReviewPanel, { items, now }),
    );

    await React.act(async () => {
      byAria("Select all overdue cards", container).click();
    });
    await React.act(async () => {
      buttonByText("Move selected to today", container).click();
    });
    const moveToast = toastByTitle("2 cards moved to today");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).not.toBeNull();

    await renameItem("overdue-a", "Overdue A changed by hand");
    await renameItem("overdue-b", "Overdue B changed by hand");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();

    await React.act(async () => {
      toastButton(moveToast, "Undo").click();
    });

    const refused = toastByTitle("Could not undo move");
    expect(refused.textContent).toContain(
      "A moved card changed after the copy was made. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.reviewBulkMove)).toBeNull();
    expect(readItems().map((item) => item.title)).toEqual([
      "Overdue A changed by hand",
      "Overdue B changed by hand",
    ]);
    expect(readItems().every((current) => current.dueAt !== itemDueAt(items, current.id))).toBe(
      true,
    );
  });

  it("newest-copy Undo says a cleared bulk close copy changed, not missing", async () => {
    const now = new Date();
    const items = [
      makeScenarioItem(now, { id: "a", title: "Alpha" }),
      makeScenarioItem(now, { id: "b", title: "Beta" }),
    ];
    seedStorage(buildKeptUndoBaseStorage(now, items));
    const container = await mountApp(React.createElement(SearchView));

    await selectCards(container, ["Alpha", "Beta"]);
    await React.act(async () => {
      buttonByText("Close", container).click();
    });
    expect(toastByTitle("Closed 2 cards")).toBeTruthy();
    const newest = app().keptUndoActiveCopies[0];
    if (!newest) throw new Error("Missing newest kept copy");
    expect(newest.id).toBe("bulkCards");
    const staleToken = keptUndoCopyToken(newest);

    await renameItem("a", "Alpha changed by hand");
    await renameItem("b", "Beta changed by hand");
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.bulkCards)).toBeNull();

    let outcome: ReturnType<ReturnType<typeof app>["undoNewestKeptCopy"]> | null = null;
    await React.act(async () => {
      outcome = app().undoNewestKeptCopy(staleToken);
    });
    expect(outcome).toEqual({ undone: false, reason: "changed" });
  });

  it("shopping trip summary Undo uses the shared shopping trip refusal copy", async () => {
    const now = new Date();
    const pasta = makeScenarioItem(now, {
      id: "pasta",
      title: "Pasta",
      quantity: 0,
      lowStockThreshold: 2,
      unit: "box",
      locationHint: "Cupboard",
    });
    seedStorage(buildKeptUndoBaseStorage(now, [pasta]));
    const latest: { current: PantryShoppingState | null } = { current: null };
    function ShoppingProbe() {
      latest.current = usePantryShopping(new Date());
      return null;
    }
    await mountApp(React.createElement(ShoppingProbe));
    const shopping = (): PantryShoppingState => {
      if (!latest.current) throw new Error("Shopping hook not ready");
      return latest.current;
    };

    await React.act(async () => {
      shopping().startTrip();
    });
    const row = shopping().shopping.find((entry) => entry.key === "pasta");
    if (!row) throw new Error("Missing pasta shopping row");
    await React.act(async () => {
      shopping().toggleTripRow(row);
    });
    await React.act(async () => {
      shopping().completeTrip();
    });
    expect(shopping().tripSummary).not.toBeNull();
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingTrip)).not.toBeNull();

    await React.act(async () => {
      app().adjustQuantity("pasta", 1);
    });
    await React.act(async () => {
      shopping().undoTrip();
    });

    const refused = toastByTitle("Could not undo shopping trip");
    expect(refused.textContent).toContain(
      "Pantry stock changed after this trip. Nothing changed.",
    );
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingTrip)).not.toBeNull();
    expect(shopping().tripSummary).not.toBeNull();
  });
});

function itemDueAt(items: Item[], id: string): string | null {
  return items.find((item) => item.id === id)?.dueAt ?? null;
}
