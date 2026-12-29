import { isExpiredItem, isLowStock, isOutOfStock, isUseSoonItem } from "./pantry";
import type { Item } from "./types";

export const PANTRY_FILTERS = [
  { id: "all", label: "All" },
  { id: "soon", label: "Use soon" },
  { id: "low", label: "Running low" },
  { id: "expired", label: "Expired" },
  { id: "out", label: "Out of stock" },
] as const;

export type PantryFilter = (typeof PANTRY_FILTERS)[number]["id"];

export type PantryFilterCounts = Record<PantryFilter, number>;

/** Same rules as the Pantry cards: in-stock windows exclude out-of-stock rows. */
export function pantryItemInFilter(item: Item, now: Date, filter: PantryFilter): boolean {
  if (filter === "soon") return isUseSoonItem(item, now);
  if (filter === "expired") return isExpiredItem(item, now);
  if (filter === "low") return isLowStock(item);
  if (filter === "out") return isOutOfStock(item);
  return true;
}

export function pantryItemMatchesQuery(item: Item, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [item.title, item.locationHint ?? "", item.unit ?? ""].some((value) =>
    value.toLowerCase().includes(needle),
  );
}

/** Filters the already-sorted Pantry rows by a quick status and a name, place, or unit search. */
export function filterPantryItems(
  items: Item[],
  now: Date,
  query: string,
  filter: PantryFilter,
): Item[] {
  return items.filter(
    (item) => pantryItemInFilter(item, now, filter) && pantryItemMatchesQuery(item, query),
  );
}

export function pantryFilterCounts(items: Item[], now: Date): PantryFilterCounts {
  const counts: PantryFilterCounts = { all: items.length, soon: 0, low: 0, expired: 0, out: 0 };
  for (const item of items) {
    if (isUseSoonItem(item, now)) counts.soon += 1;
    if (isLowStock(item)) counts.low += 1;
    if (isExpiredItem(item, now)) counts.expired += 1;
    if (isOutOfStock(item)) counts.out += 1;
  }
  return counts;
}
