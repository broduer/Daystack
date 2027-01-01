import { z } from "zod";
import { formatShortDate, parseIso } from "./dates";
import { quantityLabel, type RestockPurchase } from "./pantry";
import type { Item } from "./types";

export const ITEM_HISTORY_STORAGE_KEY = "daystack:item-history:v1";
export const ITEM_HISTORY_LIMIT = 100;

export const ITEM_HISTORY_KINDS = [
  "restock",
  "stock-edit",
  "used",
  "expiry-change",
  "added",
  "deleted",
] as const;
export type ItemHistoryKind = (typeof ITEM_HISTORY_KINDS)[number];
export type PantryHistoryKind = Exclude<ItemHistoryKind, "restock">;

export interface ItemHistoryEntry {
  id: string;
  itemId: string;
  itemTitle: string;
  /** ISO timestamp when the change happened. */
  changedAt: string;
  kind: ItemHistoryKind;
  /** Marks rows created by the week plan Cooked action. */
  origin?: "week-plan";
  /** Positive stock added by a Restock or an add; zero for other changes. */
  quantityAdded: number;
  quantityBefore: number;
  quantityAfter: number;
  unit: string | null;
  /** ISO timestamp of the expiry before the change, or null when there was none. */
  expiryBefore: string | null;
  /** ISO timestamp of the expiry after the change, or null when there is none. */
  expiryAfter: string | null;
}

export interface ItemHistoryDescription {
  title: string;
  quantityChange: string;
  expiryChange: string;
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

export const itemHistoryEntrySchema = z
  .object({
    id: z.string().min(1).max(120),
    itemId: z.string().min(1),
    itemTitle: z.string().min(1).max(200),
    changedAt: isoString,
    kind: z.enum(ITEM_HISTORY_KINDS),
    origin: z.literal("week-plan").optional(),
    quantityAdded: z.number().finite().min(0).max(999),
    quantityBefore: z.number().finite().min(0).max(999),
    quantityAfter: z.number().finite().min(0).max(999),
    unit: z.string().max(24).nullable(),
    expiryBefore: isoString.nullable(),
    expiryAfter: isoString.nullable(),
  })
  .superRefine((entry, context) => {
    if (entry.kind === "restock" && entry.quantityAdded <= 0) {
      context.addIssue({
        code: "custom",
        path: ["quantityAdded"],
        message: "A restock must add stock.",
      });
    }
  });

export const itemHistoryEntriesSchema = z.array(itemHistoryEntrySchema).max(500);

const itemHistoryFileSchema = z.object({
  version: z.literal(1),
  entries: itemHistoryEntriesSchema,
});

/** Newest first, unique ids, capped at the last hundred changes. */
export function normalizeItemHistory(entries: ItemHistoryEntry[]): ItemHistoryEntry[] {
  const sorted = [...entries].sort((a, b) => {
    const timeDiff = new Date(b.changedAt).getTime() - new Date(a.changedAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return b.id.localeCompare(a.id);
  });
  const seen = new Set<string>();
  const unique: ItemHistoryEntry[] = [];
  for (const entry of sorted) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    unique.push(entry);
  }
  return unique.slice(0, ITEM_HISTORY_LIMIT);
}

/** Builds the history row for a completed Restock purchase. */
export function buildRestockHistoryEntry(
  before: Item,
  after: Item,
  purchase: Pick<RestockPurchase, "quantity">,
  changedAt: string,
  id: string,
): ItemHistoryEntry {
  return {
    id,
    itemId: before.id,
    itemTitle: after.title,
    changedAt,
    kind: "restock",
    quantityAdded: purchase.quantity,
    quantityBefore: before.quantity,
    quantityAfter: after.quantity,
    unit: after.unit ?? null,
    expiryBefore: before.expiresAt ?? null,
    expiryAfter: after.expiresAt ?? null,
  };
}

/**
 * Builds one history row for a Pantry stock change. An add has no before item;
 * a delete has no after item. Used and deleted items count as zero stock after
 * the change. Used keeps the item's expiry; deleted clears it.
 */
export function buildPantryHistoryEntry(
  kind: PantryHistoryKind,
  before: Item | null,
  after: Item | null,
  changedAt: string,
  id: string,
): ItemHistoryEntry {
  const base = after ?? before;
  if (!base) throw new Error("Item history needs an item before or after the change.");
  const quantityBefore = kind === "added" ? 0 : (before?.quantity ?? 0);
  const quantityAfter = kind === "used" || kind === "deleted" ? 0 : (after?.quantity ?? 0);
  const expiryBefore = kind === "added" ? null : (before?.expiresAt ?? null);
  const expiryAfter = kind === "deleted" ? null : ((after ?? before)?.expiresAt ?? null);
  return {
    id,
    itemId: base.id,
    itemTitle: base.title,
    changedAt,
    kind,
    quantityAdded: kind === "added" ? quantityAfter : 0,
    quantityBefore,
    quantityAfter,
    unit: base.unit ?? null,
    expiryBefore,
    expiryAfter,
  };
}

/**
 * Builds one Used row for part of a food item, such as a cooked week plan day.
 * The amount after the change is the stock left, not always zero.
 */
export function buildUsedHistoryEntry(
  before: Item,
  after: Item,
  changedAt: string,
  id: string,
): ItemHistoryEntry {
  return {
    ...buildPantryHistoryEntry("used", before, after, changedAt, id),
    quantityAfter: after.quantity,
  };
}

/**
 * Builds the history rows caused by one card edit. Expiry changes and stock
 * edits are logged separately when both happen together. Moving a Food item
 * out of Pantry counts as a delete; moving one into Pantry counts as an add.
 */
export function buildItemHistoryEntriesForEdit(
  before: Item,
  after: Item,
  changedAt: string,
  makeId: () => string,
): ItemHistoryEntry[] {
  const entries: ItemHistoryEntry[] = [];
  const beforeFood = before.category === "Food";
  const afterFood = after.category === "Food";
  if (beforeFood && !afterFood) {
    entries.push(buildPantryHistoryEntry("deleted", before, null, changedAt, makeId()));
    return entries;
  }
  if (!beforeFood && afterFood) {
    entries.push(buildPantryHistoryEntry("added", null, after, changedAt, makeId()));
    return entries;
  }
  if (!beforeFood) return entries;
  if (after.quantity !== before.quantity) {
    entries.push(buildPantryHistoryEntry("stock-edit", before, after, changedAt, makeId()));
  }
  if ((before.expiresAt ?? null) !== (after.expiresAt ?? null)) {
    entries.push(buildPantryHistoryEntry("expiry-change", before, after, changedAt, makeId()));
  }
  return entries;
}

/** Adds one or more history rows at the top and keeps the last hundred changes. */
export function recordItemHistory(
  current: ItemHistoryEntry[],
  entries: ItemHistoryEntry | ItemHistoryEntry[],
): ItemHistoryEntry[] {
  const list = Array.isArray(entries) ? entries : [entries];
  if (list.length === 0) return current;
  return normalizeItemHistory([...list, ...current]);
}

/** Removes one history row, such as when its restock is undone. */
export function removeItemHistoryEntry(
  current: ItemHistoryEntry[],
  entryId: string,
): ItemHistoryEntry[] {
  const next = current.filter((entry) => entry.id !== entryId);
  return next.length === current.length ? current : next;
}

/** A backup with item history replaces the local log; an older backup keeps it. */
export function resolveImportedItemHistory(
  imported: ItemHistoryEntry[] | null,
  local: ItemHistoryEntry[],
): ItemHistoryEntry[] {
  return imported === null ? local : normalizeItemHistory(imported);
}

export function parseItemHistory(raw: string | null): ItemHistoryEntry[] {
  if (!raw) return [];
  try {
    const parsed = itemHistoryFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    return normalizeItemHistory(parsed.data.entries);
  } catch {
    return [];
  }
}

export function serializeItemHistory(entries: ItemHistoryEntry[]): string {
  return JSON.stringify({ version: 1, entries: normalizeItemHistory(entries) });
}

export const ITEM_HISTORY_KIND_LABELS: Record<ItemHistoryKind, string> = {
  restock: "Restocked",
  "stock-edit": "Stock edited",
  used: "Used",
  "expiry-change": "Expiry changed",
  added: "Added",
  deleted: "Deleted",
};

export type ItemHistoryKindFilter = "all" | ItemHistoryKind;

/** Type filter rows for history, with All first and then every kind in stored order. */
export const ITEM_HISTORY_KIND_FILTERS: ReadonlyArray<{
  id: ItemHistoryKindFilter;
  label: string;
}> = [
  { id: "all", label: "All" },
  ...ITEM_HISTORY_KINDS.map((kind) => ({ id: kind, label: ITEM_HISTORY_KIND_LABELS[kind] })),
];

/** Item names compare without case or extra spaces. */
export function normalizeHistoryItemName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Counts for each type filter, with the chosen item name filter applied. */
export function itemHistoryKindCounts(
  entries: readonly ItemHistoryEntry[],
  itemName = "",
): Record<ItemHistoryKindFilter, number> {
  const wanted = normalizeHistoryItemName(itemName);
  const counts: Record<ItemHistoryKindFilter, number> = {
    all: 0,
    restock: 0,
    "stock-edit": 0,
    used: 0,
    "expiry-change": 0,
    added: 0,
    deleted: 0,
  };
  for (const entry of entries) {
    if (wanted && normalizeHistoryItemName(entry.itemTitle) !== wanted) continue;
    counts.all += 1;
    counts[entry.kind] += 1;
  }
  return counts;
}

export interface ItemHistoryNameOption {
  /** Canonical item name from the newest matching row, used as the filter value. */
  name: string;
  count: number;
}

/** Every item name in history, sorted by name, with its count under the chosen type filter. */
export function itemHistoryNameOptions(
  entries: readonly ItemHistoryEntry[],
  kind: ItemHistoryKindFilter = "all",
): ItemHistoryNameOption[] {
  const byName = new Map<string, ItemHistoryNameOption>();
  for (const entry of entries) {
    const id = normalizeHistoryItemName(entry.itemTitle);
    let option = byName.get(id);
    if (!option) {
      option = { name: entry.itemTitle.trim(), count: 0 };
      byName.set(id, option);
    }
    if (kind === "all" || entry.kind === kind) option.count += 1;
  }
  return [...byName.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** Filters history rows by change type and by exact normalized item name. */
export function filterItemHistory(
  entries: readonly ItemHistoryEntry[],
  kind: ItemHistoryKindFilter = "all",
  itemName = "",
): ItemHistoryEntry[] {
  const wanted = normalizeHistoryItemName(itemName);
  return entries.filter(
    (entry) =>
      (kind === "all" || entry.kind === kind) &&
      (!wanted || normalizeHistoryItemName(entry.itemTitle) === wanted),
  );
}

const HISTORY_TITLES: Record<ItemHistoryKind, string> = ITEM_HISTORY_KIND_LABELS;

/** Plain text parts for the item history row: what changed in stock and expiry. */
export function describeItemHistoryEntry(entry: ItemHistoryEntry): ItemHistoryDescription {
  const added = quantityLabel({ quantity: entry.quantityAdded, unit: entry.unit });
  const before = quantityLabel({ quantity: entry.quantityBefore, unit: entry.unit });
  const after = quantityLabel({ quantity: entry.quantityAfter, unit: entry.unit });
  const beforeExpiry = parseIso(entry.expiryBefore);
  const afterExpiry = parseIso(entry.expiryAfter);
  let quantityChange: string;
  if (entry.kind === "restock" || entry.kind === "added") {
    quantityChange = `+${added} (${before} → ${after})`;
  } else if (entry.kind === "expiry-change") {
    quantityChange = `${before} in stock`;
  } else {
    quantityChange = `${before} → ${after}`;
  }
  const beforeExpiryText = beforeExpiry ? formatShortDate(beforeExpiry) : "none";
  const afterExpiryText = afterExpiry ? formatShortDate(afterExpiry) : "none";
  const expiryChange =
    beforeExpiryText === afterExpiryText
      ? `Expiry ${afterExpiryText}`
      : `Expiry ${beforeExpiryText} → ${afterExpiryText}`;
  return {
    title: HISTORY_TITLES[entry.kind],
    quantityChange,
    expiryChange,
  };
}
