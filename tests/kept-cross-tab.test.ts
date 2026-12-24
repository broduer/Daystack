// @vitest-environment jsdom
// @vitest-environment-options {"url":"http://localhost/"}

import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../components/app-provider";
import { getBrowserUndoStorage } from "../lib/browser-storage";
import {
  createRestockUndoRecord,
  createShoppingRowUndoRecord,
  restockUndoStore,
  shoppingRowUndoStore,
} from "../lib/kept-action-undo";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  addRestockPurchase,
  buildRestockPurchase,
  emptyRestockState,
  serializeRestockState,
} from "../lib/pantry";
import { RESTOCK_STATE_STORAGE_KEY, SHOPPING_STATE_STORAGE_KEY } from "../lib/pantry-store";
import { emptyShoppingState, normalizeShoppingState, serializeShoppingState } from "../lib/shopping";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../lib/storage";
import type { Item } from "../lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "pasta",
    title: "Pasta",
    category: "Food",
    nextAction: "Cook it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: "Cupboard",
    repeatCycle: "none",
    quantity: 0,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: new Date().toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "box",
    lowStockThreshold: 2,
    ...overrides,
  };
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = "";
});

afterEach(async () => {
  if (root) {
    const active = root;
    root = null;
    await React.act(async () => {
      active.unmount();
    });
  }
  window.localStorage.clear();
  document.body.innerHTML = "";
});

describe("cross-tab kept Undo pruning on Pantry section events", () => {
  it("prunes shopping row and restock copies when storage events change their section", async () => {
    const now = new Date();
    const storage = getBrowserUndoStorage();
    if (!storage) throw new Error("missing browser storage");
    const pasta = makeItem();
    const milk = makeItem({
      id: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      locationHint: "Fridge",
    });
    window.localStorage.setItem(
      STORAGE_KEY,
      serializePersisted({ items: [pasta, milk], reset: emptyReset(now) }),
    );
    window.localStorage.setItem(
      SHOPPING_STATE_STORAGE_KEY,
      serializeShoppingState(emptyShoppingState()),
    );
    const purchase = buildRestockPurchase(milk, now, "buy-milk", "2027-01-05", 2);
    if (!purchase) throw new Error("missing restock purchase");
    window.localStorage.setItem(
      RESTOCK_STATE_STORAGE_KEY,
      serializeRestockState(addRestockPurchase(emptyRestockState(), purchase)),
    );

    shoppingRowUndoStore.persist(
      storage,
      createShoppingRowUndoRecord(
        {
          kind: "got",
          token: { itemId: "pasta", previous: null },
          after: { row: null, itemQuantity: 0, itemExpiresAt: null },
        },
        "Pasta",
        now,
      ),
    );
    restockUndoStore.persist(
      storage,
      createRestockUndoRecord(
        { kind: "buy", purchaseId: purchase.id, itemId: "milk" },
        "Milk",
        now,
      ),
    );

    const captured: { app: ReturnType<typeof useApp> | null } = { app: null };
    function Probe() {
      captured.app = useApp();
      return null;
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await React.act(async () => {
      root!.render(
        React.createElement(AppProvider, null, React.createElement(Probe)),
      );
    });
    expect(captured.app?.hydrated).toBe(true);
    expect(captured.app?.keptActionInfo("shoppingRow")?.title).toBe("Pasta");
    expect(captured.app?.keptActionInfo("restock")?.title).toBe("Milk");

    // Another tab changes the shopping state section; this tab prunes its row copy.
    const changedShopping = normalizeShoppingState({
      rows: { pasta: { quantity: 1, expiresAt: null, notFoundAt: now.toISOString() } },
    });
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: SHOPPING_STATE_STORAGE_KEY,
          newValue: serializeShoppingState(changedShopping),
        }),
      );
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.shoppingRow)).toBeNull();
    expect(captured.app?.keptActionInfo("shoppingRow")).toBeNull();
    expect(captured.app?.keptActionInfo("restock")?.title).toBe("Milk");

    // Another tab clears the restock purchase; this tab prunes its restock copy.
    await React.act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: RESTOCK_STATE_STORAGE_KEY,
          newValue: serializeRestockState(emptyRestockState()),
        }),
      );
    });
    expect(window.localStorage.getItem(KEPT_UNDO_KEYS.restock)).toBeNull();
    expect(captured.app?.keptActionInfo("restock")).toBeNull();
  });
});
