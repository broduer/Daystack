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
  buildPantryHistoryEntry,
  recordItemHistory,
} from "../lib/item-history";
import { emptyRestockState } from "../lib/pantry";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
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

function seedHistory(now: Date) {
  const milk = makeScenarioItem(now, {
    id: "milk",
    title: "Milk",
    quantity: 3,
    unit: "L",
    expiresAt: addDays(now, 8).toISOString(),
  });
  const soupBefore = makeScenarioItem(now, {
    id: "soup",
    title: "Soup",
    quantity: 2,
    unit: "can",
    expiresAt: addDays(now, 3).toISOString(),
  });
  const soupDone = {
    ...soupBefore,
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
  const usedEntry = buildPantryHistoryEntry(
    "used",
    soupBefore,
    soupDone,
    soupDone.completedAt!,
    "hist-soup-used",
  );
  const yogurtDeleted = buildPantryHistoryEntry(
    "deleted",
    yogurt,
    null,
    new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString(),
    "hist-yogurt-deleted",
  );
  const milkDeleted = buildPantryHistoryEntry(
    "deleted",
    { ...milk, quantity: 9, expiresAt: addDays(now, 30).toISOString() },
    null,
    new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(),
    "hist-milk-deleted",
  );
  const sections = {
    itemHistory: recordItemHistory([], [usedEntry, yogurtDeleted, milkDeleted]),
    restockState: emptyRestockState(),
    shoppingState: emptyShoppingState(),
    shoppingExtras: emptyShoppingExtras(),
  };
  seedStorage(buildKeptUndoBaseStorage(now, [milk, soupDone], sections));
  return { milk, soupBefore, soupDone, yogurt, usedEntry, yogurtDeleted, milkDeleted };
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

function storedItems(captured: { api: ReturnType<typeof useApp> | null }) {
  return captured.api!.items;
}

function dialogButton(title: string, label: string): HTMLButtonElement {
  const card = toastByTitle(title);
  const button = Array.from(card.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!button) throw new Error(`Missing ${label} on toast ${title}`);
  return button;
}

describe("restore a Pantry item from item history UI", () => {
  it("restores deleted and used rows with old stock and expiry, refuses overwrite, and undoes once", async () => {
    const now = new Date();
    const captured = { api: null as ReturnType<typeof useApp> | null };
    const seed = seedHistory(now);
    const container = await mountPantry(captured);

    // A deleted history row whose id came back has no Restore button and refuses to overwrite.
    expect(container.querySelector('[aria-label="Restore Milk from item history"]')).toBeNull();
    const refused = captured.api!.restoreItemFromHistory(seed.milkDeleted.id);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error).toContain("already back");
    expect(storedItems(captured).find((item) => item.id === "milk")?.quantity).toBe(3);

    // Restore the Deleted row: old stock, unit, and expiry come back and Added is logged.
    await React.act(async () => {
      byAria("Restore Yogurt from item history", container).click();
    });
    const restoredToast = toastByTitle("Restored · Yogurt");
    expect(restoredToast.textContent).toContain("Back in Pantry with 2 cup");
    const restored = storedItems(captured).find((item) => item.id === "yogurt");
    expect(restored).toMatchObject({
      status: "open",
      quantity: 2,
      unit: "cup",
      expiresAt: seed.yogurt.expiresAt,
    });
    expect(storedItems(captured).map((item) => item.id)[0]).toBe("yogurt");
    expect(captured.api!.itemHistory[0]).toMatchObject({ kind: "added", itemId: "yogurt", quantityAfter: 2 });
    expect(container.querySelector('[aria-label="Restore Yogurt from item history"]')).toBeNull();
    expect(captured.api!.keptUndoActiveCopies.filter((entry) => entry.id === "itemHistoryRestore")).toHaveLength(1);
    expect(captured.api!.getKeptUndoCopyMeta("itemHistoryRestore")?.notice.message).toBe(
      "Restore “Yogurt” from item history is kept for Undo for 24 hours.",
    );

    // Toast Undo removes the recreated row and its Added history row.
    await React.act(async () => {
      dialogButton("Restored · Yogurt", "Undo").click();
    });
    expect(toastByTitle("Item restore undone")).toBeTruthy();
    expect(storedItems(captured).some((item) => item.id === "yogurt")).toBe(false);
    expect(captured.api!.itemHistory.some((entry) => entry.itemId === "yogurt" && entry.kind === "added")).toBe(false);
    expect(byAria("Restore Yogurt from item history", container)).toBeTruthy();

    // Restore the Used row: it reopens in place, then one Undo puts the done row back.
    await React.act(async () => {
      byAria("Restore Soup from item history", container).click();
    });
    const reopened = storedItems(captured).find((item) => item.id === "soup");
    expect(reopened).toMatchObject({
      status: "open",
      quantity: 2,
      unit: "can",
      expiresAt: seed.soupBefore.expiresAt,
      completedAt: null,
    });
    expect(storedItems(captured).map((item) => item.id)).toEqual(["milk", "soup"]);
    expect(container.querySelector('[aria-label="Restore Soup from item history"]')).toBeNull();
    expect(captured.api!.keptUndoActiveCopies.filter((entry) => entry.id === "itemHistoryRestore")).toHaveLength(1);
    await React.act(async () => {
      dialogButton("Restored · Soup", "Undo").click();
    });
    expect(toastByTitle("Item restore undone")).toBeTruthy();
    expect(storedItems(captured).find((item) => item.id === "soup")).toMatchObject({
      status: "done",
      quantity: 0,
      completedAt: seed.soupDone.completedAt,
    });
    expect(storedItems(captured).map((item) => item.id)).toEqual(["milk", "soup"]);
    expect(captured.api!.keptUndoActiveCopies.some((entry) => entry.id === "itemHistoryRestore")).toBe(false);
  });
});
