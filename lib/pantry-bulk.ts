import { fromDateInputValue } from "./dates";
import type { RestockPurchase } from "./pantry";
import { isItemActive } from "./stack";
import type { Item } from "./types";

export const PANTRY_BULK_STOCK_MAX = 999;

export interface BulkPantryEditInput {
  ids: string[];
  /** Empty or missing leaves stock unchanged. */
  stock?: string;
  /** Empty or missing leaves expiry unchanged. */
  expiry?: string;
  /** When true, removes the expiry date from every selected item. */
  clearExpiry?: boolean;
}

export interface BulkPantryValueSnapshot {
  quantity: number;
  expiresAt: string | null;
}

export interface BulkPantryChange {
  id: string;
  title: string;
  before: BulkPantryValueSnapshot;
  after: BulkPantryValueSnapshot;
  /** Item history rows written by this change, removed again by Undo. */
  historyEntryIds?: string[];
  /** Restock purchases pruned by this change, put back by Undo. */
  removedPurchases?: RestockPurchase[];
}

export type BulkPantryValidation =
  | { ok: true; changes: BulkPantryChange[] }
  | { ok: false; errors: string[] };

function parseStock(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0 || value > PANTRY_BULK_STOCK_MAX) return null;
  return Math.round(value * 100) / 100;
}

function parseExpiry(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const date = fromDateInputValue(trimmed);
  if (!date) return null;
  return date.toISOString();
}

/** Checks a bulk stock and expiry edit for every selected item before any write. */
export function validateBulkPantryEdit(
  items: Item[],
  input: BulkPantryEditInput,
  now: Date,
): BulkPantryValidation {
  const errors: string[] = [];
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) {
    return { ok: false, errors: ["Select at least one Pantry item."] };
  }
  const selected: Item[] = [];
  for (const id of ids) {
    const item = items.find((entry) => entry.id === id);
    if (!item || item.category !== "Food" || !isItemActive(item, now)) {
      errors.push("Some selected items are no longer active Food items.");
      break;
    }
    selected.push(item);
  }

  const rawStock = (input.stock ?? "").trim();
  const rawExpiry = (input.expiry ?? "").trim();
  const touchStock = rawStock.length > 0;
  const touchExpiry = input.clearExpiry === true || rawExpiry.length > 0;
  let quantity: number | undefined;
  let expiresAt: string | null | undefined;
  if (touchStock) {
    const parsed = parseStock(rawStock);
    if (parsed === null) {
      errors.push(`Stock must be a number from 0 to ${PANTRY_BULK_STOCK_MAX}.`);
    } else {
      quantity = parsed;
    }
  }
  if (input.clearExpiry === true) {
    expiresAt = null;
  } else if (touchExpiry) {
    const parsed = parseExpiry(rawExpiry);
    if (parsed === null) errors.push("Expiry must be a valid date.");
    else expiresAt = parsed;
  }
  if (!touchStock && !touchExpiry) {
    errors.push("Enter a stock amount or expiry date.");
  }
  if (errors.length > 0) return { ok: false, errors: [...new Set(errors)] };

  const changes: BulkPantryChange[] = [];
  for (const item of selected) {
    const before: BulkPantryValueSnapshot = {
      quantity: item.quantity,
      expiresAt: item.expiresAt ?? null,
    };
    const after: BulkPantryValueSnapshot = {
      quantity: quantity === undefined ? before.quantity : quantity,
      expiresAt: expiresAt === undefined ? before.expiresAt : expiresAt,
    };
    if (after.quantity === before.quantity && after.expiresAt === before.expiresAt) continue;
    changes.push({ id: item.id, title: item.title, before, after });
  }
  if (changes.length === 0) {
    return { ok: false, errors: ["No selected items need this change."] };
  }
  return { ok: true, changes };
}

/** Applies validated changes to a Pantry data slice, returning a new slice. */
export function applyBulkPantryChanges<T extends { items: Item[] }>(
  data: T,
  changes: BulkPantryChange[],
): T {
  const byId = new Map(changes.map((change) => [change.id, change]));
  const items = data.items.map((item) => {
    const change = byId.get(item.id);
    if (!change) return item;
    return {
      ...item,
      quantity: change.after.quantity,
      expiresAt: change.after.expiresAt,
    };
  });
  return { ...data, items };
}
