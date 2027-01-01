// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AppProvider } from "../components/app-provider";
import { CalendarSettingsProvider } from "../components/calendar-settings";
import { PantryView } from "../components/pantry-view";
import { ToastProvider } from "../components/ui/toast";
import { addDays, formatShortDate } from "../lib/dates";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
  parseShoppingTripArchive,
} from "../lib/shopping-trip-archive";
import {
  byAria,
  buttonByText,
  installDialogClosePolyfill,
  mountAsync,
  originalSetItem,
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
  Storage.prototype.setItem = originalSetItem;
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function undoToastButton(title: string): HTMLButtonElement {
  const card = toastByTitle(title);
  const button = Array.from(card.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === "Undo",
  );
  if (!button) throw new Error(`Missing Undo on toast: ${title}`);
  return button;
}

async function completeOneTrip(container: HTMLElement): Promise<void> {
  const title = container.querySelector<HTMLInputElement>("#shopping-extra-title")!;
  const amount = container.querySelector<HTMLInputElement>("#shopping-extra-quantity")!;
  const unit = container.querySelector<HTMLInputElement>("#shopping-extra-unit")!;
  await React.act(async () => {
    typeInto(title, "Dish soap");
    typeInto(amount, "2");
    typeInto(unit, "pack");
  });
  await React.act(async () => {
    buttonByText("Add", container.querySelector('form[aria-label="Add a shopping extra"]')!).click();
  });
  await React.act(async () => {
    byAria("Start shopping trip", container).click();
  });
  await React.act(async () => {
    byAria("Tick Dish soap as bought", container).click();
    byAria("Tick Milk as bought", container).click();
  });
  await React.act(async () => {
    byAria("Add 2 ticked shopping rows to Pantry", container).click();
  });
  expect(container.textContent).toContain("Shopping trip added 1 row to Pantry");
  expect(container.textContent).toContain("cleared 1 extra");
}

describe("Shopping trip archive UI", () => {
  it("shows the last trip with date, added rows, cleared extras, edited total, and clear Undo", async () => {
    const now = new Date();
    seedStorage(
      buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, {
          id: "milk",
          title: "Milk",
          locationHint: "Fridge",
          unit: "carton",
          quantity: 1,
          lowStockThreshold: 2,
          expiresAt: addDays(now, 5).toISOString(),
        }),
      ]),
    );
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

    expect(container.querySelector("[data-trip-archive]")).toBeNull();
    await completeOneTrip(container);

    const archive = container.querySelector<HTMLElement>("[data-trip-archive]")!;
    expect(archive).toBeTruthy();
    expect(archive.textContent).toContain("Recent trips (1)");
    const summary = archive.querySelector("summary")!;
    summary.focus();
    expect(document.activeElement).toBe(summary);
    const details = archive.querySelector("details")!;
    details.open = true;

    const stored = parseShoppingTripArchive(
      window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY),
    );
    expect(stored.entries).toHaveLength(1);
    const saved = stored.entries[0]!;
    expect(saved.completedAt).toBeTruthy();
    expect(saved.added).toEqual([
      expect.objectContaining({ itemId: "milk", title: "Milk", unit: "carton" }),
    ]);
    expect(saved.added[0]!.quantityAdded).toBeGreaterThan(0);
    expect(saved.clearedExtras).toEqual(["Dish soap"]);
    expect(saved.count).toBe(2);
    expect(saved.totalQuantity).toBe(2 + saved.added[0]!.quantityAdded);

    const entry = archive.querySelector<HTMLElement>("[data-trip-archive-entry]")!;
    expect(entry).toBeTruthy();
    expect(entry.textContent).toContain(formatShortDate(now));
    expect(entry.textContent).toContain("Milk");
    expect(entry.textContent).toContain("Cleared extras: Dish soap");
    expect(entry.textContent).toContain(
      `Edited total: ${saved.totalQuantity} ${saved.totalQuantity === 1 ? "item" : "items"}`,
    );
    expect(entry.querySelector("time")?.getAttribute("dateTime")).toBe(saved.completedAt);

    // Clear asks first; Cancel changes nothing.
    const clearButton = buttonByText("Clear trip archive", archive);
    expect(clearButton.className).toContain("h-11");
    clearButton.focus();
    expect(document.activeElement).toBe(clearButton);
    await React.act(async () => {
      clearButton.click();
    });
    expect(document.body.textContent).toContain("Clear trip archive?");
    await React.act(async () => {
      buttonByText("Cancel", document.body).click();
    });
    expect(archive.querySelectorAll("[data-trip-archive-entry]")).toHaveLength(1);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingTripArchive)).toBeNull();

    // Confirm clears the archive and keeps one Undo copy.
    await React.act(async () => {
      buttonByText("Clear trip archive", archive).click();
    });
    await React.act(async () => {
      buttonByText("Clear archive", document.body).click();
    });
    const clearedToast = toastByTitle("Trip archive cleared");
    expect(clearedToast.textContent).toContain(
      "1 completed trip is hidden for now. Undo is kept for 24 hours.",
    );
    expect(archive.querySelectorAll("[data-trip-archive-entry]")).toHaveLength(0);
    expect(archive.textContent).toContain("Recent trips (0)");
    expect(archive.textContent).toContain(
      "Trip archive cleared. The last clear is kept for Undo for 24 hours.",
    );
    expect(parseShoppingTripArchive(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).entries).toEqual([]);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingTripArchive)).toBeTruthy();

    // Toast Undo restores every cleared trip and removes the kept copy.
    await React.act(async () => {
      undoToastButton("Trip archive cleared").click();
    });
    expect(toastByTitle("Trip archive restored")).toBeTruthy();
    expect(archive.querySelectorAll("[data-trip-archive-entry]")).toHaveLength(1);
    expect(archive.textContent).toContain("Recent trips (1)");
    expect(parseShoppingTripArchive(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).entries).toHaveLength(1);
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingTripArchive)).toBeNull();
  });

  it("removes the archived row when the completed trip is undone", async () => {
    const now = new Date();
    seedStorage(
      buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, {
          id: "milk",
          title: "Milk",
          locationHint: "Fridge",
          unit: "carton",
          quantity: 1,
          lowStockThreshold: 2,
          expiresAt: addDays(now, 5).toISOString(),
        }),
      ]),
    );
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

    await completeOneTrip(container);
    expect(container.querySelector("[data-trip-archive]")).toBeTruthy();
    expect(
      parseShoppingTripArchive(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).entries,
    ).toHaveLength(1);

    await React.act(async () => {
      byAria("Undo shopping trip", container).click();
    });
    expect(container.querySelector("[data-trip-archive]")).toBeNull();
    expect(
      parseShoppingTripArchive(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).entries,
    ).toEqual([]);
  });

  it("keeps the trips when the empty-archive write fails and removes the unused Undo copy", async () => {
    const now = new Date();
    seedStorage({
      ...buildKeptUndoBaseStorage(now, [
        makeScenarioItem(now, {
          id: "pasta",
          title: "Pasta",
          unit: "box",
          quantity: 2,
          lowStockThreshold: 1,
        }),
      ]),
      [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: JSON.stringify({
        version: 1,
        entries: [
          {
            id: "trip-1",
            completedAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
            count: 1,
            totalQuantity: 2,
            added: [{ itemId: "pasta", title: "Pasta", unit: "box", quantityAdded: 2 }],
            clearedExtras: [],
          },
        ],
      }),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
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
      const archive = container.querySelector<HTMLElement>("[data-trip-archive]")!;
      archive.querySelector("details")!.open = true;
      expect(archive.textContent).toContain("Recent trips (1)");

      Storage.prototype.setItem = function (key: string, value: string) {
        if (key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) throw new Error("Quota exceeded.");
        return originalSetItem.call(this, key, value);
      };

      await React.act(async () => {
        buttonByText("Clear trip archive", archive).click();
      });
      await React.act(async () => {
        buttonByText("Clear archive", document.body).click();
      });

      expect(toastByTitle("Could not clear trip archive")).toBeTruthy();
      expect(archive.querySelectorAll("[data-trip-archive-entry]")).toHaveLength(1);
      expect(parseShoppingTripArchive(window.localStorage.getItem(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).entries).toHaveLength(1);
      expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingTripArchive)).toBeNull();
    } finally {
      Storage.prototype.setItem = originalSetItem;
      warn.mockRestore();
    }
  });
});
