import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../lib/pantry";
import { emptyRestockState } from "../lib/pantry";
import type { PantryDataState } from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import {
  DEFAULT_SHOPPING_SECTION_ORDER,
  SHOPPING_ORDER_STORAGE_KEY,
  applyShoppingOrderChange,
  buildShoppingSectionGroups,
  classifyShoppingTitle,
  emptyShoppingOrder,
  isShoppingOrderChangeUsable,
  moveShoppingSection,
  normalizeShoppingOrder,
  parseShoppingOrder,
  serializeShoppingOrder,
  shoppingListTextForOrder,
  undoShoppingOrderChange,
  type ShoppingOrderState,
} from "../lib/shopping-order";
import {
  buildShoppingShareText,
  groupShoppingForShare,
  shoppingShareSections,
} from "../lib/shopping-share";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);

function row(key: string, title: string, group: ShoppingItem["group"] = "low"): ShoppingItem {
  return { key, title, quantity: 1, unit: null, group, reasons: ["Low stock"] };
}

function data(items: ReturnType<typeof makeScenarioItem>[]): PantryDataState {
  return {
    items,
    restockState: emptyRestockState(),
    itemHistory: [],
    shoppingState: emptyShoppingState(),
    shoppingExtras: { extras: [] },
  };
}

function enabledOrder(sections: ShoppingOrderState["sections"], assignments = {}): ShoppingOrderState {
  return normalizeShoppingOrder({ version: 1, enabled: true, sections, assignments });
}

describe("shopping list shop order and sections", () => {
  it("classifies common groceries into simple sections", () => {
    expect(classifyShoppingTitle("Apple")).toBe("produce");
    expect(classifyShoppingTitle("Milk")).toBe("dairy");
    expect(classifyShoppingTitle("Frozen peas")).toBe("frozen");
    expect(classifyShoppingTitle("Sourdough bread")).toBe("bakery");
    expect(classifyShoppingTitle("Peanut butter")).toBe("pantry");
    expect(classifyShoppingTitle("Orange juice")).toBe("drinks");
    expect(classifyShoppingTitle("Dish soap")).toBe("household");
    expect(classifyShoppingTitle("Mystery box")).toBe("other");
  });

  it("saves a valid section order and assignments and drops bad stored values", () => {
    const initial = emptyShoppingOrder();
    expect(initial.enabled).toBe(false);
    expect(initial.sections).toEqual([...DEFAULT_SHOPPING_SECTION_ORDER]);
    expect(initial.assignments).toEqual({});

    const moved = moveShoppingSection(initial, "dairy", -1);
    expect(moved.sections.slice(0, 3)).toEqual(["dairy", "produce", "frozen"]);
    expect(initial.sections[0]).toBe("produce");
    expect(moveShoppingSection(moved, "dairy", -1).sections[0]).toBe("dairy");
    expect(moveShoppingSection(initial, "produce", -1).sections).toEqual(initial.sections);
    expect(moveShoppingSection(initial, "other", 1).sections).toEqual(initial.sections);

    const stored = enabledOrder(
      ["frozen", "produce", "frozen", "produce", "dairy", "bakery", "pantry", "drinks", "household", "other"],
      { milk: "dairy", "  ": "frozen", apple: "not-a-section" },
    );
    expect(stored.sections.slice(0, 3)).toEqual(["frozen", "produce", "dairy"]);
    expect(new Set(stored.sections).size).toBe(8);
    expect(stored.assignments).toEqual({ milk: "dairy" });

    const parsed = parseShoppingOrder(serializeShoppingOrder(stored));
    expect(parsed).toEqual(stored);
    expect(SHOPPING_ORDER_STORAGE_KEY).toBe("daystack:shopping-order:v1");
    expect(parseShoppingOrder("not json").enabled).toBe(false);
    expect(parseShoppingOrder(JSON.stringify({ version: 2, enabled: true })).enabled).toBe(false);
    expect(parseShoppingOrder(JSON.stringify({ version: 1, enabled: "yes" })).enabled).toBe(false);
  });

  it("groups rows in the saved section order and respects a row override", () => {
    const list = [
      row("apple", "Apple"),
      row("milk", "Milk"),
      row("peas", "Frozen peas", "manual"),
      row("mystery", "Mystery box"),
    ];
    const order = enabledOrder(
      ["frozen", "produce", "dairy", "bakery", "pantry", "drinks", "household", "other"],
      { milk: "produce" },
    );
    const original = list.map((item) => item.key);
    const groups = buildShoppingSectionGroups(list, order);
    expect(groups.map((group) => group.id)).toEqual(["frozen", "produce", "other"]);
    expect(groups[0].items.map((item) => item.key)).toEqual(["peas"]);
    expect(groups[1].items.map((item) => item.key)).toEqual(["apple", "milk"]);
    expect(groups[2].items.map((item) => item.key)).toEqual(["mystery"]);
    // Grouping is display-only; it never changes the source row order.
    expect(list.map((item) => item.key)).toEqual(original);
    expect(buildShoppingSectionGroups([], order)).toEqual([]);
  });

  it("applies one order change without touching Pantry order and refuses stale undo", () => {
    const items = [
      makeScenarioItem(NOW, { id: "b", title: "Bread" }),
      makeScenarioItem(NOW, { id: "a", title: "Apple" }),
    ];
    const before = data(items);
    const next = enabledOrder(["dairy", "produce", "frozen", "bakery", "pantry", "drinks", "household", "other"], {
      a: "produce",
    });
    const applied = applyShoppingOrderChange(before, next);
    expect(applied).not.toBeNull();
    expect(applied!.data.items).toBe(items);
    expect(applied!.data.items.map((item) => item.id)).toEqual(["b", "a"]);
    expect(applied!.data.shoppingOrder).toEqual(next);
    expect(applied!.change.before.enabled).toBe(false);
    expect(applied!.change.after).toEqual(next);
    expect(applyShoppingOrderChange(applied!.data, next)).toBeNull();

    expect(isShoppingOrderChangeUsable(applied!.data, applied!.change)).toBe(true);
    const undone = undoShoppingOrderChange(applied!.data, applied!.change);
    expect(undone?.shoppingOrder).toEqual(emptyShoppingOrder());
    expect(undone?.items).toBe(items);

    const newer = enabledOrder(["bakery", "produce", "frozen", "dairy", "pantry", "drinks", "household", "other"]);
    const second = applyShoppingOrderChange(applied!.data, newer);
    expect(second).not.toBeNull();
    expect(isShoppingOrderChangeUsable(second!.data, applied!.change)).toBe(false);
    expect(undoShoppingOrderChange(second!.data, applied!.change)).toBeNull();
  });

  it("keeps the saved order in share text, printed share sections, and copied list text", () => {
    const list = [row("apple", "Apple"), row("milk", "Milk"), row("peas", "Frozen peas", "manual")];
    const order = enabledOrder(["frozen", "produce", "dairy", "bakery", "pantry", "drinks", "household", "other"]);

    const share = buildShoppingShareText(list, NOW, order);
    expect(share.indexOf("Frozen")).toBeLessThan(share.indexOf("Produce"));
    expect(share.indexOf("Produce")).toBeLessThan(share.indexOf("Dairy"));
    expect(share).toContain("[ ] Frozen peas — 1");
    expect(share).toContain("[ ] Apple — 1");
    expect(share).toContain("[ ] Milk — 1");
    expect(share).not.toMatch(/https?:\/\//);

    expect(shoppingShareSections(list, order).map((section) => section.id)).toEqual([
      "section-frozen",
      "section-produce",
      "section-dairy",
    ]);
    const copyText = shoppingListTextForOrder(list, order);
    expect(copyText.indexOf("Frozen")).toBeLessThan(copyText.indexOf("Produce"));
    expect(copyText).toContain("- Milk x1");
    expect(shoppingListTextForOrder(list, emptyShoppingOrder())).toBe("");

    // Without a saved order, the old grouping and share text stay the same.
    expect(groupShoppingForShare(list).map((group) => group.title)).toEqual(["Running low", "Added by you"]);
    const plain = buildShoppingShareText(list, NOW);
    expect(plain).toContain("Running low");
    expect(plain.indexOf("Milk")).toBeLessThan(plain.indexOf("Frozen peas"));
    expect(shoppingShareSections(list).map((section) => section.id)).toEqual([
      "group-low",
      "group-manual",
    ]);
  });
});
