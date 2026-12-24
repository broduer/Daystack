import { z } from "zod";
import { formatShortDate, parseIso } from "./dates";
import { quantityLabel, type RestockPurchase } from "./pantry";
import type { Item } from "./types";

export const ITEM_HISTORY_STORAGE_KEY = "daystack:item-history:v1";
export const ITEM_HISTORY_LIMIT = 100;

export type ItemHistoryKind = "restock";

export interface ItemHistoryEntry {
  id: string;
  itemId: string;
  itemTitle: string;
  /** ISO timestamp when the change happened. */
  changedAt: string;
  kind: ItemHistoryKind;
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

const itemHistoryEntrySchema = z.object({
  id: z.string().min(1).max(120),
  itemId: z.string().min(1),
  itemTitle: z.string().min(1).max(200),
  changedAt: isoString,
  kind: z.literal("restock"),
  quantityAdded: z.number().finite().positive().max(999),
  quantityBefore: z.number().finite().min(0).max(999),
  quantityAfter: z.number().finite().min(0).max(999),
  unit: z.string().max(24).nullable(),
  expiryBefore: isoString.nullable(),
  expiryAfter: isoString.nullable(),
});

const itemHistoryFileSchema = z.object({
  version: z.literal(1),
  entries: z.array(itemHistoryEntrySchema).max(500),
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

/** Plain text parts for the item history row: what changed in stock and expiry. */
export function describeItemHistoryEntry(entry: ItemHistoryEntry): ItemHistoryDescription {
  const added = quantityLabel({ quantity: entry.quantityAdded, unit: entry.unit });
  const before = quantityLabel({ quantity: entry.quantityBefore, unit: entry.unit });
  const after = quantityLabel({ quantity: entry.quantityAfter, unit: entry.unit });
  const beforeExpiry = parseIso(entry.expiryBefore);
  const afterExpiry = parseIso(entry.expiryAfter);
  return {
    title: "Restocked",
    quantityChange: `+${added} (${before} → ${after})`,
    expiryChange: `Expiry ${beforeExpiry ? formatShortDate(beforeExpiry) : "none"} → ${
      afterExpiry ? formatShortDate(afterExpiry) : "none"
    }`,
  };
}
