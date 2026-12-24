import { describe, expect, it } from "vitest";
import { suggestedRestockExpiry, type ShoppingItem } from "../lib/pantry";
import {
  SHOPPING_TRIP_DRAFT_RESET_EVENT,
  SHOPPING_TRIP_STORAGE_KEY,
  beginShoppingTripDraft,
  clearStoredShoppingTripDraft,
  emptyShoppingTripDraft,
  evaluateShoppingTripDraft,
  formatTripQuantity,
  loadStoredShoppingTripDraft,
  normalizeShoppingTripDraft,
  parseShoppingTripDraft,
  parseTripBoughtQuantity,
  persistStoredShoppingTripDraft,
  pruneShoppingTripDraft,
  serializeShoppingTripDraft,
  shoppingTripSummaryLine,
  toggleShoppingTripDraftRow,
  tripDraftDefaults,
  updateShoppingTripDraftRow,
} from "../lib/shopping-trip";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const TODAY = "2026-12-23";

function row(key: string, quantity: number, unit: string | null, group: ShoppingItem["group"] = "low"): ShoppingItem {
  return { key, title: key[0].toUpperCase() + key.slice(1), quantity, unit, group, reasons: ["Low stock"] };
}

const MILK = row("milk", 1, "L");
const PASTA = row("pasta", 3, "box");
const RESTOCK = row("restock:buy-1", 2, "L", "restock");

describe("shopping trip draft", () => {
  it("ticks rows with default amount and expiry, then edits amount and expiry", () => {
    const start = beginShoppingTripDraft(emptyShoppingTripDraft());
    expect(start).toEqual({ active: true, rows: {} });
    const defaults = tripDraftDefaults(MILK, NOW);
    expect(defaults).toEqual({ quantity: "1", newExpiry: suggestedRestockExpiry(NOW) });
    expect(defaults.newExpiry).toBe("2026-12-30");

    const ticked = toggleShoppingTripDraftRow(start, "milk", defaults);
    expect(ticked.rows.milk).toEqual({ quantity: "1", newExpiry: "2026-12-30" });

    const editedAmount = updateShoppingTripDraftRow(ticked, "milk", "quantity", "2.5");
    expect(editedAmount.rows.milk.quantity).toBe("2.5");
    const editedExpiry = updateShoppingTripDraftRow(editedAmount, "milk", "newExpiry", "2027-01-05");
    expect(editedExpiry.rows.milk).toEqual({ quantity: "2.5", newExpiry: "2027-01-05" });
    expect(updateShoppingTripDraftRow(editedExpiry, "missing", "quantity", "4")).toBe(editedExpiry);
    expect(updateShoppingTripDraftRow(editedExpiry, "milk", "quantity", "2.5")).toBe(editedExpiry);

    const unticked = toggleShoppingTripDraftRow(editedExpiry, "milk", defaults);
    expect(unticked).toEqual({ active: true, rows: {} });
  });

  it("keeps the trip draft across a screen change and restores the edited amount", () => {
    const draft = updateShoppingTripDraftRow(
      updateShoppingTripDraftRow(
        toggleShoppingTripDraftRow(toggleShoppingTripDraftRow(
          beginShoppingTripDraft(emptyShoppingTripDraft()),
          "milk",
          tripDraftDefaults(MILK, NOW),
        ), "pasta", tripDraftDefaults(PASTA, NOW)),
        "milk",
        "quantity",
        "2.5",
      ),
      "milk",
      "newExpiry",
      "2027-01-05",
    );

    // This is what happens when the Pantry screen unmounts and mounts again.
    const saved = serializeShoppingTripDraft(draft);
    const restored = parseShoppingTripDraft(saved);
    expect(restored).toEqual(draft);
    expect(restored?.active).toBe(true);
    expect(restored?.rows.milk).toEqual({ quantity: "2.5", newExpiry: "2027-01-05" });
    expect(restored?.rows.pasta).toEqual({ quantity: "3", newExpiry: "2026-12-30" });

    const evaluation = evaluateShoppingTripDraft(restored!, [MILK, PASTA, RESTOCK], TODAY);
    expect(evaluation.ready).toBe(true);
    expect(evaluation.count).toBe(2);
    expect(evaluation.selections.map((selection) => [selection.entry.key, selection.quantity, selection.newExpiry])).toEqual([
      ["milk", 2.5, "2027-01-05"],
      ["pasta", 3, "2026-12-30"],
    ]);
    expect(evaluation.totalQuantity).toBe(5.5);
  });

  it("keeps an empty active trip draft and returns null for no valid draft", () => {
    const started = beginShoppingTripDraft(emptyShoppingTripDraft());
    expect(parseShoppingTripDraft(serializeShoppingTripDraft(started))).toEqual(started);
    expect(beginShoppingTripDraft({ active: true, rows: { milk: { quantity: "2", newExpiry: "2027-01-05" } } })).toEqual({
      active: true,
      rows: { milk: { quantity: "2", newExpiry: "2027-01-05" } },
    });
    expect(parseShoppingTripDraft(null)).toBeNull();
    expect(parseShoppingTripDraft("{broken")).toBeNull();
    expect(parseShoppingTripDraft(JSON.stringify({ version: 2, active: true, rows: {} }))).toBeNull();
    expect(parseShoppingTripDraft(serializeShoppingTripDraft(emptyShoppingTripDraft()))).toBeNull();
  });

  it("prunes rows that left the shopping list and keeps valid rows", () => {
    const draft = {
      active: true,
      rows: {
        milk: { quantity: "2", newExpiry: "2027-01-05" },
        pasta: { quantity: "3", newExpiry: "2026-12-30" },
      },
    };
    const kept = pruneShoppingTripDraft(draft, new Set(["milk"]));
    expect(kept).toEqual({
      active: true,
      rows: { milk: { quantity: "2", newExpiry: "2027-01-05" } },
    });
    expect(pruneShoppingTripDraft(draft, new Set(["milk", "pasta"]))).toBe(draft);
    expect(normalizeShoppingTripDraft({ active: true, rows: { milk: { quantity: "2a", newExpiry: "2027-01-05x" } } })).toEqual({
      active: true,
      rows: { milk: { quantity: "2", newExpiry: "2027-01-05" } },
    });
  });

  it("validates bought amounts and flags invalid quantities or expiry dates", () => {
    expect(parseTripBoughtQuantity("2.5")).toBe(2.5);
    expect(parseTripBoughtQuantity(" 4 ")).toBe(4);
    expect(parseTripBoughtQuantity("0")).toBeNull();
    expect(parseTripBoughtQuantity("-1")).toBeNull();
    expect(parseTripBoughtQuantity("1000")).toBeNull();
    expect(parseTripBoughtQuantity("abc")).toBeNull();
    expect(parseTripBoughtQuantity("")).toBeNull();
    expect(parseTripBoughtQuantity("0.001")).toBeNull();
    expect(formatTripQuantity(2.5)).toBe("2.5");
    expect(formatTripQuantity(3)).toBe("3");

    const base = beginShoppingTripDraft(emptyShoppingTripDraft());
    const ticked = toggleShoppingTripDraftRow(base, "milk", tripDraftDefaults(MILK, NOW));
    const invalidQuantity = updateShoppingTripDraftRow(ticked, "milk", "quantity", "0");
    const badQuantity = evaluateShoppingTripDraft(invalidQuantity, [MILK, PASTA], TODAY);
    expect(badQuantity.ready).toBe(false);
    expect(badQuantity.hasInvalidQuantity).toBe(true);
    expect(badQuantity.selections).toEqual([]);

    const invalidExpiry = updateShoppingTripDraftRow(ticked, "milk", "newExpiry", "2026-12-22");
    const badExpiry = evaluateShoppingTripDraft(invalidExpiry, [MILK, PASTA], TODAY);
    expect(badExpiry.ready).toBe(false);
    expect(badExpiry.hasInvalidExpiry).toBe(true);
    expect(badExpiry.hasInvalidQuantity).toBe(false);
    for (const impossible of ["2026-02-31", "2026-13-01", "2026-04-31"]) {
      const badDate = evaluateShoppingTripDraft(
        updateShoppingTripDraftRow(ticked, "milk", "newExpiry", impossible),
        [MILK, PASTA],
        TODAY,
      );
      expect(badDate.ready).toBe(false);
      expect(badDate.hasInvalidExpiry).toBe(true);
      expect(badDate.selections).toEqual([]);
    }

    const restockInDraft = { active: true, rows: { ...ticked.rows, "restock:buy-1": { quantity: "2", newExpiry: "2027-01-05" } } };
    const restockIgnored = evaluateShoppingTripDraft(restockInDraft, [MILK, RESTOCK], TODAY);
    expect(restockIgnored.count).toBe(1);
    expect(restockIgnored.totalQuantity).toBe(1);
  });

  it("loads, saves, and clears the kept draft and removes bad stored data", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: (key: string) => {
        values.delete(key);
      },
    };
    expect(loadStoredShoppingTripDraft(null)).toBeNull();
    expect(loadStoredShoppingTripDraft(storage)).toBeNull();
    values.set(SHOPPING_TRIP_STORAGE_KEY, "{broken");
    expect(loadStoredShoppingTripDraft(storage)).toBeNull();
    expect(values.has(SHOPPING_TRIP_STORAGE_KEY)).toBe(false);

    const draft = {
      active: true,
      rows: { milk: { quantity: "2.5", newExpiry: "2027-01-05" } },
    };
    persistStoredShoppingTripDraft(storage, draft);
    expect(loadStoredShoppingTripDraft(storage)).toEqual(draft);
    persistStoredShoppingTripDraft(storage, emptyShoppingTripDraft());
    expect(values.has(SHOPPING_TRIP_STORAGE_KEY)).toBe(false);

    values.set(SHOPPING_TRIP_STORAGE_KEY, "stale");
    const removed: string[] = [];
    const events: string[] = [];
    clearStoredShoppingTripDraft({
      localStorage: {
        removeItem: (key: string) => {
          removed.push(key);
          values.delete(key);
        },
      },
      dispatchEvent: (event: Event) => {
        events.push(event.type);
        return true;
      },
    });
    expect(removed).toEqual([SHOPPING_TRIP_STORAGE_KEY]);
    expect(events).toEqual([SHOPPING_TRIP_DRAFT_RESET_EVENT]);
    expect(values.has(SHOPPING_TRIP_STORAGE_KEY)).toBe(false);
  });

  it("builds the summary line with the edited total", () => {
    expect(shoppingTripSummaryLine({ count: 1, totalQuantity: 1 })).toBe(
      "Shopping trip added 1 row to Pantry · 1 item total.",
    );
    expect(shoppingTripSummaryLine({ count: 2, totalQuantity: 5.5 })).toBe(
      "Shopping trip added 2 rows to Pantry · 5.5 items total.",
    );
    expect(shoppingTripSummaryLine({ count: 3, totalQuantity: 0.5 })).toBe(
      "Shopping trip added 3 rows to Pantry · 0.5 items total.",
    );
  });
});
