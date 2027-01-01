import { describe, expect, it } from "vitest";
import type { ShoppingItem } from "../lib/pantry";
import { emptyRestockState } from "../lib/pantry";
import type { PantryDataState } from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import {
  applyShoppingOrderChange,
  buildShoppingSectionGroups,
  emptyShoppingOrder,
  isShoppingOrderChangeUsable,
  moveShoppingRow,
  normalizeShoppingOrder,
  normalizeShoppingRowOrder,
  parseShoppingOrder,
  serializeShoppingOrder,
  shoppingListTextForOrder,
  undoShoppingOrderChange,
  type ShoppingOrderState,
} from "../lib/shopping-order";
import { buildShoppingShareText, shoppingShareSections } from "../lib/shopping-share";
import {
  createShoppingOrderUndoRecord,
  shoppingOrderUndoStore,
} from "../lib/kept-action-undo";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);

function row(key: string, title: string): ShoppingItem {
  return { key, title, quantity: 1, unit: null, group: "low", reasons: ["Low stock"] };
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

function orderWithRows(
  rowOrder: ShoppingOrderState["rowOrder"],
  assignments: ShoppingOrderState["assignments"] = { apple: "produce", banana: "produce" },
): ShoppingOrderState {
  return normalizeShoppingOrder({
    version: 1,
    enabled: true,
    sections: ["produce", "dairy", "frozen", "bakery", "pantry", "drinks", "household", "other"],
    assignments,
    rowOrder,
  });
}

describe("shopping list row order inside sections", () => {
  it("normalizes saved row order, drops bad entries, and round-trips through storage", () => {
    expect(emptyShoppingOrder().rowOrder).toEqual({});
    const normalized = normalizeShoppingRowOrder({
      produce: [" banana ", "apple", "banana", 4, "", "x".repeat(200)],
      dairy: "not-an-array",
      "not-a-section": ["apple"],
      pantry: [],
    });
    expect(normalized).toEqual({ produce: ["banana", "apple"] });

    const order = orderWithRows({ produce: ["banana", "apple"] });
    const parsed = parseShoppingOrder(serializeShoppingOrder(order));
    expect(parsed).toEqual(order);
    expect(parsed.rowOrder).toEqual({ produce: ["banana", "apple"] });
    expect(normalizeShoppingOrder({ ...order, rowOrder: { produce: ["apple", "apple"] } }).rowOrder).toEqual({
      produce: ["apple"],
    });
    expect(parseShoppingOrder(JSON.stringify({ version: 1, enabled: true, sections: [], rowOrder: "bad" })).rowOrder).toEqual(
      {},
    );
  });

  it("moves one row up or down inside its section and stops at the edges", () => {
    const list = [row("apple", "Apple"), row("milk", "Milk"), row("banana", "Banana")];
    const base = orderWithRows({ produce: ["apple", "banana"] });
    const movedUp = moveShoppingRow(base, list, "produce", "banana", -1);
    expect(movedUp.rowOrder?.produce).toEqual(["banana", "apple"]);
    expect(movedUp.assignments).toEqual(base.assignments);
    expect(base.rowOrder?.produce).toEqual(["apple", "banana"]);

    const movedDown = moveShoppingRow(movedUp, list, "produce", "banana", 1);
    expect(movedDown.rowOrder?.produce).toEqual(["apple", "banana"]);

    // The row at the top cannot move up and the row at the bottom cannot move down.
    expect(moveShoppingRow(base, list, "produce", "apple", -1).rowOrder?.produce).toEqual([
      "apple",
      "banana",
    ]);
    expect(moveShoppingRow(base, list, "produce", "banana", 1).rowOrder?.produce).toEqual([
      "apple",
      "banana",
    ]);
    // A row outside the section or an unknown section leaves the order unchanged.
    expect(moveShoppingRow(base, list, "produce", "milk", 1).rowOrder?.produce).toEqual([
      "apple",
      "banana",
    ]);
    expect(moveShoppingRow(base, list, "dairy", "milk", 1).rowOrder).toEqual({
      produce: ["apple", "banana"],
    });
  });

  it("applies row order inside each section and keeps unlisted rows stable", () => {
    const list = [
      row("apple", "Apple"),
      row("banana", "Banana"),
      row("milk", "Milk"),
      row("peach", "Peach"),
    ];
    const order = orderWithRows(
      { produce: ["peach", "apple"], dairy: ["milk"] },
      { apple: "produce", banana: "produce" },
    );
    const keysOf = (groups: ReturnType<typeof buildShoppingSectionGroups>) =>
      groups.map((group) => [group.id, group.items.map((item) => item.key)]);
    expect(keysOf(buildShoppingSectionGroups(list, order))).toEqual([
      ["produce", ["peach", "apple", "banana"]],
      ["dairy", ["milk"]],
    ]);
    // A saved key that is no longer on the list is ignored.
    const stale = orderWithRows(
      { produce: ["gone", "banana"] },
      { apple: "produce", banana: "produce" },
    );
    expect(keysOf(buildShoppingSectionGroups(list, stale))).toEqual([
      ["produce", ["banana", "apple", "peach"]],
      ["dairy", ["milk"]],
    ]);
    // Source order is never changed.
    expect(list.map((item) => item.key)).toEqual(["apple", "banana", "milk", "peach"]);
  });

  it("follows row order in copied list text and shared or printed sections", () => {
    const list = [row("apple", "Apple"), row("banana", "Banana"), row("milk", "Milk")];
    const order = orderWithRows({ produce: ["banana", "apple"] });
    const copyText = shoppingListTextForOrder(list, order);
    expect(copyText.indexOf("Banana")).toBeLessThan(copyText.indexOf("Apple"));
    expect(copyText.indexOf("- Banana x1")).toBeGreaterThan(-1);
    const share = buildShoppingShareText(list, NOW, order);
    expect(share.indexOf("Banana")).toBeLessThan(share.indexOf("Apple"));
    const produce = shoppingShareSections(list, order).find((section) => section.id === "section-produce");
    expect(produce?.items.map((item) => item.title)).toEqual(["Banana", "Apple"]);
  });

  it("saves row order with Undo and refuses a stale copy after another row move", () => {
    const items = [
      makeScenarioItem(NOW, { id: "apple", title: "Apple" }),
      makeScenarioItem(NOW, { id: "banana", title: "Banana" }),
    ];
    const before = data(items);
    const next = orderWithRows({ produce: ["banana", "apple"] });
    const applied = applyShoppingOrderChange(before, next);
    expect(applied).not.toBeNull();
    expect(applied!.change.before.rowOrder).toEqual({});
    expect(applied!.change.after.rowOrder).toEqual({ produce: ["banana", "apple"] });
    expect(applied!.data.items).toBe(items);
    expect(isShoppingOrderChangeUsable(applied!.data, applied!.change)).toBe(true);

    const undone = undoShoppingOrderChange(applied!.data, applied!.change);
    expect(undone?.shoppingOrder).toEqual(emptyShoppingOrder());
    expect(undone?.items).toBe(items);

    const second = applyShoppingOrderChange(applied!.data, orderWithRows({ produce: ["apple", "banana"] }));
    expect(second).not.toBeNull();
    expect(isShoppingOrderChangeUsable(second!.data, applied!.change)).toBe(false);
    expect(undoShoppingOrderChange(second!.data, applied!.change)).toBeNull();
  });

  it("keeps row order through the kept action store round trip", () => {
    const before = emptyShoppingOrder();
    const after = orderWithRows(
      { produce: ["banana", "apple"] },
      { apple: "produce", banana: "produce" },
    );
    const record = createShoppingOrderUndoRecord({ change: { before, after } }, NOW);
    expect(record.title).toBe("Shop order");
    const parsed = shoppingOrderUndoStore.parse(shoppingOrderUndoStore.serialize(record), NOW);
    expect(parsed?.payload.change.after.rowOrder).toEqual({ produce: ["banana", "apple"] });
    expect(parsed?.payload.change.before.rowOrder).toEqual({});
  });
});
