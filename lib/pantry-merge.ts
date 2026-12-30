import { deepEqual } from "./deep-equal";
import {
  buildItemHistoryEntriesForEdit,
  recordItemHistory,
  removeItemHistoryEntry,
  type ItemHistoryEntry,
} from "./item-history";
import {
  addRestockPurchase,
  pruneRestockState,
  type RestockPurchase,
  type RestockState,
} from "./pantry";
import { isItemActive } from "./stack";
import type { Item } from "./types";

export const PANTRY_MERGE_STOCK_MAX = 999;
export const PANTRY_MERGE_CHANGED_ERROR =
  "Pantry changed since this preview. Close and open the preview again.";

export interface PantryMergeRow {
  id: string;
  title: string;
  quantity: number;
  unit: string | null;
  expiresAt: string | null;
  index: number;
  kept: boolean;
}

export interface PantryMergeRemoved {
  item: Item;
  index: number;
}

export interface PantryMergeSource {
  item: Item;
  index: number;
}

export interface PantryMergePreviewOk {
  ok: true;
  survivorId: string;
  title: string;
  unit: string | null;
  count: number;
  rows: PantryMergeRow[];
  quantityBefore: number;
  quantityAfter: number;
  expiresBefore: string | null;
  expiresAfter: string | null;
  historyRowsToFold: number;
  survivorBefore: Item;
  survivorAfter: Item;
  removed: PantryMergeRemoved[];
  sources: PantryMergeSource[];
}

export interface PantryMergePreviewError {
  ok: false;
  error: string;
}

export type PantryMergePreview = PantryMergePreviewOk | PantryMergePreviewError;

export interface PantryMergeFoldedHistory {
  id: string;
  itemId: string;
  itemTitle: string;
}

/** Everything one merge needs to undo it as one counted copy. */
export interface PantryMergeChange {
  survivorId: string;
  survivorBefore: Item;
  survivorAfter: Item;
  removed: PantryMergeRemoved[];
  historyEntryIds: string[];
  foldedHistory: PantryMergeFoldedHistory[];
  removedPurchases: RestockPurchase[];
}

export interface PantryMergeData {
  items: Item[];
  itemHistory: ItemHistoryEntry[];
  restockState: RestockState;
}

export type PantryMergeOutcome<T extends PantryMergeData> =
  | { ok: true; data: T; change: PantryMergeChange }
  | { ok: false; error: string };

export interface PantryMergeDuplicateGroup {
  key: string;
  title: string;
  ids: string[];
  rows: Item[];
  units: string[];
  mergeable: boolean;
  preview: PantryMergePreviewOk | null;
  reason: string | null;
}

/** Folds case and extra spaces so " Milk " and "milk" count as the same name. */
export function normalizePantryMergeTitle(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Units compare without case or outer spaces; empty and missing units match. */
export function normalizePantryUnit(unit: string | null | undefined): string {
  return (unit ?? "").trim().toLowerCase();
}

function roundQuantity(value: number): number {
  return Math.round(value * 100) / 100;
}

function expiryTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function earliestExpiry(items: readonly Item[]): string | null {
  let best: { value: string; time: number } | null = null;
  for (const item of items) {
    const time = expiryTime(item.expiresAt);
    if (time === null || !item.expiresAt) continue;
    if (!best || time < best.time || (time === best.time && item.expiresAt < best.value)) {
      best = { value: item.expiresAt, time };
    }
  }
  return best?.value ?? null;
}

/**
 * Checks two or more Food rows before a merge and describes the exact result.
 * Different names, different units, inactive rows, and stock over 999 refuse.
 */
export function previewPantryMerge(
  items: readonly Item[],
  ids: readonly string[],
  now: Date,
  itemHistory: readonly ItemHistoryEntry[] = [],
): PantryMergePreview {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length < 2) {
    return { ok: false, error: "Pick at least two Pantry items to merge." };
  }

  const sources: PantryMergeSource[] = [];
  for (const id of uniqueIds) {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) {
      return { ok: false, error: "Some selected items are no longer in Pantry." };
    }
    const item = items[index];
    if (item.category !== "Food" || !isItemActive(item, now)) {
      return { ok: false, error: "Only active Food items can be merged." };
    }
    sources.push({ item, index });
  }
  sources.sort((left, right) => left.index - right.index);

  const firstTitle = normalizePantryMergeTitle(sources[0].item.title);
  if (sources.some((source) => normalizePantryMergeTitle(source.item.title) !== firstTitle)) {
    return { ok: false, error: "Merge items with the same name only." };
  }

  const firstUnit = normalizePantryUnit(sources[0].item.unit);
  if (sources.some((source) => normalizePantryUnit(source.item.unit) !== firstUnit)) {
    return { ok: false, error: "Items with different units cannot be merged." };
  }

  const quantityBefore = roundQuantity(
    sources.reduce((total, source) => total + source.item.quantity, 0),
  );
  if (quantityBefore > PANTRY_MERGE_STOCK_MAX) {
    return { ok: false, error: `Merged stock must be ${PANTRY_MERGE_STOCK_MAX} or less.` };
  }

  const survivorSource = sources[0];
  const survivorBefore = survivorSource.item;
  const expiresAfter = earliestExpiry(sources.map((source) => source.item));
  const survivorAfter: Item = {
    ...survivorBefore,
    quantity: quantityBefore,
    expiresAt: expiresAfter,
  };
  const removedIds = new Set(sources.slice(1).map((source) => source.item.id));
  const rows: PantryMergeRow[] = sources.map((source) => ({
    id: source.item.id,
    title: source.item.title,
    quantity: source.item.quantity,
    unit: source.item.unit ?? null,
    expiresAt: source.item.expiresAt ?? null,
    index: source.index,
    kept: source.item.id === survivorBefore.id,
  }));

  return {
    ok: true,
    survivorId: survivorBefore.id,
    title: survivorBefore.title,
    unit: survivorBefore.unit ?? null,
    count: sources.length,
    rows,
    quantityBefore,
    quantityAfter: quantityBefore,
    expiresBefore: survivorBefore.expiresAt ?? null,
    expiresAfter,
    historyRowsToFold: itemHistory.filter((entry) => removedIds.has(entry.itemId)).length,
    survivorBefore,
    survivorAfter,
    removed: sources.slice(1).map((source) => ({ item: source.item, index: source.index })),
    sources,
  };
}

/**
 * Applies a previewed merge only when every source row still matches the
 * preview. Folded duplicate history moves to the kept row, new stock and
 * expiry rows are logged, and stale restock purchases are saved for Undo.
 */
export function applyPantryMerge<T extends PantryMergeData>(
  data: T,
  preview: PantryMergePreviewOk,
  now: Date,
  makeId: () => string,
): PantryMergeOutcome<T> {
  if (!preview.ok || preview.count < 2 || preview.removed.length < 1) {
    return { ok: false, error: "Pick at least two Pantry items to merge." };
  }
  const survivorSource = preview.sources[0];
  if (
    !survivorSource ||
    preview.count !== preview.sources.length ||
    preview.survivorId !== survivorSource.item.id ||
    preview.title !== survivorSource.item.title ||
    preview.removed.length !== preview.sources.length - 1 ||
    preview.sources.some(
      (source, index) => index > 0 && preview.sources[index - 1].index >= source.index,
    )
  ) {
    return { ok: false, error: PANTRY_MERGE_CHANGED_ERROR };
  }
  const titleKey = normalizePantryMergeTitle(survivorSource.item.title);
  const unitKey = normalizePantryUnit(survivorSource.item.unit);
  let expectedQuantity = 0;
  for (const source of preview.sources) {
    const currentIndex = data.items.findIndex((item) => item.id === source.item.id);
    const current = currentIndex >= 0 ? data.items[currentIndex] : null;
    if (
      !current ||
      currentIndex !== source.index ||
      !deepEqual(current, source.item)
    ) {
      return { ok: false, error: PANTRY_MERGE_CHANGED_ERROR };
    }
    if (source.item.category !== "Food" || !isItemActive(source.item, now)) {
      return { ok: false, error: "Only active Food items can be merged." };
    }
    if (normalizePantryMergeTitle(source.item.title) !== titleKey) {
      return { ok: false, error: "Merge items with the same name only." };
    }
    if (normalizePantryUnit(source.item.unit) !== unitKey) {
      return { ok: false, error: "Items with different units cannot be merged." };
    }
    expectedQuantity = roundQuantity(expectedQuantity + source.item.quantity);
  }
  if (expectedQuantity > PANTRY_MERGE_STOCK_MAX) {
    return { ok: false, error: `Merged stock must be ${PANTRY_MERGE_STOCK_MAX} or less.` };
  }
  const expectedAfter: Item = {
    ...survivorSource.item,
    quantity: expectedQuantity,
    expiresAt: earliestExpiry(preview.sources.map((source) => source.item)),
  };
  if (
    !deepEqual(preview.survivorBefore, survivorSource.item) ||
    preview.survivorAfter.id !== survivorSource.item.id ||
    !deepEqual(preview.survivorAfter, expectedAfter) ||
    preview.quantityAfter !== expectedQuantity ||
    preview.removed.some((entry, index) => {
      const source = preview.sources[index + 1];
      return !source || entry.index !== source.index || !deepEqual(entry.item, source.item);
    })
  ) {
    return { ok: false, error: PANTRY_MERGE_CHANGED_ERROR };
  }

  const removedIds = new Set(preview.removed.map((entry) => entry.item.id));
  const items = data.items
    .filter((item) => !removedIds.has(item.id))
    .map((item) => (item.id === preview.survivorId ? { ...preview.survivorAfter } : item));

  let itemHistory = data.itemHistory;
  const foldedHistory: PantryMergeFoldedHistory[] = [];
  itemHistory = itemHistory.map((entry) => {
    if (!removedIds.has(entry.itemId)) return entry;
    foldedHistory.push({
      id: entry.id,
      itemId: entry.itemId,
      itemTitle: entry.itemTitle,
    });
    return {
      ...entry,
      itemId: preview.survivorId,
      itemTitle: preview.title,
    };
  });
  const newHistory = buildItemHistoryEntriesForEdit(
    preview.survivorBefore,
    preview.survivorAfter,
    now.toISOString(),
    makeId,
  );
  if (newHistory.length > 0) itemHistory = recordItemHistory(itemHistory, newHistory);

  const restockState = pruneRestockState(data.restockState, items, now);
  const removedPurchases = data.restockState.purchases
    .filter((purchase) => !restockState.purchases.some((kept) => kept.id === purchase.id))
    .map((purchase) => ({ ...purchase }));

  const change: PantryMergeChange = {
    survivorId: preview.survivorId,
    survivorBefore: { ...preview.survivorBefore },
    survivorAfter: { ...preview.survivorAfter },
    removed: preview.removed.map((entry) => ({ item: { ...entry.item }, index: entry.index })),
    historyEntryIds: newHistory.map((entry) => entry.id),
    foldedHistory,
    removedPurchases,
  };

  return {
    ok: true,
    data: { ...data, items, itemHistory, restockState },
    change,
  };
}

/**
 * Splits a merged row back into its original rows and places them at their old
 * positions. Removes new history rows, points folded history back to the
 * removed rows, and brings back any restock purchases the merge pruned.
 */
export function undoPantryMerge<T extends PantryMergeData>(
  data: T,
  change: PantryMergeChange,
  now: Date = new Date(),
): T {
  const survivor = data.items.find((item) => item.id === change.survivorId);
  if (!survivor) return data;
  if (change.removed.some((entry) => data.items.some((item) => item.id === entry.item.id))) {
    return data;
  }

  let items = data.items.map((item) =>
    item.id === change.survivorId ? { ...change.survivorBefore } : item,
  );
  for (const removed of [...change.removed].sort((left, right) => left.index - right.index)) {
    const at = Math.max(0, Math.min(removed.index, items.length));
    items = [...items.slice(0, at), { ...removed.item }, ...items.slice(at)];
  }

  let itemHistory = data.itemHistory;
  for (const entryId of change.historyEntryIds) {
    itemHistory = removeItemHistoryEntry(itemHistory, entryId);
  }
  const foldedById = new Map(change.foldedHistory.map((entry) => [entry.id, entry]));
  itemHistory = itemHistory.map((entry) => {
    const folded = foldedById.get(entry.id);
    if (!folded) return entry;
    return { ...entry, itemId: folded.itemId, itemTitle: folded.itemTitle };
  });

  let restockState = data.restockState;
  for (const purchase of change.removedPurchases ?? []) {
    if (restockState.purchases.some((entry) => entry.id === purchase.id)) continue;
    restockState = addRestockPurchase(restockState, purchase);
  }
  restockState = pruneRestockState(restockState, items, now);

  return { ...data, items, itemHistory, restockState };
}

/** Active Food groups that share a folded name, with merge readiness. */
export function findPantryDuplicateGroups(
  items: readonly Item[],
  now: Date,
  itemHistory: readonly ItemHistoryEntry[] = [],
): PantryMergeDuplicateGroup[] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    if (item.category !== "Food" || !isItemActive(item, now)) continue;
    const key = normalizePantryMergeTitle(item.title);
    if (!key) continue;
    const current = groups.get(key) ?? [];
    current.push(item);
    groups.set(key, current);
  }

  const duplicateGroups: PantryMergeDuplicateGroup[] = [];
  for (const [key, rows] of groups) {
    if (rows.length < 2) continue;
    const ids = rows.map((item) => item.id);
    const preview = previewPantryMerge(items, ids, now, itemHistory);
    const units = [
      ...new Set(
        rows.map((item) => {
          const unit = item.unit?.trim();
          return unit ? unit : "no unit";
        }),
      ),
    ];
    duplicateGroups.push({
      key,
      title: rows[0].title,
      ids,
      rows,
      units,
      mergeable: preview.ok,
      preview: preview.ok ? preview : null,
      reason: preview.ok ? null : preview.error,
    });
  }
  return duplicateGroups.sort((left, right) => left.title.localeCompare(right.title));
}
