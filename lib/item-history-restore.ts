import { deepEqual } from "./deep-equal";
import {
  buildPantryHistoryEntry,
  recordItemHistory,
  removeItemHistoryEntry,
  type ItemHistoryEntry,
} from "./item-history";
import { pruneRestockState } from "./pantry";
import type { PantryDataState } from "./pantry-actions";
import type { Item } from "./types";

export interface ItemHistoryRestoreChange {
  entryId: string;
  entry: ItemHistoryEntry;
  /** The done item that was reopened, or null when a deleted item was recreated. */
  before: Item | null;
  after: Item;
  historyEntryId: string;
}

export type ItemHistoryRestoreOutcome =
  | { ok: true; data: PantryDataState; change: ItemHistoryRestoreChange; item: Item }
  | { ok: false; error: string };

function oldStock(entry: ItemHistoryEntry): number {
  if (!Number.isFinite(entry.quantityBefore)) return 0;
  return Math.min(999, Math.max(0, Math.round(entry.quantityBefore * 100) / 100));
}

function oldExpiry(entry: ItemHistoryEntry): string | null {
  if (entry.kind === "used") return entry.expiryBefore ?? entry.expiryAfter ?? null;
  return entry.expiryBefore ?? null;
}

function isDeliveredDoneRow(item: Item, entry: ItemHistoryEntry): boolean {
  return (
    item.category === "Food" &&
    item.status === "done" &&
    item.completedAt === entry.changedAt
  );
}

/** True when this Used or Deleted row can restore without replacing a row that came back. */
export function canRestoreItemHistoryEntry(
  entry: ItemHistoryEntry,
  items: readonly Item[],
): boolean {
  if (entry.kind !== "used" && entry.kind !== "deleted") return false;
  const existing = items.find((item) => item.id === entry.itemId);
  if (entry.kind === "deleted") return existing === undefined;
  if (!existing) return true;
  return isDeliveredDoneRow(existing, entry);
}

/**
 * Restores a Used or Deleted history row with its old stock and expiry.
 * It refuses when a row with the same id is active or came back since, so an
 * existing row is never overwritten. Deleted rows are recreated at the top;
 * Used rows reopen in their old place.
 */
export function restorePantryItemFromHistory(
  data: PantryDataState,
  entryId: string,
  now: Date,
  makeId: () => string,
): ItemHistoryRestoreOutcome {
  const entry = data.itemHistory.find((item) => item.id === entryId);
  if (!entry) {
    return { ok: false, error: "That item history row is no longer available." };
  }
  if (entry.kind !== "used" && entry.kind !== "deleted") {
    return { ok: false, error: "Only Used or Deleted rows can be restored." };
  }
  const existing = data.items.find((item) => item.id === entry.itemId) ?? null;
  if (entry.kind === "deleted" && existing) {
    return {
      ok: false,
      error: "That item is already back in Pantry. The current row was not changed.",
    };
  }
  if (entry.kind === "used" && existing && !isDeliveredDoneRow(existing, entry)) {
    return {
      ok: false,
      error: "That Pantry item is already back or changed since this history row. The current row was not changed.",
    };
  }

  const quantity = oldStock(entry);
  const expiresAt = oldExpiry(entry);
  let restored: Item;
  let items: Item[];
  let before: Item | null = null;

  if (existing && entry.kind === "used") {
    before = existing;
    restored = {
      ...existing,
      status: "open",
      completedAt: null,
      snoozedUntil: null,
      quantity,
      expiresAt,
      unit: entry.unit ?? existing.unit ?? null,
    };
    items = data.items.map((item) => (item.id === restored.id ? restored : item));
  } else {
    restored = {
      id: entry.itemId,
      title: entry.itemTitle,
      category: "Food",
      nextAction: "Use it before it expires.",
      dueAt: null,
      dueTime: null,
      expiresAt,
      amount: null,
      effortMins: 5,
      locationHint: "Pantry",
      repeatCycle: "none",
      repeatPaused: false,
      repeatPausedBy: null,
      repeatPausedUntil: null,
      quantity,
      status: "open",
      source: "manual",
      confidence: 1,
      createdAt: now.toISOString(),
      completedAt: null,
      snoozedUntil: null,
      unit: entry.unit,
      lowStockThreshold: 1,
      estimatedValue: null,
      firstStepOf: null,
    };
    items = [restored, ...data.items];
  }

  const historyEntryId = makeId();
  const historyEntry = buildPantryHistoryEntry(
    "added",
    null,
    restored,
    now.toISOString(),
    historyEntryId,
  );
  return {
    ok: true,
    item: restored,
    change: {
      entryId: entry.id,
      entry,
      before,
      after: restored,
      historyEntryId,
    },
    data: {
      ...data,
      items,
      restockState: pruneRestockState(data.restockState, items, now),
      itemHistory: recordItemHistory(data.itemHistory, historyEntry),
    },
  };
}

/** True while the restored row and its Added history row still match. */
export function isItemHistoryRestoreChangeUsable(
  data: PantryDataState,
  change: ItemHistoryRestoreChange,
): boolean {
  const current = data.items.find((item) => item.id === change.after.id);
  if (!current || !deepEqual(current, change.after)) return false;
  if (change.before && change.before.id !== change.after.id) return false;
  return data.itemHistory.some((entry) => entry.id === change.historyEntryId);
}

/**
 * Undoes one restore. A reopened Used item goes back to its done snapshot;
 * a recreated Deleted item is removed. The Added history row is removed too.
 */
export function undoItemHistoryRestoreChange(
  data: PantryDataState,
  change: ItemHistoryRestoreChange,
  now: Date = new Date(),
): PantryDataState | null {
  if (!isItemHistoryRestoreChangeUsable(data, change)) return null;
  const items = change.before
    ? data.items.map((item) => (item.id === change.after.id ? change.before! : item))
    : data.items.filter((item) => item.id !== change.after.id);
  const itemHistory = removeItemHistoryEntry(data.itemHistory, change.historyEntryId);
  if (itemHistory === data.itemHistory) return null;
  return {
    ...data,
    items,
    restockState: pruneRestockState(data.restockState, items, now),
    itemHistory,
  };
}
