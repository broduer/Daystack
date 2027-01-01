// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { PantryView } from "../components/pantry-view";
import { ToastProvider } from "../components/ui/toast";
import { addDays } from "../lib/dates";
import { buildPantryHistoryEntry, recordItemHistory } from "../lib/item-history";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import {
  byAria,
  buttonByText,
  installDialogClosePolyfill,
  mountAsync,
  seedStorage,
  toastByTitle,
} from "./helpers/storage-full-dom";
import { buildKeptUndoBaseStorage, makeScenarioItem } from "./helpers/kept-undo-scenarios";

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
  usePathname: () => "/pantry",
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  installDialogClosePolyfill();
});

const roots: Root[] = [];

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  while (roots.length > 0) {
    const active = roots.pop()!;
    await React.act(async () => {
      active.unmount();
    });
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

function seedHistory(now: Date) {
  const soup = makeScenarioItem(now, {
    id: "soup",
    title: "Soup",
    quantity: 2,
    unit: "can",
    expiresAt: addDays(now, 4).toISOString(),
  });
  const soupDone = {
    ...soup,
    status: "done" as const,
    completedAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
    quantity: 0,
  };
  const yogurt = makeScenarioItem(now, {
    id: "yogurt",
    title: "Yogurt",
    quantity: 2,
    unit: "cup",
    expiresAt: addDays(now, 2).toISOString(),
  });
  const milk = makeScenarioItem(now, {
    id: "milk",
    title: "Milk",
    quantity: 3,
    unit: "L",
    expiresAt: addDays(now, 8).toISOString(),
  });
  const entries = [
    buildPantryHistoryEntry(
      "used",
      { ...soup, quantity: 2 },
      soupDone,
      soupDone.completedAt!,
      "hist-soup-used",
    ),
    buildPantryHistoryEntry(
      "deleted",
      yogurt,
      null,
      new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
      "hist-yogurt-deleted",
    ),
    buildPantryHistoryEntry(
      "stock-edit",
      { ...milk, quantity: 1 },
      milk,
      new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(),
      "hist-milk-edit",
    ),
    buildPantryHistoryEntry(
      "expiry-change",
      { ...milk, expiresAt: addDays(now, 2).toISOString() },
      milk,
      new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString(),
      "hist-milk-expiry",
    ),
  ];
  const sections = {
    itemHistory: recordItemHistory([], entries),
    restockState: emptyRestockState(),
    shoppingState: emptyShoppingState(),
    shoppingExtras: emptyShoppingExtras(),
  };
  seedStorage(buildKeptUndoBaseStorage(now, [soupDone, milk], sections));
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
  setter.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function historyList(container: HTMLElement): HTMLElement {
  return byAria("Pantry item history", container);
}

describe("Pantry item history filters UI", () => {
  it("filters by item name and change type with counts, empty state, reset, and working Undo", async () => {
    const captured = { api: null as ReturnType<typeof useApp> | null };
    function Probe() {
      captured.api = useApp();
      return null;
    }
    const now = new Date();
    seedHistory(now);
    const { container, root } = await mountAsync(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AppProvider,
          null,
          React.createElement(
            React.Fragment,
            null,
            React.createElement(CalendarSettingsProvider, null, React.createElement(PantryView)),
            React.createElement(Probe),
          ),
        ),
      ),
    );
    roots.push(root);

    const select = container.querySelector<HTMLSelectElement>("#pantry-history-item-filter")!;
    expect(select).toBeTruthy();
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      "All items (4)",
      "Milk (2)",
      "Soup (1)",
      "Yogurt (1)",
    ]);
    expect(byAria("Filter history by item name", container)).toBe(select);
    expect(container.querySelector('[role="group"][aria-label="Filter history by change type"]')).toBeTruthy();
    expect(byAria("All: 4 changes", container).getAttribute("aria-pressed")).toBe("true");
    expect(byAria("Used: 1 change", container)).toBeTruthy();
    expect(byAria("Deleted: 1 change", container)).toBeTruthy();
    expect(byAria("Stock edited: 1 change", container)).toBeTruthy();
    expect(byAria("Expiry changed: 1 change", container)).toBeTruthy();
    expect(byAria("Restocked: 0 changes", container)).toBeTruthy();
    expect(byAria("Added: 0 changes", container)).toBeTruthy();
    expect(historyList(container).querySelectorAll("li")).toHaveLength(4);

    // Focus is reachable on the item select and the type chips.
    select.focus();
    expect(document.activeElement).toBe(select);
    const usedChip = byAria("Used: 1 change", container);
    usedChip.focus();
    expect(document.activeElement).toBe(usedChip);

    // Pick Soup: counts facet by the item, and only its row stays listed.
    await React.act(async () => {
      setSelectValue(select, "Soup");
    });
    expect(byAria("All: 1 change", container).getAttribute("aria-pressed")).toBe("true");
    expect(byAria("Used: 1 change", container)).toBeTruthy();
    expect(byAria("Deleted: 0 changes", container)).toBeTruthy();
    expect(byAria("Stock edited: 0 changes", container)).toBeTruthy();
    const status = container.querySelector('[data-history-filter-status]');
    expect(status?.textContent).toContain("Showing 1 of 4 changes.");
    expect(historyList(container).querySelectorAll("li")).toHaveLength(1);
    expect(historyList(container).textContent).toContain("Soup");
    expect(historyList(container).textContent).not.toContain("Milk");
    expect(byAria("Restore Soup from item history", container)).toBeTruthy();

    // Choose Deleted while Soup is chosen: no rows, honest empty state, Reset button appears.
    await React.act(async () => {
      byAria("Deleted: 0 changes", container).click();
    });
    expect(byAria("Deleted: 0 changes", container).getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).toContain("No history rows match these filters.");
    expect(container.querySelector('[aria-label="Pantry item history"]')).toBeNull();
    expect(container.querySelector('[data-history-filter-status]')?.textContent).toContain("Showing 0 of 4 changes.");

    // Reset brings back every row and clears both filters.
    await React.act(async () => {
      buttonByText("Reset filters", container).click();
    });
    expect(select.value).toBe("");
    expect(byAria("All: 4 changes", container).getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[data-history-filter-status]')).toBeNull();
    expect(historyList(container).querySelectorAll("li")).toHaveLength(4);
    expect(historyList(container).textContent).toContain("Milk");
    expect(historyList(container).textContent).toContain("Yogurt");

    // Restoring from a filtered view keeps the filter and the existing Undo works.
    await React.act(async () => {
      setSelectValue(select, "Soup");
    });
    await React.act(async () => {
      byAria("Restore Soup from item history", container).click();
    });
    const toast = toastByTitle("Restored · Soup");
    expect(toast.textContent).toContain("Back in Pantry");
    expect(select.value).toBe("Soup");
    expect(captured.api!.items.find((item) => item.id === "soup")).toMatchObject({
      status: "open",
      quantity: 2,
    });
    const undoButton = Array.from(toast.querySelectorAll("button")).find(
      (candidate) => candidate.textContent?.trim() === "Undo",
    )!;
    await React.act(async () => {
      undoButton.click();
    });
    expect(toastByTitle("Item restore undone")).toBeTruthy();
    expect(captured.api!.items.find((item) => item.id === "soup")).toMatchObject({
      status: "done",
      quantity: 0,
    });
    expect(select.value).toBe("Soup");
    expect(byAria("Restore Soup from item history", container)).toBeTruthy();

    // Kind filter alone facet item counts under that kind.
    await React.act(async () => {
      buttonByText("Reset filters", container).click();
    });
    await React.act(async () => {
      byAria("Stock edited: 1 change", container).click();
    });
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      "All items (1)",
      "Milk (1)",
      "Soup (0)",
      "Yogurt (0)",
    ]);
    expect(select.value).toBe("");
    expect(historyList(container).querySelectorAll("li")).toHaveLength(1);
    expect(historyList(container).textContent).toContain("Milk");
    expect(historyList(container).textContent).not.toContain("Soup");
  });
});
