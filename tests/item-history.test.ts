import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fromDateInputValue } from "../lib/dates";
import { ItemHistoryList } from "../components/item-history-list";
import {
  ITEM_HISTORY_LIMIT,
  ITEM_HISTORY_STORAGE_KEY,
  buildRestockHistoryEntry,
  describeItemHistoryEntry,
  normalizeItemHistory,
  parseItemHistory,
  recordItemHistory,
  removeItemHistoryEntry,
  serializeItemHistory,
  type ItemHistoryEntry,
} from "../lib/item-history";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use the milk.",
    dueAt: null,
    dueTime: null,
    expiresAt: fromDateInputValue("2026-12-25")?.toISOString() ?? null,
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
  const after = item({
    quantity: 2,
    expiresAt: fromDateInputValue("2027-01-05")?.toISOString() ?? null,
  });
  return buildRestockHistoryEntry(before, after, { quantity: 1 }, changedAt, id);
}

describe("item history", () => {
  it("records a restock change with its stock and expiry difference", () => {
    const before = item({ quantity: 1, expiresAt: fromDateInputValue("2026-12-25")?.toISOString() ?? null });
    const after = item({
      quantity: 2,
      expiresAt: fromDateInputValue("2027-01-05")?.toISOString() ?? null,
    });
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

  it("round-trips storage and rejects bad data", () => {
    expect(ITEM_HISTORY_STORAGE_KEY).toBe("daystack:item-history:v1");
    const rows = [entry("h-1", NOW.toISOString()), entry("h-2", new Date(NOW.getTime() + 60_000).toISOString())];
    expect(parseItemHistory(serializeItemHistory(rows))).toEqual(normalizeItemHistory(rows));
    expect(parseItemHistory(null)).toEqual([]);
    expect(parseItemHistory("not-json")).toEqual([]);
    expect(parseItemHistory(JSON.stringify({ version: 2, entries: rows }))).toEqual([]);
    expect(
      parseItemHistory(
        JSON.stringify({ version: 1, entries: [{ ...rows[0], quantityAdded: 0, kind: "restock" }] }),
      ),
    ).toEqual([]);
    expect(parseItemHistory(JSON.stringify({ version: 1, entries: [] }))).toEqual([]);
  });

  it("removes one history row and keeps the rest", () => {
    const rows = [entry("h-1", NOW.toISOString()), entry("h-2", new Date(NOW.getTime() + 60_000).toISOString())];
    const next = removeItemHistoryEntry(rows, "h-2");
    expect(next.map((row) => row.id)).toEqual(["h-1"]);
    expect(removeItemHistoryEntry(rows, "missing")).toBe(rows);
  });

  it("renders the restock change in the item history list", () => {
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
  });
});
