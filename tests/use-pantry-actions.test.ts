import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { usePantryActions } from "../components/use-pantry-actions";
import { emptyRestockState } from "../lib/pantry";
import type { PantryStoredSections } from "../lib/pantry-store";
import { emptyShoppingState } from "../lib/shopping";
import { emptyReset, type PersistedState } from "../lib/storage";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function makeItem(): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: "Fridge",
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
  };
}

describe("usePantryActions hook", () => {
  it("wires card and Pantry actions to state, sections, and history", () => {
    const captured = { api: null as ReturnType<typeof usePantryActions> | null };
    const stateRef = { current: { items: [makeItem()], reset: emptyReset(NOW) } as PersistedState };
    let sections: PantryStoredSections = {
      restockState: emptyRestockState(),
      itemHistory: [],
      shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
    };
    const commits: PersistedState[] = [];
    const sectionCalls: Partial<PantryStoredSections>[] = [];

    function Probe() {
      const api = usePantryActions({
        stateRef,
        commit: (next) => {
          stateRef.current = next;
          commits.push(next);
        },
        getPantrySections: () => sections,
        setPantrySections: (next) => {
          sections = { ...sections, ...next };
          sectionCalls.push(next);
        },
      });
      captured.api = api;
      return React.createElement(
        "p",
        null,
        `${Object.keys(api).length}:${typeof api.addItems}:${typeof api.adjustQuantity}:${typeof api.completeShoppingTrip}:${typeof api.undoShoppingTrip}`,
      );
    }

    const html = renderToStaticMarkup(React.createElement(Probe));
    expect(html).toContain("47:function:function:function:function");
    const api = captured.api;
    if (!api) throw new Error("hook did not render");

    api.adjustQuantity("milk", 2);
    expect(commits).toHaveLength(1);
    expect(stateRef.current.items[0].quantity).toBe(3);
    expect(sectionCalls).toHaveLength(1);
    expect(sections.itemHistory).toHaveLength(1);
    expect(sections.itemHistory[0].kind).toBe("stock-edit");

    // Missing ids are a no-op.
    api.adjustQuantity("missing", 2);
    expect(commits).toHaveLength(1);
  });
});
