import { describe, expect, it } from "vitest";
import {
  ITEM_HISTORY_KIND_FILTERS,
  buildPantryHistoryEntry,
  filterItemHistory,
  itemHistoryKindCounts,
  itemHistoryNameOptions,
  normalizeHistoryItemName,
  type ItemHistoryEntry,
} from "../lib/item-history";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0).toISOString();

function item(overrides: Partial<Item> = {}): Item {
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
    createdAt: NOW,
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
    ...overrides,
  };
}

function restock(id: string, at: string): ItemHistoryEntry {
  return {
    id,
    itemId: "milk",
    itemTitle: "Milk",
    changedAt: at,
    kind: "restock",
    quantityAdded: 1,
    quantityBefore: 1,
    quantityAfter: 2,
    unit: "L",
    expiryBefore: null,
    expiryAfter: null,
  };
}

function entries(): ItemHistoryEntry[] {
  return [
    restock("restock-1", NOW),
    buildPantryHistoryEntry("used", item(), item({ quantity: 0 }), NOW, "milk-used"),
    buildPantryHistoryEntry("stock-edit", item(), item({ quantity: 4 }), NOW, "milk-edit"),
    buildPantryHistoryEntry("expiry-change", item(), item({ expiresAt: NOW }), NOW, "milk-expiry"),
    buildPantryHistoryEntry("added", item({ id: "bread", title: "Bread", unit: "loaf" }), null, NOW, "bread-added"),
    buildPantryHistoryEntry(
      "deleted",
      item({ id: "eggs", title: "Eggs", unit: "box" }),
      null,
      NOW,
      "eggs-deleted",
    ),
    buildPantryHistoryEntry(
      "used",
      item({ id: "soup", title: "  soup  ", unit: "can" }),
      item({ id: "soup", title: "  soup  ", unit: "can", quantity: 0 }),
      NOW,
      "soup-used",
    ),
  ];
}

describe("Pantry item history filters", () => {
  it("lists All and every change type in stored order with plain labels", () => {
    expect(ITEM_HISTORY_KIND_FILTERS.map((filter) => filter.id)).toEqual([
      "all",
      "restock",
      "stock-edit",
      "used",
      "expiry-change",
      "added",
      "deleted",
    ]);
    expect(ITEM_HISTORY_KIND_FILTERS[0]).toEqual({ id: "all", label: "All" });
    expect(ITEM_HISTORY_KIND_FILTERS.find((filter) => filter.id === "stock-edit")?.label).toBe(
      "Stock edited",
    );
  });

  it("compares item names without case or extra spaces", () => {
    expect(normalizeHistoryItemName("  Soy   Milk  ")).toBe("soy milk");
  });

  it("counts every change type for all items", () => {
    expect(itemHistoryKindCounts(entries())).toEqual({
      all: 7,
      restock: 1,
      "stock-edit": 1,
      used: 2,
      "expiry-change": 1,
      added: 1,
      deleted: 1,
    });
  });

  it("facets type counts by the chosen item name", () => {
    const counts = itemHistoryKindCounts(entries(), "  MILK ");
    expect(counts).toEqual({
      all: 4,
      restock: 1,
      "stock-edit": 1,
      used: 1,
      "expiry-change": 1,
      added: 0,
      deleted: 0,
    });
  });

  it("lists every item name sorted with counts under the chosen type", () => {
    const options = itemHistoryNameOptions(entries(), "all");
    expect(options.map((option) => option.name)).toEqual(["Bread", "Eggs", "Milk", "soup"]);
    expect(options.map((option) => option.count)).toEqual([1, 1, 4, 1]);

    const usedOnly = itemHistoryNameOptions(entries(), "used");
    expect(usedOnly.map((option) => option.name)).toEqual(["Bread", "Eggs", "Milk", "soup"]);
    expect(usedOnly.map((option) => option.count)).toEqual([0, 0, 1, 1]);
  });

  it("filters by exact normalized item name and by type together", () => {
    const all = entries();
    expect(filterItemHistory(all).map((entry) => entry.id)).toEqual([
      "restock-1",
      "milk-used",
      "milk-edit",
      "milk-expiry",
      "bread-added",
      "eggs-deleted",
      "soup-used",
    ]);
    expect(filterItemHistory(all, "all", "milk").map((entry) => entry.id)).toEqual([
      "restock-1",
      "milk-used",
      "milk-edit",
      "milk-expiry",
    ]);
    expect(filterItemHistory(all, "used", "milk").map((entry) => entry.id)).toEqual(["milk-used"]);
    expect(filterItemHistory(all, "deleted", "milk")).toEqual([]);
    expect(filterItemHistory(all, "all", "SOUP").map((entry) => entry.id)).toEqual(["soup-used"]);
    expect(filterItemHistory(all, "all", "mil")).toEqual([]);
  });

  it("keeps entries in their original order after filtering", () => {
    const filtered = filterItemHistory(entries(), "used");
    expect(filtered.map((entry) => entry.id)).toEqual(["milk-used", "soup-used"]);
  });
});
