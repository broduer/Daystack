import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fromDateInputValue } from "../lib/dates";
import { ItemHistoryList } from "../components/item-history-list";
import {
  ITEM_HISTORY_LIMIT,
  ITEM_HISTORY_STORAGE_KEY,
  buildItemHistoryEntriesForEdit,
  buildPantryHistoryEntry,
  buildRestockHistoryEntry,
  describeItemHistoryEntry,
  normalizeItemHistory,
  parseItemHistory,
  recordItemHistory,
  removeItemHistoryEntry,
  resolveImportedItemHistory,
  serializeItemHistory,
  type ItemHistoryEntry,
} from "../lib/item-history";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const DEC_25 = fromDateInputValue("2026-12-25")?.toISOString() ?? null;
const JAN_5 = fromDateInputValue("2027-01-05")?.toISOString() ?? null;

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use the milk.",
    dueAt: null,
    dueTime: null,
    expiresAt: DEC_25,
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
    ...overrides,
  };
}

function entry(id: string, changedAt: string): ItemHistoryEntry {
  const before = item({ quantity: 1 });
  const after = item({ quantity: 2, expiresAt: JAN_5 });
  return buildRestockHistoryEntry(before, after, { quantity: 1 }, changedAt, id);
}

describe("item history", () => {
  it("records a restock change with its stock and expiry difference", () => {
    const before = item({ quantity: 1, expiresAt: DEC_25 });
    const after = item({ quantity: 2, expiresAt: JAN_5 });
    const restock = buildRestockHistoryEntry(before, after, { quantity: 1 }, NOW.toISOString(), "restock-1");
    expect(restock).toMatchObject({
      id: "restock-1",
      itemId: "milk",
      itemTitle: "Milk",
      kind: "restock",
      quantityAdded: 1,
      quantityBefore: 1,
      quantityAfter: 2,
      unit: "L",
      expiryBefore: before.expiresAt,
      expiryAfter: after.expiresAt,
    });
    expect(describeItemHistoryEntry(restock)).toEqual({
      title: "Restocked",
      quantityChange: "+1 L (1 L → 2 L)",
      expiryChange: "Expiry Dec 25 → Jan 5",
    });

    const noExpiryBefore = buildRestockHistoryEntry(
      item({ expiresAt: null }),
      after,
      { quantity: 1 },
      NOW.toISOString(),
      "restock-2",
    );
    expect(describeItemHistoryEntry(noExpiryBefore).expiryChange).toBe("Expiry none → Jan 5");
  });

  it("records a manual stock edit, Used, an expiry change, an add, and a delete", () => {
    const before = item({ quantity: 1, expiresAt: DEC_25 });

    const stockEdit = buildPantryHistoryEntry(
      "stock-edit",
      before,
      item({ quantity: 3, expiresAt: DEC_25 }),
      NOW.toISOString(),
      "edit-1",
    );
    expect(stockEdit).toMatchObject({
      kind: "stock-edit",
      quantityAdded: 0,
      quantityBefore: 1,
      quantityAfter: 3,
      expiryBefore: DEC_25,
      expiryAfter: DEC_25,
    });
    expect(describeItemHistoryEntry(stockEdit)).toEqual({
      title: "Stock edited",
      quantityChange: "1 L → 3 L",
      expiryChange: "Expiry Dec 25",
    });

    const used = buildPantryHistoryEntry(
      "used",
      before,
      item({ status: "done", completedAt: NOW.toISOString() }),
      NOW.toISOString(),
      "used-1",
    );
    expect(used).toMatchObject({
      kind: "used",
      quantityAdded: 0,
      quantityBefore: 1,
      quantityAfter: 0,
      expiryBefore: DEC_25,
      expiryAfter: DEC_25,
    });
    expect(describeItemHistoryEntry(used)).toEqual({
      title: "Used",
      quantityChange: "1 L → 0 L",
      expiryChange: "Expiry Dec 25",
    });

    const expiryChange = buildPantryHistoryEntry(
      "expiry-change",
      before,
      item({ quantity: 1, expiresAt: JAN_5 }),
      NOW.toISOString(),
      "expiry-1",
    );
    expect(expiryChange).toMatchObject({
      kind: "expiry-change",
      quantityAdded: 0,
      quantityBefore: 1,
      quantityAfter: 1,
      expiryBefore: DEC_25,
      expiryAfter: JAN_5,
    });
    expect(describeItemHistoryEntry(expiryChange)).toEqual({
      title: "Expiry changed",
      quantityChange: "1 L in stock",
      expiryChange: "Expiry Dec 25 → Jan 5",
    });

    const added = buildPantryHistoryEntry(
      "added",
      null,
      item({ quantity: 2, expiresAt: DEC_25 }),
      NOW.toISOString(),
      "added-1",
    );
    expect(added).toMatchObject({
      kind: "added",
      quantityAdded: 2,
      quantityBefore: 0,
      quantityAfter: 2,
      expiryBefore: null,
      expiryAfter: DEC_25,
    });
    expect(describeItemHistoryEntry(added)).toEqual({
      title: "Added",
      quantityChange: "+2 L (0 L → 2 L)",
      expiryChange: "Expiry none → Dec 25",
    });

    const deleted = buildPantryHistoryEntry(
      "deleted",
      item({ quantity: 2, expiresAt: DEC_25 }),
      null,
      NOW.toISOString(),
      "deleted-1",
    );
    expect(deleted).toMatchObject({
      kind: "deleted",
      quantityAdded: 0,
      quantityBefore: 2,
      quantityAfter: 0,
      expiryBefore: DEC_25,
      expiryAfter: null,
    });
    expect(describeItemHistoryEntry(deleted)).toEqual({
      title: "Deleted",
      quantityChange: "2 L → 0 L",
      expiryChange: "Expiry Dec 25 → none",
    });
  });

  it("turns a card edit into history rows for expiry, stock, and category changes", () => {
    let nextId = 0;
    const makeId = () => `edit-${(nextId += 1)}`;
    const before = item({ quantity: 1, expiresAt: DEC_25 });

    expect(
      buildItemHistoryEntriesForEdit(before, item({ expiresAt: JAN_5 }), NOW.toISOString(), makeId).map(
        (row) => row.kind,
      ),
    ).toEqual(["expiry-change"]);

    const both = buildItemHistoryEntriesForEdit(
      before,
      item({ quantity: 3, expiresAt: JAN_5 }),
      NOW.toISOString(),
      makeId,
    );
    expect(both.map((row) => row.kind)).toEqual(["stock-edit", "expiry-change"]);
    expect(new Set(both.map((row) => row.id)).size).toBe(2);
    expect(both.every((row) => row.itemId === "milk")).toBe(true);

    const deleted = buildItemHistoryEntriesForEdit(
      before,
      item({ category: "Home" }),
      NOW.toISOString(),
      makeId,
    );
    expect(deleted.map((row) => row.kind)).toEqual(["deleted"]);
    expect(deleted[0]).toMatchObject({ quantityBefore: 1, quantityAfter: 0, expiryAfter: null });

    const added = buildItemHistoryEntriesForEdit(
      item({ category: "Home" }),
      item({ category: "Food", quantity: 2 }),
      NOW.toISOString(),
      makeId,
    );
    expect(added.map((row) => row.kind)).toEqual(["added"]);
    expect(added[0]).toMatchObject({ quantityBefore: 0, quantityAfter: 2, quantityAdded: 2 });

    expect(
      buildItemHistoryEntriesForEdit(
        item({ category: "Home" }),
        item({ category: "Home", title: "Rent" }),
        NOW.toISOString(),
        makeId,
      ),
    ).toEqual([]);
    expect(
      buildItemHistoryEntriesForEdit(
        item({ title: "Milk" }),
        item({ title: "Oat milk" }),
        NOW.toISOString(),
        makeId,
      ),
    ).toEqual([]);
  });

  it("keeps newest first, removes duplicate ids, and caps the list", () => {
    let history: ItemHistoryEntry[] = [];
    for (let index = 0; index <= ITEM_HISTORY_LIMIT; index += 1) {
      history = recordItemHistory(
        history,
        entry(`h-${index}`, new Date(NOW.getTime() + index * 60_000).toISOString()),
      );
    }
    expect(history).toHaveLength(ITEM_HISTORY_LIMIT);
    expect(history[0].id).toBe(`h-${ITEM_HISTORY_LIMIT}`);
    expect(history[history.length - 1].id).toBe("h-1");
    expect(recordItemHistory(history, [])).toBe(history);

    const duplicate = recordItemHistory(history, { ...history[0], quantityAdded: 3 });
    expect(duplicate).toHaveLength(ITEM_HISTORY_LIMIT);
    expect(duplicate.filter((row) => row.id === history[0].id)).toHaveLength(1);
    expect(duplicate.find((row) => row.id === history[0].id)?.quantityAdded).toBe(3);
  });

  it("round-trips all change kinds in storage and rejects bad data", () => {
    expect(ITEM_HISTORY_STORAGE_KEY).toBe("daystack:item-history:v1");
    const rows: ItemHistoryEntry[] = [
      entry("h-1", NOW.toISOString()),
      buildPantryHistoryEntry("stock-edit", item(), item({ quantity: 2 }), NOW.toISOString(), "h-2"),
      buildPantryHistoryEntry("used", item(), item({ status: "done" }), NOW.toISOString(), "h-3"),
      buildPantryHistoryEntry("expiry-change", item(), item({ expiresAt: JAN_5 }), NOW.toISOString(), "h-4"),
      buildPantryHistoryEntry("added", null, item({ quantity: 2 }), NOW.toISOString(), "h-5"),
      buildPantryHistoryEntry("deleted", item(), null, NOW.toISOString(), "h-6"),
    ];
    expect(parseItemHistory(serializeItemHistory(rows))).toEqual(normalizeItemHistory(rows));
    expect(parseItemHistory(null)).toEqual([]);
    expect(parseItemHistory("not-json")).toEqual([]);
    expect(parseItemHistory(JSON.stringify({ version: 2, entries: rows }))).toEqual([]);
    expect(
      parseItemHistory(
        JSON.stringify({ version: 1, entries: [{ ...rows[0], quantityAdded: 0, kind: "restock" }] }),
      ),
    ).toEqual([]);
    expect(
      parseItemHistory(
        JSON.stringify({ version: 1, entries: [{ ...rows[1], kind: "mystery" }] }),
      ),
    ).toEqual([]);
    expect(parseItemHistory(JSON.stringify({ version: 1, entries: [] }))).toEqual([]);
  });

  it("removes one history row and restores imported history only when a backup has it", () => {
    const rows = [entry("h-1", NOW.toISOString()), entry("h-2", new Date(NOW.getTime() + 60_000).toISOString())];
    const next = removeItemHistoryEntry(rows, "h-2");
    expect(next.map((row) => row.id)).toEqual(["h-1"]);
    expect(removeItemHistoryEntry(rows, "missing")).toBe(rows);

    expect(resolveImportedItemHistory(rows, [])).toEqual(normalizeItemHistory(rows));
    expect(resolveImportedItemHistory([], rows)).toEqual([]);
    expect(resolveImportedItemHistory(null, rows)).toBe(rows);
  });

  it("renders the change and optional item title in the item history list", () => {
    const markup = renderToStaticMarkup(
      React.createElement(ItemHistoryList, {
        entries: [entry("h-1", NOW.toISOString())],
        ariaLabel: "Item history for Milk",
      }),
    );
    expect(markup).toContain('aria-label="Item history for Milk"');
    expect(markup).toContain("Restocked · +1 L (1 L → 2 L)");
    expect(markup).toContain("Expiry Dec 25 → Jan 5");
    expect(markup).toContain(`<time dateTime="${NOW.toISOString()}"`);

    const globalMarkup = renderToStaticMarkup(
      React.createElement(ItemHistoryList, {
        entries: [
          buildPantryHistoryEntry(
            "deleted",
            item({ title: "Milk", quantity: 2 }),
            null,
            NOW.toISOString(),
            "deleted-1",
          ),
        ],
        ariaLabel: "Pantry item history",
        showItemTitle: true,
      }),
    );
    expect(globalMarkup).toContain("Pantry item history");
    expect(globalMarkup).toContain("Milk");
    expect(globalMarkup).toContain("Deleted · 2 L → 0 L");
  });
});
