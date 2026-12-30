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
import { pantrySectionStorageKey } from "../lib/pantry-store";
import { parseShoppingOrder, SHOPPING_ORDER_STORAGE_KEY } from "../lib/shopping-order";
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
      id: "milk",
      title: "Milk",
      quantity: 0,
      lowStockThreshold: 1,
      unit: "L",
      expiresAt: addDays(now, 5).toISOString(),
    }),
  ];
  seedStorage(buildKeptUndoBaseStorage(now, items));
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

function sectionKeys(container: ParentNode): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-shopping-section]")).map(
    (node) => node.getAttribute("data-shopping-section") ?? "",
  );
}

function openDialog(): HTMLDialogElement {
  const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
  if (!dialog) throw new Error("Missing open dialog");
  return dialog;
}

function toastUndo(title: string): HTMLButtonElement {
  const card = toastByTitle(title);
  const button = Array.from(card.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === "Undo",
  );
  if (!button) throw new Error(`Missing Undo on toast ${title}`);
  return button;
}

async function pickOrder(dialog: HTMLDialogElement): Promise<void> {
  await React.act(async () => {
    byAria("Move Dairy up", dialog).click();
  });
  const select = dialog.querySelector<HTMLSelectElement>('select[aria-label="Section for Apple"]')!;
  await React.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
    setter.call(select, "bakery");
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("shopping list shop order UI", () => {
  it("saves a section order with one Undo copy, follows it in share and print, and persists across reload", async () => {
    const now = new Date();
    seedPantry(now);
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountPantry(captured);
    expect(sectionKeys(container)).toEqual(["group-low"]);

    await React.act(async () => {
      buttonByText("Shop order", container).click();
    });
    let dialog = openDialog();
    expect(dialog.textContent).toContain("Shop order and sections");
    const useSections = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(useSections.checked).toBe(false);
    // Saving without a change keeps sections off and does not save a copy.
    await React.act(async () => {
      buttonByText("Save shop order", dialog).click();
    });
    expect(toastByTitle("Shop order not changed")).toBeTruthy();
    expect(captured.api!.shoppingOrder.enabled).toBe(false);
    expect(captured.api!.keptUndoActiveCopies.some((entry) => entry.id === "shoppingOrder")).toBe(false);
    await pickOrder(dialog);
    expect(useSections.checked).toBe(true);
    await React.act(async () => {
      buttonByText("Save shop order", dialog).click();
    });

    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(toastByTitle("Shop order saved").textContent).toContain("section order");
    expect(captured.api!.shoppingOrder.enabled).toBe(true);
    expect(captured.api!.shoppingOrder.sections[0]).toBe("dairy");
    expect(captured.api!.shoppingOrder.assignments.apple).toBe("bakery");
    expect(captured.api!.items.map((item) => item.id)).toEqual(["apple", "milk"]);
    expect(sectionKeys(container)).toEqual(["section-dairy", "section-bakery"]);
    const stored = parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY));
    expect(stored.enabled).toBe(true);
    expect(stored.sections[0]).toBe("dairy");
    const rawItems = JSON.parse(window.localStorage.getItem("daystack:v1") ?? "{}") as {
      items: { id: string }[];
    };
    expect(rawItems.items.map((item) => item.id)).toEqual(["apple", "milk"]);
    expect(captured.api!.keptUndoActiveCopies.filter((entry) => entry.id === "shoppingOrder")).toHaveLength(1);
    expect(captured.api!.getKeptUndoCopyMeta("shoppingOrder")?.notice.message).toBe(
      "Shop order is kept for Undo for 24 hours.",
    );

    // Share text and the printed checklist follow the same saved sections.
    await React.act(async () => {
      byAria("Share or print shopping list", container).click();
    });
    dialog = openDialog();
    const area = dialog.querySelector<HTMLTextAreaElement>("#shopping-share-text")!;
    expect(area.value.indexOf("Dairy")).toBeLessThan(area.value.indexOf("Bakery"));
    expect(area.value.indexOf("Milk")).toBeLessThan(area.value.indexOf("Apple"));
    const printSheet = dialog.querySelector<HTMLElement>("[data-print-shopping-list]")!;
    const headings = Array.from(printSheet.querySelectorAll("h2")).map((heading) => heading.textContent);
    expect(headings).toEqual(["Dairy", "Bakery"]);
    await React.act(async () => {
      buttonByText("Close", dialog).click();
    });

    // One Undo puts the plain grouping and storage back.
    await React.act(async () => {
      toastUndo("Shop order saved").click();
    });
    expect(toastByTitle("Shop order undone")).toBeTruthy();
    expect(captured.api!.shoppingOrder.enabled).toBe(false);
    expect(sectionKeys(container)).toEqual(["group-low"]);
    expect(parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY)).enabled).toBe(false);

    // Save again, then repeat Save with no change: it must not replace the working copy.
    await React.act(async () => {
      buttonByText("Shop order", container).click();
    });
    dialog = openDialog();
    await pickOrder(dialog);
    await React.act(async () => {
      buttonByText("Save shop order", dialog).click();
    });
    const token = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "shoppingOrder")?.token;
    await React.act(async () => {
      buttonByText("Shop order", container).click();
    });
    dialog = openDialog();
    await React.act(async () => {
      buttonByText("Save shop order", dialog).click();
    });
    expect(toastByTitle("Shop order not changed")).toBeTruthy();
    expect(captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "shoppingOrder")?.token).toBe(token);
    await React.act(async () => {
      buttonByText("Cancel", dialog).click();
    });

    // A fresh mount behaves like a reload: the order is still there, and one Undo restores it.
    await React.act(async () => {
      roots.pop()!.unmount();
    });
    document.body.innerHTML = "";
    const fresh = { api: null as ReturnType<typeof useApp> | null };
    const reloaded = await mountPantry(fresh);
    expect(fresh.api!.shoppingOrder.enabled).toBe(true);
    expect(fresh.api!.shoppingOrder.sections[0]).toBe("dairy");
    expect(sectionKeys(reloaded)).toEqual(["section-dairy", "section-bakery"]);
    expect(fresh.api!.items.map((item) => item.id)).toEqual(["apple", "milk"]);

    await React.act(async () => {
      const outcome = fresh.api!.undoKeptCopy("shoppingOrder");
      expect(outcome.undone).toBe(true);
    });
    expect(fresh.api!.shoppingOrder.enabled).toBe(false);
    expect(sectionKeys(reloaded)).toEqual(["group-low"]);
    expect(fresh.api!.keptUndoActiveCopies.some((entry) => entry.id === "shoppingOrder")).toBe(false);
  });

  it("turns sections off, undoes it, and keeps the copy after another tab changes a Pantry section", async () => {
    const now = new Date();
    seedPantry(now);
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const container = await mountPantry(captured);
    await React.act(async () => {
      buttonByText("Shop order", container).click();
    });
    let dialog = openDialog();
    await pickOrder(dialog);
    await React.act(async () => {
      buttonByText("Save shop order", dialog).click();
    });
    expect(sectionKeys(container)).toEqual(["section-dairy", "section-bakery"]);

    await React.act(async () => {
      buttonByText("Shop order", container).click();
    });
    dialog = openDialog();
    const toggle = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(toggle.checked).toBe(true);
    await React.act(async () => {
      toggle.click();
    });
    expect(toggle.checked).toBe(false);
    await React.act(async () => {
      buttonByText("Save shop order", dialog).click();
    });
    expect(toastByTitle("Shop order off")).toBeTruthy();
    expect(captured.api!.shoppingOrder.enabled).toBe(false);
    expect(sectionKeys(container)).toEqual(["group-low"]);
    expect(parseShoppingOrder(window.localStorage.getItem(SHOPPING_ORDER_STORAGE_KEY)).enabled).toBe(false);

    await React.act(async () => {
      toastUndo("Shop order off").click();
    });
    expect(toastByTitle("Shop order undone")).toBeTruthy();
    expect(captured.api!.shoppingOrder.enabled).toBe(true);
    expect(sectionKeys(container)).toEqual(["section-dairy", "section-bakery"]);

    // Save another copy, then simulate another tab touching a Pantry section.
    await React.act(async () => {
      buttonByText("Shop order", container).click();
    });
    dialog = openDialog();
    await React.act(async () => {
      byAria("Move Bakery up", dialog).click();
    });
    await React.act(async () => {
      buttonByText("Save shop order", dialog).click();
    });
    expect(toastByTitle("Shop order saved")).toBeTruthy();
    const token = captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "shoppingOrder")?.token;
    expect(token).toBeTruthy();
    const restockKey = pantrySectionStorageKey("restockState");
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: restockKey,
          newValue: window.localStorage.getItem(restockKey),
        }),
      );
    });
    expect(captured.api!.keptUndoActiveCopies.find((entry) => entry.id === "shoppingOrder")?.token).toBe(token);
    await React.act(async () => {
      const outcome = captured.api!.undoKeptCopy("shoppingOrder");
      expect(outcome.undone).toBe(true);
    });
    expect(sectionKeys(container)).toEqual(["section-dairy", "section-bakery"]);
  });
});
