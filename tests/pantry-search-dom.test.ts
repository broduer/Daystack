// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { PantryView } from "../components/pantry-view";
import { ToastProvider } from "../components/ui/toast";
import { addDays } from "../lib/dates";
import {
  byAria,
  buttonByText,
  installDialogClosePolyfill,
  mountAsync,
  originalSetItem,
  seedStorage,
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
});

afterEach(() => {
  for (const root of roots.splice(0)) {
    React.act(() => root.unmount());
  }
  document.body.innerHTML = "";
  Storage.prototype.setItem = originalSetItem;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function pantryItems(now: Date) {
  return [
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      locationHint: "Fridge door",
      unit: "L",
      quantity: 1,
      lowStockThreshold: 2,
      expiresAt: addDays(now, 1).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "yogurt",
      title: "Yogurt",
      locationHint: "Fridge shelf",
      unit: "tub",
      quantity: 2,
      lowStockThreshold: 1,
      expiresAt: addDays(now, -1).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "rice",
      title: "Rice",
      locationHint: "Cupboard",
      unit: "bag",
      quantity: 0,
      lowStockThreshold: 1,
      expiresAt: addDays(now, -5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "bread",
      title: "Bread",
      locationHint: "Freezer",
      unit: "loaf",
      quantity: 2,
      lowStockThreshold: 1,
      expiresAt: addDays(now, 2).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "pasta",
      title: "Pasta",
      locationHint: "Cupboard",
      unit: "box",
      quantity: 3,
      lowStockThreshold: 1,
      expiresAt: addDays(now, 10).toISOString(),
    }),
  ];
}

async function mountPantry(): Promise<HTMLDivElement> {
  const { container, root } = await mountAsync(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AppProvider,
        null,
        React.createElement(CalendarSettingsProvider, null, React.createElement(PantryView)),
      ),
    ),
  );
  roots.push(root);
  return container;
}

function rowTitles(container: HTMLDivElement): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>('section[aria-labelledby="all-items-title"] h3'),
  ).map((heading) => heading.textContent?.trim() ?? "");
}

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Pantry search and quick filters", () => {
  it("shows counts, searches by name or place, and combines with status filters", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, pantryItems(now)));
    const container = await mountPantry();

    expect(rowTitles(container)).toEqual(["Rice", "Yogurt", "Milk", "Bread", "Pasta"]);
    expect(byAria("All: 5 items", container).getAttribute("aria-pressed")).toBe("true");
    expect(byAria("Use soon: 2 items", container)).toBeTruthy();
    expect(byAria("Running low: 2 items", container)).toBeTruthy();
    expect(byAria("Expired: 1 item", container)).toBeTruthy();
    expect(byAria("Out of stock: 1 item", container)).toBeTruthy();
    expect(container.textContent).not.toContain("Showing ");

    const search = container.querySelector<HTMLInputElement>("#pantry-search")!;
    await React.act(async () => {
      typeInto(search, "  FRIDGE ");
    });

    expect(rowTitles(container)).toEqual(["Yogurt", "Milk"]);
    expect(container.textContent).toContain("Showing 2 of 5 items.");
    expect(buttonByText("Reset", container)).toBeTruthy();

    await React.act(async () => {
      byAria("Expired: 1 item", container).click();
    });

    expect(rowTitles(container)).toEqual(["Yogurt"]);
    expect(container.textContent).toContain("Showing 1 of 5 items.");
    expect(byAria("Expired: 1 item", container).getAttribute("aria-pressed")).toBe("true");

    await React.act(async () => {
      typeInto(search, "milk");
    });

    expect(rowTitles(container)).toEqual([]);
    expect(container.textContent).toContain("No pantry items match.");
    expect(container.textContent).toContain("Showing 0 of 5 items.");

    await React.act(async () => {
      buttonByText("Clear search and filters", container).click();
    });

    expect(rowTitles(container)).toEqual(["Rice", "Yogurt", "Milk", "Bread", "Pasta"]);
    expect(search.value).toBe("");
    expect(byAria("All: 5 items", container).getAttribute("aria-pressed")).toBe("true");
    expect(container.textContent).not.toContain("Showing ");
  });

  it("resets stale filters after the pantry empties and Demo Mode loads", async () => {
    const now = new Date();
    seedStorage(
      buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, {
          id: "yogurt",
          title: "Yogurt",
          locationHint: "Fridge shelf",
          quantity: 2,
          expiresAt: addDays(now, -1).toISOString(),
        }),
      ]),
    );
    const container = await mountPantry();

    await React.act(async () => {
      byAria("Expired: 1 item", container).click();
    });
    expect(rowTitles(container)).toEqual(["Yogurt"]);

    await React.act(async () => {
      byAria("Mark Yogurt as used", container).click();
    });
    expect(container.textContent).toContain("Your pantry is empty.");

    await React.act(async () => {
      buttonByText("Load Demo Mode", container).click();
    });

    const allChip = container.querySelector<HTMLElement>('[aria-label^="All: "]');
    expect(allChip?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector<HTMLInputElement>("#pantry-search")?.value).toBe("");
    expect(container.textContent).not.toContain("No pantry items match.");
    expect(rowTitles(container).length).toBeGreaterThan(0);
  });

  it("filters by each quick status and resets from the toolbar", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, pantryItems(now)));
    const container = await mountPantry();

    await React.act(async () => {
      byAria("Use soon: 2 items", container).click();
    });
    expect(rowTitles(container)).toEqual(["Milk", "Bread"]);

    await React.act(async () => {
      byAria("Running low: 2 items", container).click();
    });
    expect(rowTitles(container)).toEqual(["Rice", "Milk"]);

    await React.act(async () => {
      byAria("Out of stock: 1 item", container).click();
    });
    expect(rowTitles(container)).toEqual(["Rice"]);

    await React.act(async () => {
      buttonByText("Reset", container).click();
    });
    expect(rowTitles(container)).toEqual(["Rice", "Yogurt", "Milk", "Bread", "Pasta"]);
    expect(byAria("All: 5 items", container).getAttribute("aria-pressed")).toBe("true");
  });
});
