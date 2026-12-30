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

function items(now: Date) {
  return [
    makeScenarioItem(now, {
      id: "milk",
      title: "Milk",
      locationHint: "Fridge",
      unit: "L",
      quantity: 1,
      lowStockThreshold: 2,
      expiresAt: addDays(now, 5).toISOString(),
    }),
    makeScenarioItem(now, {
      id: "pasta",
      title: "Pasta",
      locationHint: "Cupboard",
      unit: "box",
      quantity: 2,
      lowStockThreshold: 1,
      expiresAt: addDays(now, 20).toISOString(),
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

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function toastUndoButton(title: string): HTMLButtonElement {
  const card = toastByTitle(title);
  const button = Array.from(card.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === "Undo",
  );
  if (!button) throw new Error(`Missing Undo on toast: ${title}`);
  return button;
}

describe("next-round Pantry interactions", () => {
  it("adds, removes, and restores a manual extra, then clears it in a trip", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, items(now)));
    const container = await mountPantry();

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

    expect(container.textContent).toContain("Dish soap");
    expect(container.textContent).toContain("Added by you");
    expect(container.textContent).toContain("×2 pack");
    expect(toastByTitle("Added extra · Dish soap")).toBeTruthy();
    expect(container.querySelector("#shopping-extra-title")).toHaveProperty("value", "");

    // Invalid name shows an inline error instead of adding.
    await React.act(async () => {
      buttonByText("Add", container.querySelector('form[aria-label="Add a shopping extra"]')!).click();
    });
    expect(container.textContent).toContain("Enter an item name.");

    await React.act(async () => {
      byAria("Remove extra Dish soap", container).click();
    });
    expect(container.textContent).not.toContain("×2 pack");
    await React.act(async () => {
      toastUndoButton("Removed extra · Dish soap").click();
    });
    expect(container.textContent).toContain("×2 pack");

    await React.act(async () => {
      byAria("Start shopping trip", container).click();
    });
    await React.act(async () => {
      byAria("Tick Dish soap as bought", container).click();
    });
    // Row controls hide during a trip, including Remove on extras.
    expect(container.querySelector('[aria-label="Remove extra Dish soap"]')).toBeNull();
    await React.act(async () => {
      byAria("Add 1 ticked shopping row to Pantry", container).click();
    });
    expect(container.textContent).toContain("Shopping trip cleared 1 extra · 2 items total.");
    expect(container.textContent).not.toContain("×2 pack");

    await React.act(async () => {
      byAria("Undo shopping trip", container).click();
    });
    expect(container.textContent).toContain("×2 pack");
  });

  it("validates bulk edits, applies stock and expiry to two rows, and Undo restores them", async () => {
    const now = new Date();
    seedStorage(buildKeptUndoBaseStorage(now, items(now)));
    const container = await mountPantry();

    await React.act(async () => {
      byAria("Select Milk", container).click();
      byAria("Select Pasta", container).click();
    });
    const bulk = byAria("Bulk Pantry edit", container);
    expect(bulk.textContent).toContain("Bulk edit 2 items");
    expect(container.textContent).toContain("2 selected for bulk edit");

    // Empty fields show a validation error and change nothing.
    await React.act(async () => {
      buttonByText("Apply bulk edit", bulk).click();
    });
    expect(bulk.textContent).toContain("Enter a stock amount or expiry date.");
    expect(toastByTitle("Could not apply bulk edit")).toBeTruthy();

    const stock = container.querySelector<HTMLInputElement>("#bulk-stock")!;
    const expiry = container.querySelector<HTMLInputElement>("#bulk-expiry")!;
    await React.act(async () => {
      typeInto(stock, "5");
      typeInto(expiry, "2027-01-10");
    });
    await React.act(async () => {
      buttonByText("Apply bulk edit", byAria("Bulk Pantry edit", container)).click();
    });

    expect(toastByTitle("Bulk edit applied · 2 items")).toBeTruthy();
    expect(container.textContent).toContain("5 L");
    expect(container.textContent).toContain("5 box");
    expect(byAria("Quantity: 5 L", container)).toBeTruthy();
    expect(byAria("Quantity: 5 boxes", container)).toBeTruthy();
    expect(container.querySelector("#bulk-stock")).toBeNull();

    await React.act(async () => {
      toastUndoButton("Bulk edit applied · 2 items").click();
    });
    expect(byAria("Quantity: 1 L", container)).toBeTruthy();
    expect(byAria("Quantity: 2 boxes", container)).toBeTruthy();

    // A later stock change blocks a stale bulk Undo with the reason kept on the slot.
    await React.act(async () => {
      byAria("Select Milk", container).click();
    });
    await React.act(async () => {
      typeInto(container.querySelector<HTMLInputElement>("#bulk-stock")!, "1000");
    });
    await React.act(async () => {
      buttonByText("Apply bulk edit", byAria("Bulk Pantry edit", container)).click();
    });
    expect(byAria("Bulk Pantry edit", container).textContent).toContain(
      "Stock must be a number from 0 to 999.",
    );
  });
});
