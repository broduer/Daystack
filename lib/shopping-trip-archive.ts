import { z } from "zod";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import { createKeptClearUndoHelper, type KeptClearUndoRecord } from "./kept-clear-undo";
import type { ShoppingTripCompleted } from "./pantry-actions";
import { quantityLabel } from "./pantry";

export const SHOPPING_TRIP_ARCHIVE_STORAGE_KEY = "daystack:shopping-trip-archive:v1";
export const SHOPPING_TRIP_ARCHIVE_LIMIT = 5;
export const SHOPPING_TRIP_ARCHIVE_CLEAR_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.shoppingTripArchive;

export interface ShoppingTripArchiveAddedRow {
  itemId: string;
  title: string;
  unit: string | null;
  quantityAdded: number;
}

export interface ShoppingTripArchiveEntry {
  id: string;
  /** ISO time when the trip was completed. */
  completedAt: string;
  /** Rows added to Pantry plus manual extras cleared by the trip. */
  count: number;
  /** Sum of the edited bought amounts across added rows and cleared extras. */
  totalQuantity: number;
  added: ShoppingTripArchiveAddedRow[];
  /** Titles of manual extras cleared by the trip. */
  clearedExtras: string[];
}

export interface ShoppingTripArchive {
  version: 1;
  /** Completed trips, newest first, at most five. */
  entries: ShoppingTripArchiveEntry[];
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const addedRowSchema = z.object({
  itemId: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  unit: z.string().max(24).nullable(),
  quantityAdded: z.number().finite().positive().max(999),
});

const archiveEntrySchema = z
  .object({
    id: z.string().min(1).max(160),
    completedAt: isoString,
    count: z.number().int().min(1).max(500),
    totalQuantity: z.number().finite().positive().max(500 * 999),
    added: z.array(addedRowSchema).max(500),
    clearedExtras: z.array(z.string().min(1).max(200)).max(500),
  })
  .refine((entry) => entry.count === entry.added.length + entry.clearedExtras.length, {
    message: "Count must match added rows and cleared extras",
    path: ["count"],
  });

const archiveFileSchema = z.object({
  version: z.literal(1),
  entries: z.array(z.unknown()).max(20),
});

export function emptyShoppingTripArchive(): ShoppingTripArchive {
  return { version: 1, entries: [] };
}

/** Keeps only valid completed trips, newest first, one per id, and caps the archive at five. */
export function normalizeShoppingTripArchive(value: unknown): ShoppingTripArchive {
  const parsed = archiveFileSchema.safeParse(value);
  if (!parsed.success) return emptyShoppingTripArchive();
  const rows: ShoppingTripArchiveEntry[] = [];
  for (const raw of parsed.data.entries) {
    const entry = archiveEntrySchema.safeParse(raw);
    if (entry.success) rows.push(entry.data as ShoppingTripArchiveEntry);
  }
  rows.sort((left, right) => new Date(right.completedAt).getTime() - new Date(left.completedAt).getTime());
  const seen = new Set<string>();
  const entries: ShoppingTripArchiveEntry[] = [];
  for (const entry of rows) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    entries.push(entry);
    if (entries.length >= SHOPPING_TRIP_ARCHIVE_LIMIT) break;
  }
  return { version: 1, entries };
}

export function parseShoppingTripArchive(raw: string | null): ShoppingTripArchive {
  if (!raw) return emptyShoppingTripArchive();
  try {
    return normalizeShoppingTripArchive(JSON.parse(raw));
  } catch {
    return emptyShoppingTripArchive();
  }
}

export function serializeShoppingTripArchive(archive: ShoppingTripArchive): string {
  const entries = normalizeShoppingTripArchive(archive).entries;
  return JSON.stringify({ version: 1, entries });
}

/** Builds a compact archive row from a completed trip. Undo tokens are not kept. */
export function createShoppingTripArchiveEntry(
  completed: Pick<ShoppingTripCompleted, "count" | "totalQuantity" | "added" | "extrasRemoved">,
  completedAt: string,
  id: string = completedAt,
): ShoppingTripArchiveEntry {
  return {
    id,
    completedAt: new Date(completedAt).toISOString(),
    count: completed.count,
    totalQuantity: completed.totalQuantity,
    added: completed.added.map((row) => ({
      itemId: row.itemId,
      title: row.title,
      unit: row.unit,
      quantityAdded: row.quantityAdded,
    })),
    clearedExtras: completed.extrasRemoved.map((extra) => extra.title),
  };
}

/** Adds one completed trip at the top and keeps the five newest trips. */
export function addShoppingTripToArchive(
  archive: ShoppingTripArchive,
  entry: ShoppingTripArchiveEntry,
): ShoppingTripArchive {
  const current = normalizeShoppingTripArchive(archive);
  const rest = current.entries.filter((item) => item.id !== entry.id);
  return normalizeShoppingTripArchive({ version: 1, entries: [entry, ...rest] });
}

/** Removes the archived trip that matches a completed trip's time. */
export function removeShoppingTripFromArchive(
  archive: ShoppingTripArchive,
  completedAt: string,
): ShoppingTripArchive {
  const current = normalizeShoppingTripArchive(archive);
  return {
    version: 1,
    entries: current.entries.filter((entry) => entry.completedAt !== completedAt),
  };
}

/** Merges cleared trips back under newer live trips, keeping the five newest. */
export function restoreShoppingTripArchive(
  live: readonly ShoppingTripArchiveEntry[],
  cleared: readonly ShoppingTripArchiveEntry[],
): ShoppingTripArchive {
  return normalizeShoppingTripArchive({ version: 1, entries: [...live, ...cleared] });
}

export interface ShoppingTripMergeRow {
  entry: ShoppingTripArchiveEntry;
  source: "device" | "backup" | "both";
}

export interface ShoppingTripArchiveMerge {
  archive: ShoppingTripArchive;
  /** Trips kept after the merge, newest first. */
  kept: ShoppingTripMergeRow[];
  /** Older trips that do not fit in the five places. */
  dropped: ShoppingTripMergeRow[];
}

/**
 * Combines device and backup trips, newest first. A trip with the same id in
 * both places is one trip, and the device copy wins.
 */
export function mergeShoppingTripArchives(
  device: ShoppingTripArchive,
  backup: ShoppingTripArchive,
): ShoppingTripArchiveMerge {
  const rows = new Map<string, ShoppingTripMergeRow>();
  for (const entry of normalizeShoppingTripArchive(device).entries) rows.set(entry.id, { entry, source: "device" });
  for (const entry of normalizeShoppingTripArchive(backup).entries) {
    const existing = rows.get(entry.id);
    rows.set(entry.id, existing ? { entry: existing.entry, source: "both" } : { entry, source: "backup" });
  }
  const sorted = [...rows.values()].sort(
    (left, right) => new Date(right.entry.completedAt).getTime() - new Date(left.entry.completedAt).getTime(),
  );
  const kept = sorted.slice(0, SHOPPING_TRIP_ARCHIVE_LIMIT);
  return {
    archive: { version: 1, entries: kept.map((row) => row.entry) },
    kept,
    dropped: sorted.slice(SHOPPING_TRIP_ARCHIVE_LIMIT),
  };
}

/** Added row wording such as “+2 cartons”. */
export function shoppingTripArchiveRowAmount(row: ShoppingTripArchiveAddedRow): string {
  return `+${quantityLabel({ quantity: row.quantityAdded, unit: row.unit })}`;
}

/** Short archive entry heading such as “1 row added · 1 extra cleared”. */
export function shoppingTripArchiveEntryLine(entry: ShoppingTripArchiveEntry): string {
  const parts: string[] = [];
  if (entry.added.length > 0) {
    parts.push(`${entry.added.length} ${entry.added.length === 1 ? "row" : "rows"} added`);
  }
  if (entry.clearedExtras.length > 0) {
    const extras = entry.clearedExtras.length;
    parts.push(`${extras} ${extras === 1 ? "extra" : "extras"} cleared`);
  }
  return parts.join(" · ");
}

/** Clear Undo copies for the shopping trip archive. */

export type ShoppingTripArchiveClearUndoRecord = KeptClearUndoRecord<ShoppingTripArchiveEntry>;

const archiveClearUndo = createKeptClearUndoHelper<ShoppingTripArchiveEntry>({
  key: SHOPPING_TRIP_ARCHIVE_CLEAR_UNDO_STORAGE_KEY,
  parseEntries(value) {
    const parsed = z.array(archiveEntrySchema).max(20).safeParse(value);
    return parsed.success ? (parsed.data as ShoppingTripArchiveEntry[]) : null;
  },
  normalizeEntries: (entries) => normalizeShoppingTripArchive({ version: 1, entries }).entries,
});

export const shoppingTripArchiveClearUndoStore = archiveClearUndo.store;

export function createShoppingTripArchiveClearUndoRecord(
  entries: ShoppingTripArchiveEntry[],
  now: Date = new Date(),
): ShoppingTripArchiveClearUndoRecord {
  return archiveClearUndo.create(entries, now);
}

export function parseShoppingTripArchiveClearUndo(
  raw: string | null,
  now: Date = new Date(),
): ShoppingTripArchiveClearUndoRecord | null {
  return archiveClearUndo.parse(raw, now);
}

export function serializeShoppingTripArchiveClearUndo(record: ShoppingTripArchiveClearUndoRecord): string {
  return archiveClearUndo.serialize(record);
}

export function isShoppingTripArchiveClearUndoActive(
  record: ShoppingTripArchiveClearUndoRecord,
  now: Date,
): boolean {
  return archiveClearUndo.isActive(record, now);
}
