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
import {
  PANTRY_MERGE_STOCK_MAX,
  normalizePantryMergeTitle,
  normalizePantryUnit,
  type PantryMergeFoldedHistory,
} from "./pantry-merge";
import { isItemActive } from "./stack";
import type { Category, Item, RepeatCycle } from "./types";

export const CARD_MERGE_CHANGED_ERROR =
  "Cards changed since this preview. Close and open the preview again.";

export interface CardMergeSource {
  item: Item;
  index: number;
}

export interface CardMergeRemoved {
  item: Item;
  index: number;
}

export interface CardMergeRow {
  id: string;
  title: string;
  category: Category;
  unit: string | null;
  quantity: number;
  dueAt: string | null;
  expiresAt: string | null;
  repeatCycle: RepeatCycle;
  index: number;
  kept: boolean;
}

export interface CardMergeRetargetedStep {
  before: Item;
  after: Item;
}

export interface CardMergePreviewOk {
  ok: true;
  survivorId: string;
  title: string;
  category: Category;
  unit: string | null;
  isFood: boolean;
  count: number;
  rows: CardMergeRow[];
  quantityBefore: number;
  quantityAfter: number;
  expiresBefore: string | null;
  expiresAfter: string | null;
  dueBefore: string | null;
  dueAfter: string | null;
  repeatBefore: RepeatCycle;
  repeatAfter: RepeatCycle;
  repeatsFolded: number;
  historyRowsToFold: number;
  linkedStepsToRetarget: number;
  survivorBefore: Item;
  survivorAfter: Item;
  removed: CardMergeRemoved[];
  sources: CardMergeSource[];
}

export interface CardMergePreviewError {
  ok: false;
  error: string;
}

export type CardMergePreview = CardMergePreviewOk | CardMergePreviewError;

export interface CardMergeChange {
  survivorId: string;
  survivorBefore: Item;
  survivorAfter: Item;
  removed: CardMergeRemoved[];
  historyEntryIds: string[];
  foldedHistory: PantryMergeFoldedHistory[];
  removedPurchases: RestockPurchase[];
  retargetedSteps: CardMergeRetargetedStep[];
}

export interface CardMergeData {
  items: Item[];
  itemHistory: ItemHistoryEntry[];
  restockState: RestockState;
}

export type CardMergeOutcome<T extends CardMergeData> =
  | { ok: true; data: T; change: CardMergeChange }
  | { ok: false; error: string };

export interface CardMergeDuplicateGroup {
  key: string;
  title: string;
  category: Category;
  unit: string | null;
  ids: string[];
  rows: Item[];
  mergeable: boolean;
  preview: CardMergePreviewOk | null;
  reason: string | null;
}

function roundQuantity(value: number): number {
  return Math.round(value * 100) / 100;
}

function dateTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

function earliestDate(items: readonly Item[], field: "dueAt" | "expiresAt"): string | null {
  let best: { value: string; time: number } | null = null;
  for (const item of items) {
    const value = item[field] ?? null;
    const time = dateTime(value);
    if (time === null || !value) continue;
    if (!best || time < best.time || (time === best.time && value < best.value)) {
      best = { value, time };
    }
  }
  return best?.value ?? null;
}

/** Folds duplicate cards into the first card while keeping repeat and dates. */
export function previewCardMerge(
  items: readonly Item[],
  ids: readonly string[],
  now: Date,
  itemHistory: readonly ItemHistoryEntry[] = [],
): CardMergePreview {
  const uniqueIds = [...new Set(ids)];
  if (uniqueIds.length < 2) {
    return { ok: false, error: "Pick at least two cards to merge." };
  }

  const sources: CardMergeSource[] = [];
  for (const id of uniqueIds) {
    const index = items.findIndex((item) => item.id === id);
    if (index < 0) {
      return { ok: false, error: "Some selected cards are no longer available." };
    }
    const item = items[index];
    if (!isItemActive(item, now)) {
      return { ok: false, error: "Only active cards can be merged." };
    }
    sources.push({ item, index });
  }
  sources.sort((left, right) => left.index - right.index);

  const first = sources[0].item;
  const firstTitle = normalizePantryMergeTitle(first.title);
  if (sources.some((source) => normalizePantryMergeTitle(source.item.title) !== firstTitle)) {
    return { ok: false, error: "Merge cards with the same title only." };
  }
  if (sources.some((source) => source.item.category !== first.category)) {
    return { ok: false, error: "Cards with different types cannot be merged." };
  }
  const firstUnit = normalizePantryUnit(first.unit);
  if (sources.some((source) => normalizePantryUnit(source.item.unit) !== firstUnit)) {
    return { ok: false, error: "Cards with different units cannot be merged." };
  }

  const isFood = first.category === "Food";
  const quantityBefore = roundQuantity(
    isFood
      ? sources.reduce((total, source) => total + source.item.quantity, 0)
      : first.quantity,
  );
  if (isFood && quantityBefore > PANTRY_MERGE_STOCK_MAX) {
    return { ok: false, error: `Merged stock must be ${PANTRY_MERGE_STOCK_MAX} or less.` };
  }

  const expiresAfter = earliestDate(
    sources.map((source) => source.item),
    "expiresAt",
  );
  const dueAfter = earliestDate(
    sources.map((source) => source.item),
    "dueAt",
  );
  const dueSource = sources.find((source) => source.item.dueAt === dueAfter)?.item ?? first;
  const repeating = sources.filter((source) => source.item.repeatCycle !== "none");
  const repeatSource =
    first.repeatCycle !== "none" ? first : (repeating[0]?.item ?? first);
  const survivorAfter: Item = {
    ...first,
    quantity: isFood ? quantityBefore : first.quantity,
    expiresAt: expiresAfter,
    dueAt: dueAfter,
    dueTime: dueAfter !== null ? (dueSource.dueTime ?? null) : (first.dueTime ?? null),
    repeatCycle: repeatSource.repeatCycle,
    repeatPaused: repeatSource.repeatPaused,
    repeatPausedBy: repeatSource.repeatPausedBy,
    repeatPausedUntil: repeatSource.repeatPausedUntil,
  };
  const removed = sources.slice(1);
  const removedIds = new Set(removed.map((source) => source.item.id));
  const rows: CardMergeRow[] = sources.map((source) => ({
    id: source.item.id,
    title: source.item.title,
    category: source.item.category,
    unit: source.item.unit ?? null,
    quantity: source.item.quantity,
    dueAt: source.item.dueAt ?? null,
    expiresAt: source.item.expiresAt ?? null,
    repeatCycle: source.item.repeatCycle,
    index: source.index,
    kept: source.item.id === first.id,
  }));

  return {
    ok: true,
    survivorId: first.id,
    title: first.title,
    category: first.category,
    unit: first.unit ?? null,
    isFood,
    count: sources.length,
    rows,
    quantityBefore: first.quantity,
    quantityAfter: survivorAfter.quantity,
    expiresBefore: first.expiresAt ?? null,
    expiresAfter,
    dueBefore: first.dueAt ?? null,
    dueAfter,
    repeatBefore: first.repeatCycle,
    repeatAfter: survivorAfter.repeatCycle,
    repeatsFolded: repeating.length,
    historyRowsToFold: itemHistory.filter((entry) => removedIds.has(entry.itemId)).length,
    linkedStepsToRetarget: items.filter(
      (item) => item.firstStepOf && removedIds.has(item.firstStepOf),
    ).length,
    survivorBefore: first,
    survivorAfter,
    removed: removed.map((source) => ({ item: source.item, index: source.index })),
    sources,
  };
}

/** Applies a previewed merge only when every source card still matches the preview. */
export function applyCardMerge<T extends CardMergeData>(
  data: T,
  preview: CardMergePreviewOk,
  now: Date,
  makeId: () => string,
): CardMergeOutcome<T> {
  if (!preview.ok || preview.count < 2 || preview.removed.length < 1) {
    return { ok: false, error: "Pick at least two cards to merge." };
  }
  const survivorSource = preview.sources[0];
  if (
    !survivorSource ||
    preview.count !== preview.sources.length ||
    preview.survivorId !== survivorSource.item.id ||
    preview.title !== survivorSource.item.title ||
    preview.removed.length !== preview.sources.length - 1
  ) {
    return { ok: false, error: CARD_MERGE_CHANGED_ERROR };
  }
  for (const source of preview.sources) {
    const current = data.items.find((item) => item.id === source.item.id);
    if (!current || !deepEqual(current, source.item)) {
      return { ok: false, error: CARD_MERGE_CHANGED_ERROR };
    }
  }
  if (
    preview.removed.some(
      (entry, index) => entry.item.id !== preview.sources[index + 1]?.item.id,
    )
  ) {
    return { ok: false, error: CARD_MERGE_CHANGED_ERROR };
  }

  const removedIds = new Set(preview.removed.map((entry) => entry.item.id));
  const retargetedSteps: CardMergeRetargetedStep[] = [];
  const items = data.items
    .filter((item) => !removedIds.has(item.id))
    .map((item) => {
      if (item.id === preview.survivorId) return { ...preview.survivorAfter };
      if (item.firstStepOf && removedIds.has(item.firstStepOf)) {
        const after: Item = { ...item, firstStepOf: preview.survivorId };
        retargetedSteps.push({ before: { ...item }, after });
        return after;
      }
      return item;
    });

  const foldedHistory: PantryMergeFoldedHistory[] = [];
  let itemHistory = data.itemHistory.map((entry) => {
    if (!removedIds.has(entry.itemId)) return entry;
    foldedHistory.push({ id: entry.id, itemId: entry.itemId, itemTitle: entry.itemTitle });
    return { ...entry, itemId: preview.survivorId, itemTitle: preview.title };
  });
  const newHistory =
    preview.survivorBefore.category === "Food"
      ? buildItemHistoryEntriesForEdit(
          preview.survivorBefore,
          preview.survivorAfter,
          now.toISOString(),
          makeId,
        )
      : [];
  if (newHistory.length > 0) itemHistory = recordItemHistory(itemHistory, newHistory);

  const restockState = pruneRestockState(data.restockState, items, now);
  const removedPurchases = data.restockState.purchases
    .filter((purchase) => !restockState.purchases.some((kept) => kept.id === purchase.id))
    .map((purchase) => ({ ...purchase }));

  const change: CardMergeChange = {
    survivorId: preview.survivorId,
    survivorBefore: { ...preview.survivorBefore },
    survivorAfter: { ...preview.survivorAfter },
    removed: preview.removed.map((entry) => ({ item: { ...entry.item }, index: entry.index })),
    historyEntryIds: newHistory.map((entry) => entry.id),
    foldedHistory,
    removedPurchases,
    retargetedSteps,
  };

  return {
    ok: true,
    data: { ...data, items, itemHistory, restockState },
    change,
  };
}

/** Splits a merged card back into its original cards, history, repeat, and links. */
export function undoCardMerge<T extends CardMergeData>(
  data: T,
  change: CardMergeChange,
  now: Date = new Date(),
): T {
  const survivor = data.items.find((item) => item.id === change.survivorId);
  if (!survivor) return data;
  if (change.removed.some((entry) => data.items.some((item) => item.id === entry.item.id))) {
    return data;
  }
  const retargetedById = new Map(
    change.retargetedSteps.map((entry) => [entry.after.id, entry.before]),
  );
  let items = data.items.map((item) =>
    item.id === change.survivorId
      ? { ...change.survivorBefore }
      : retargetedById.get(item.id) ?? item,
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

/** Active cards that share a title, type, and unit, with merge readiness. */
export function findCardDuplicateGroups(
  items: readonly Item[],
  now: Date,
  itemHistory: readonly ItemHistoryEntry[] = [],
): CardMergeDuplicateGroup[] {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    if (!isItemActive(item, now)) continue;
    const title = normalizePantryMergeTitle(item.title);
    if (!title) continue;
    const key = `${item.category}|${title}|${normalizePantryUnit(item.unit)}`;
    const current = groups.get(key) ?? [];
    current.push(item);
    groups.set(key, current);
  }

  const duplicateGroups: CardMergeDuplicateGroup[] = [];
  for (const [key, rows] of groups) {
    if (rows.length < 2) continue;
    const ids = rows.map((item) => item.id);
    const preview = previewCardMerge(items, ids, now, itemHistory);
    duplicateGroups.push({
      key,
      title: rows[0].title,
      category: rows[0].category,
      unit: rows[0].unit ?? null,
      ids,
      rows,
      mergeable: preview.ok,
      preview: preview.ok ? preview : null,
      reason: preview.ok ? null : preview.error,
    });
  }
  return duplicateGroups.sort((left, right) => {
    const title = left.title.localeCompare(right.title);
    if (title !== 0) return title;
    const category = left.category.localeCompare(right.category);
    return category !== 0 ? category : (left.unit ?? "").localeCompare(right.unit ?? "");
  });
}
