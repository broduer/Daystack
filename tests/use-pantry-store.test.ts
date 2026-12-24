import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { usePantryStore } from "../components/use-pantry-store";
import { createPantryStore, type PantryStore } from "../lib/pantry-store";
import { normalizeShoppingState } from "../lib/shopping";
import { normalizeRestockState } from "../lib/pantry";
import { serializePantrySection } from "../lib/pantry-store";
import { ITEM_HISTORY_STORAGE_KEY, RESTOCK_STATE_STORAGE_KEY, SHOPPING_STATE_STORAGE_KEY } from "../lib/pantry-store";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function Probe({ store }: { store: PantryStore }) {
  const pantry = usePantryStore(store);
  return React.createElement(
    "p",
    null,
    `${pantry.hydrated}:${pantry.restockState.purchases.length}:${pantry.itemHistory.length}:${
      Object.keys(pantry.shoppingState.rows).length
    }:${typeof pantry.importBackup}`,
  );
}

describe("usePantryStore hook", () => {
  it("renders the provided store snapshot and its actions", () => {
    const data = new Map<string, string>([
      [RESTOCK_STATE_STORAGE_KEY, serializePantrySection("restockState", normalizeRestockState({
        hiddenUntil: {},
        purchases: [
          {
            id: "buy-milk",
            itemId: "milk",
            title: "Milk",
            quantity: 1,
            unit: "L",
            newExpiry: "2027-01-05",
            stockAtPurchase: 1,
            createdAt: NOW.toISOString(),
          },
        ],
      }))],
      [
        ITEM_HISTORY_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          entries: [
            {
              id: "hist-1",
              itemId: "milk",
              itemTitle: "Milk",
              changedAt: NOW.toISOString(),
              kind: "added",
              quantityAdded: 1,
              quantityBefore: 0,
              quantityAfter: 1,
              unit: "L",
              expiryBefore: null,
              expiryAfter: null,
            },
          ],
        }),
      ],
      [
        SHOPPING_STATE_STORAGE_KEY,
        serializePantrySection(
          "shoppingState",
          normalizeShoppingState({ rows: { milk: { quantity: 1, expiresAt: null, notFoundAt: NOW.toISOString() } } }),
        ),
      ],
    ]);
    const store = createPantryStore({
      storage: {
        getItem: (key) => data.get(key) ?? null,
        setItem: (key, value) => {
          data.set(key, value);
        },
      },
    });
    store.hydrate();
    const html = renderToStaticMarkup(React.createElement(Probe, { store }));
    expect(html).toContain("true:1:1:1:function");
  });

  it("renders empty Pantry sections before hydration", () => {
    const store = createPantryStore({ storage: null });
    const html = renderToStaticMarkup(React.createElement(Probe, { store }));
    expect(html).toContain("false:0:0:0:function");
  });
});
