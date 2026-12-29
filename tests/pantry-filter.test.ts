import { describe, expect, it } from "vitest";
import { addDays } from "../lib/dates";
import {
  PANTRY_FILTERS,
  filterPantryItems,
  pantryFilterCounts,
  pantryItemInFilter,
  pantryItemMatchesQuery,
} from "../lib/pantry-filter";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 29, 9, 0, 0);

function food(overrides: Partial<Item>): Item {
  return {
    id: "item",
    title: "Item",
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: addDays(NOW, -1).toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: 1,
    ...overrides,
  };
}

const MILK = food({
  id: "milk",
  title: "Milk",
  locationHint: "Fridge door",
  unit: "L",
  quantity: 1,
  lowStockThreshold: 2,
  expiresAt: addDays(NOW, 1).toISOString(),
});
const YOGURT = food({
  id: "yogurt",
  title: "Yogurt",
  locationHint: "Fridge shelf",
  quantity: 2,
  expiresAt: addDays(NOW, -1).toISOString(),
});
const RICE = food({
  id: "rice",
  title: "Rice",
  locationHint: "Cupboard",
  quantity: 0,
  lowStockThreshold: 1,
  expiresAt: addDays(NOW, -5).toISOString(),
});
const BREAD = food({
  id: "bread",
  title: "Bread",
  locationHint: "Freezer",
  unit: "loaf",
  quantity: 2,
  expiresAt: addDays(NOW, 2).toISOString(),
});
const PASTA = food({
  id: "pasta",
  title: "Pasta",
  locationHint: "Cupboard",
  unit: "box",
  quantity: 3,
  expiresAt: addDays(NOW, 10).toISOString(),
});

// Expiry-sorted order, as the Pantry page passes it in.
const FOOD = [RICE, YOGURT, MILK, BREAD, PASTA];

function ids(items: Item[]): string[] {
  return items.map((item) => item.id);
}

describe("pantry search and filters", () => {
  it("has the five quick filters in a stable order", () => {
    expect(PANTRY_FILTERS.map((filter) => filter.id)).toEqual([
      "all",
      "soon",
      "low",
      "expired",
      "out",
    ]);
    expect(PANTRY_FILTERS.map((filter) => filter.label)).toEqual([
      "All",
      "Use soon",
      "Running low",
      "Expired",
      "Out of stock",
    ]);
  });

  it("counts every quick filter with the same rules as the Pantry cards", () => {
    expect(pantryFilterCounts(FOOD, NOW)).toEqual({
      all: 5,
      soon: 2,
      low: 2,
      expired: 1,
      out: 1,
    });
  });

  it("keeps out-of-stock items out of the use-soon and expired filters", () => {
    expect(pantryItemInFilter(RICE, NOW, "out")).toBe(true);
    expect(pantryItemInFilter(RICE, NOW, "low")).toBe(true);
    expect(pantryItemInFilter(RICE, NOW, "soon")).toBe(false);
    expect(pantryItemInFilter(RICE, NOW, "expired")).toBe(false);
  });

  it("filters by status and keeps expiry-sorted order", () => {
    expect(ids(filterPantryItems(FOOD, NOW, "", "all"))).toEqual([
      "rice",
      "yogurt",
      "milk",
      "bread",
      "pasta",
    ]);
    expect(ids(filterPantryItems(FOOD, NOW, "", "soon"))).toEqual(["milk", "bread"]);
    expect(ids(filterPantryItems(FOOD, NOW, "", "low"))).toEqual(["rice", "milk"]);
    expect(ids(filterPantryItems(FOOD, NOW, "", "expired"))).toEqual(["yogurt"]);
    expect(ids(filterPantryItems(FOOD, NOW, "", "out"))).toEqual(["rice"]);
  });

  it("matches names, places, and units without case or extra spaces", () => {
    expect(pantryItemMatchesQuery(MILK, "  MILK ")).toBe(true);
    expect(pantryItemMatchesQuery(MILK, "fridge door")).toBe(true);
    expect(pantryItemMatchesQuery(PASTA, "box")).toBe(true);
    expect(pantryItemMatchesQuery(PASTA, "freezer")).toBe(false);
    expect(pantryItemMatchesQuery(PASTA, "   ")).toBe(true);
    expect(ids(filterPantryItems(FOOD, NOW, "fridge", "all"))).toEqual(["yogurt", "milk"]);
    expect(ids(filterPantryItems(FOOD, NOW, "CUPBOARD", "all"))).toEqual(["rice", "pasta"]);
  });

  it("combines a query with the active status filter", () => {
    expect(ids(filterPantryItems(FOOD, NOW, "fridge", "expired"))).toEqual(["yogurt"]);
    expect(ids(filterPantryItems(FOOD, NOW, "milk", "expired"))).toEqual([]);
    expect(ids(filterPantryItems(FOOD, NOW, "bread", "soon"))).toEqual(["bread"]);
    expect(ids(filterPantryItems(FOOD, NOW, "box", "out"))).toEqual([]);
  });

  it("handles missing optional fields and an empty pantry", () => {
    const plain = food({ id: "plain", title: "Plain oats" });
    expect(pantryItemMatchesQuery(plain, "oats")).toBe(true);
    expect(pantryItemMatchesQuery(plain, "fridge")).toBe(false);
    expect(filterPantryItems([], NOW, "milk", "all")).toEqual([]);
    expect(pantryFilterCounts([], NOW)).toEqual({ all: 0, soon: 0, low: 0, expired: 0, out: 0 });
  });
});
