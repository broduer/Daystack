import { afterEach, describe, expect, it, vi } from "vitest";
import { buildShoppingShareText, groupShoppingForShare } from "../lib/shopping-share";
import type { ShoppingItem } from "../lib/pantry";

const NOW = new Date(2026, 11, 30, 9, 0, 0);

function row(overrides: Partial<ShoppingItem> & Pick<ShoppingItem, "key" | "title" | "group">): ShoppingItem {
  return {
    quantity: 1,
    unit: null,
    reasons: [],
    ...overrides,
  };
}

const LIST: ShoppingItem[] = [
  row({ key: "restock:buy-milk", title: "Milk", quantity: 2, unit: "L", group: "restock" }),
  row({ key: "low:bread", title: "Bread", quantity: 1, unit: "loaf", group: "low" }),
  row({ key: "use:spinach", title: "Spinach", quantity: 1, unit: "bag", group: "use-first" }),
  row({ key: "extra:soap", title: "Dish soap", quantity: 2, unit: "pack", group: "manual" }),
  row({ key: "low:oats", title: "Oats", quantity: 1, unit: "box", group: "low", notFound: true }),
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("shopping list share text and print groups", () => {
  it("builds plain checklist text from local rows only", () => {
    const text = buildShoppingShareText(LIST, NOW);
    expect(text).toBe(
      [
        "Daystack shopping list",
        "Dec 30 · 5 items",
        "",
        "Restock",
        "[ ] Milk — 2 L",
        "",
        "Running low",
        "[ ] Bread — 1 loaf",
        "[ ] Oats — 1 box — Not found",
        "",
        "Use first, or replace",
        "[ ] Spinach — 1 bag",
        "",
        "Added by you",
        "[ ] Dish soap — 2 packs",
      ].join("\n"),
    );
    expect(text).not.toMatch(/https?:\/\//i);
    expect(text).not.toContain("daystack.freebuff.site");
  });

  it("collapses line breaks in local titles so one row stays on one line", () => {
    const text = buildShoppingShareText(
      [row({ key: "extra:x", title: "  Dish\nsoap  ", quantity: 1, group: "manual" })],
      NOW,
    );
    expect(text).toContain("[ ] Dish soap — 1");
    expect(text).not.toContain("Dish\nsoap");
  });

  it("handles an empty list and groups rows in panel order", () => {
    expect(buildShoppingShareText([], NOW)).toBe(
      "Daystack shopping list\nDec 30\n\nNothing to buy right now.",
    );
    expect(groupShoppingForShare(LIST).map((group) => group.title)).toEqual([
      "Restock",
      "Running low",
      "Use first, or replace",
      "Added by you",
    ]);
    expect(groupShoppingForShare(LIST).map((group) => group.items.length)).toEqual([1, 2, 1, 1]);
  });

  it("needs no network and never calls fetch", () => {
    const blocked = vi.fn(() => {
      throw new Error("network blocked");
    });
    vi.stubGlobal("fetch", blocked);
    expect(buildShoppingShareText(LIST, NOW)).toContain("[ ] Dish soap — 2 packs");
    expect(blocked).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
