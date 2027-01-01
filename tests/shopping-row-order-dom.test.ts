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
import {
  normalizeShoppingOrder,
  parseShoppingOrder,
  serializeShoppingOrder,
  SHOPPING_ORDER_STORAGE_KEY,
} from "../lib/shopping-order";
import {
  byAria,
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

function seedPantry(now: Date) {
  const items = [
    makeScenarioItem(now, {
      id: "apple",
      title: "Apple",
      quantity: 0,
      lowStockThreshold: 1,
      unit: null,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "banana",
      title: "Banana",
      quantity: 0,
      lowStockThreshold: 1,
      unit: null,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      quantity: 0,
      lowStockThreshold: 1,
      unit: "L",
      expiresAt: addDays(now, 5).toISOString(),
    }),
  ];
  const order = normalizeShoppingOrder({
    version: 1,
    enabled: true,
    sections: ["produce", "dairy", "frozen", "bakery", "pantry", "drinks", "household", "other"],
    assignments: { apple: "produce", banana: "produce" },
    rowOrder: { produce: ["apple", "banana"] },
  });
  seedStorage({
    ...buildKeptUndoBaseStorage(now, items),
    [SHOPPING_ORDER_STORAGE_KEY]: serializeShoppingOrder(order),
  });
  return items;
}

async function mountPantry(captured: { api: ReturnType<typeof useApp> | null }): Promise<HTMLDivElement> {
  function Probe() {
    captured.api = useApp();
    return null;
  }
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
  return container;
}

function sectionRowKeys(container: ParentNode, sectionId: string): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      `[data-shopping-section="section-${sectionId}"] [data-shopping-row-key]`,
    ),
  ).map((node) => node.getAttribute("data-shopping-row-key") ?? "");
}

function toastUndo(title: string): HTMLButtonElement {
  const card = toastByTitle(title);
  const button = Array.from(card.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === "Undo",
  );
  if (!button) throw new Error(`Missing Undo on toast ${title}`);
  return button;
}

describe("shopping list row order UI", () => {
  it("moves rows up and down inside a section with one Undo copy and saves the order", async () => {
    const now = new Date();
    seedPantry(now);
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountPantry(captured);
    expect(sectionRowKeys(container, "produce")).toEqual(["apple", "banana"]);
    expect(sectionRowKeys(container, "dairy")).toEqual(["milk"]);

    // The first row cannot move up, the last cannot move down, and a single-row section has no controls.
    expect((byAria("Move Apple up", container) as HTMLButtonElement).disabled).toBe(true);
    expect((byAria("Move Banana down", container) as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector('[aria-label="Move Milk up"]')).toBeNull();
    expect(container.querySelector('[aria-label="Move Milk down"]')).toBeNull();

    await React.act(async () => {
      byAria("Move Banana up", container).click();
    });
    expect(sectionRowKeys(container, "produce")).toEqual(["banana", "apple"]);
    expect(captured.api!.shoppingOrder.rowOrder?.produce).toEqual(["banana", "apple"]);
    expect(parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY)).rowOrder).toEqual({
      produce: ["banana", "apple"],
    });
    const movedToast = toastByTitle("Moved Banana up");
    expect(movedToast.textContent).toContain("Row order in Produce saved.");
    expect(captured.api!.getKeptUndoCopyMeta("shoppingOrder")?.notice.message).toBe(
      "Shop order is kept for Undo for 24 hours.",
    );
    expect(captured.api!.keptUndoActiveCopies.filter((entry) => entry.id === "shoppingOrder")).toHaveLength(1);

    // One Undo puts the section row order and the saved order back.
    await React.act(async () => {
      toastUndo("Moved Banana up").click();
    });
    expect(toastByTitle("Shop order undone")).toBeTruthy();
    expect(sectionRowKeys(container, "produce")).toEqual(["apple", "banana"]);
    expect(captured.api!.shoppingOrder.rowOrder?.produce).toEqual(["apple", "banana"]);
    expect(parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY)).rowOrder).toEqual({
      produce: ["apple", "banana"],
    });

    // Moving the first row down also saves one copy, and the kept Undo restores it.
    await React.act(async () => {
      byAria("Move Apple down", container).click();
    });
    expect(sectionRowKeys(container, "produce")).toEqual(["banana", "apple"]);
    expect(toastByTitle("Moved Apple down")).toBeTruthy();
    await React.act(async () => {
      const outcome = captured.api!.undoKeptCopy("shoppingOrder");
      expect(outcome.undone).toBe(true);
    });
    expect(sectionRowKeys(container, "produce")).toEqual(["apple", "banana"]);
    expect(captured.api!.shoppingOrder.rowOrder?.produce).toEqual(["apple", "banana"]);
  });

  it("hides row move buttons in trip mode", async () => {
    const now = new Date();
    seedPantry(now);
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountPantry(captured);
    await React.act(async () => {
      byAria("Start shopping trip", container).click();
    });
    expect(container.querySelector('[aria-label="Move Banana up"]')).toBeNull();
    expect(container.querySelector('[aria-label="Move Apple down"]')).toBeNull();
    expect(container.textContent).toContain("Trip mode");
  });
});
