import { endOfDay, startOfDay, fromDateInputValue } from "./dates";
import { finishDueReminderItem } from "./due-reminders";
import { applyCardEdit, undoCardEdit, type CardEditInput, type CardEditOutcome } from "./card-edit";
import {
  buildItemHistoryEntriesForEdit,
  buildPantryHistoryEntry,
  buildRestockHistoryEntry,
  recordItemHistory,
  removeItemHistoryEntry,
  type ItemHistoryEntry,
} from "./item-history";
import {
  addRestockPurchase,
  buildRestockPurchase,
  completeRestockPurchase as applyRestockCompletion,
  hideRestockCard,
  normalizeRestockState,
  pruneRestockState,
  removeRestockPurchase,
  updateRestockPurchase,
  type RestockPurchase,
  type RestockPurchaseEdit,
  type RestockState,
  type ShoppingItem,
} from "./pantry";
import {
  addShoppingQuantityToItem,
  buildPantryOffer,
  clearShoppingNotFound,
  dismissShoppingOffer,
  keepShoppingGotAfterPantryAdd,
  markShoppingGot,
  markShoppingGotAsPantryAdd,
  markShoppingNotFound,
  moveShoppingToNextWeek,
  normalizeShoppingState,
  shoppingRowsEqual,
  undoShoppingChange,
  type ShoppingRowMemory,
  type ShoppingState,
  type ShoppingUndoToken,
} from "./shopping";
import {
  applyPauseRepeatUntil,
  applyQuickRepeatAction,
  applyQuickRepeatCycle,
  type QuickRepeatAction,
  type QuickRepeatCycleResult,
  type QuickRepeatPauseResult,
  type QuickRepeatResult,
} from "./repeat-actions";
import {
  addShoppingExtra,
  normalizeShoppingExtras,
  removeShoppingExtra,
  restoreShoppingExtra,
  type ManualShoppingExtra,
  type ShoppingExtraInput,
  type ShoppingExtrasState,
} from "./shopping-extras";
import {
  applyBulkPantryChanges,
  validateBulkPantryEdit,
  type BulkPantryChange,
  type BulkPantryEditInput,
} from "./pantry-bulk";
import {
  applyPantryMerge,
  undoPantryMerge,
  type PantryMergeChange,
  type PantryMergePreviewOk,
} from "./pantry-merge";
import type { PantryWeekPlan } from "./pantry-week-plan";
import type { ShoppingOrderState } from "./shopping-order";
import { isItemActive } from "./stack";
import type { Item, RepeatCycle } from "./types";
import { uid } from "./utils";

/** The five Pantry-related slices that actions read and return. */
export interface PantryDataState {
  items: Item[];
  restockState: RestockState;
  itemHistory: ItemHistoryEntry[];
  shoppingState: ShoppingState;
  shoppingExtras: ShoppingExtrasState;
  /** Offline use-it-up week plan; optional for older callers and fixtures. */
  weekPlan?: PantryWeekPlan;
  /** Local shopping list shop order and sections; optional for older callers. */
  shoppingOrder?: ShoppingOrderState;
}

export interface CompleteResult {
  title: string;
  spawnedId: string | null;
  nextDate: string | null;
  /** The item history row added when a Food item was marked Used. */
  historyEntryId: string | null;
  /** The Added row for a spawned repeating Food item. */
  spawnedHistoryEntryId: string | null;
}

export interface CompleteActionResult extends CompleteResult {
  completedItem: Item;
  spawnedItem: Item | null;
}

export interface SplitResult {
  firstStepId: string;
  previousEffort: number;
  /** The Added row when a Food split creates a new first-step card. */
  historyEntryId: string | null;
}

export interface RestockCompleted {
  purchase: RestockPurchase;
  title: string;
  unit: string | null;
  quantityAdded: number;
  quantityBefore: number;
  quantityAfter: number;
  expiresAt: string | null;
  previousExpiresAt: string | null;
  historyEntryId: string;
}

export interface PantryAddResult {
  itemId: string;
  title: string;
  unit: string | null;
  quantityAdded: number;
  quantityBefore: number;
  quantityAfter: number;
  historyEntryId: string;
}

/** Everything needed to undo one Add to Pantry while the item and row still match. */
export interface PantryAddUndoToken {
  itemId: string;
  rowBefore: ShoppingRowMemory | null;
  rowAfter: ShoppingRowMemory | null;
  quantityBefore: number;
  quantityAfter: number;
  expiresAtAfter: string | null;
  historyEntryId: string;
  /** Restock purchases dropped by the add, put back when stock returns. */
  removedPurchases: RestockPurchase[];
}

export type PantryCardEditOutcome = CardEditOutcome & { historyEntryIds?: string[] };

export interface ShoppingTripEntryInput {
  entry: ShoppingItem;
  /** Local yyyy-mm-dd date for the new stock's expiry. */
  newExpiry: string;
  /** Bought amount to add to stock; defaults to the shopping row amount. */
  quantity?: number;
}

export interface ShoppingTripAddedRow {
  itemId: string;
  title: string;
  unit: string | null;
  quantityAdded: number;
  quantityBefore: number;
  quantityAfter: number;
  expiryBefore: string | null;
  expiresAt: string | null;
  historyEntryIds: string[];
}

interface TripItemSnapshot {
  itemId: string;
  quantity: number;
  expiresAt: string | null;
}

export interface ShoppingTripUndoToken {
  before: TripItemSnapshot[];
  after: TripItemSnapshot[];
  /** Only the trip rows' marks, so newer marks on other rows survive Undo. */
  shoppingBefore: Record<string, ShoppingRowMemory | null>;
  /** Only the trip items' hidden-until values, so newer restock actions survive Undo. */
  hiddenUntilBefore: Record<string, string | null>;
  /** Restock purchases removed by the trip, restored on Undo. */
  removedPurchases: RestockPurchase[];
  historyEntryIds: string[];
  /** Manual extras before and after the trip, when the trip ticked any. */
  extrasBefore?: ManualShoppingExtra[];
  extrasAfter?: ManualShoppingExtra[];
}

export interface ShoppingTripCompleted {
  count: number;
  /** Sum of the amounts added or bought on every row, after any edits. */
  totalQuantity: number;
  added: ShoppingTripAddedRow[];
  /** Manual extras ticked and cleared by the trip. */
  extrasRemoved: ManualShoppingExtra[];
  undo: ShoppingTripUndoToken;
}

function snapshotItems(items: Item[]): TripItemSnapshot[] {
  return items.map((item) => ({
    itemId: item.id,
    quantity: item.quantity,
    expiresAt: item.expiresAt ?? null,
  }));
}

/** Logs Added for each new Food item created by add or bulk add. */
export function recordAddedFoodHistory(
  current: ItemHistoryEntry[],
  created: Item[],
  now: Date,
  makeId: () => string,
): ItemHistoryEntry[] {
  const entries = created
    .filter((item) => item.category === "Food")
    .map((item) => buildPantryHistoryEntry("added", null, item, now.toISOString(), makeId()));
  return entries.length > 0 ? recordItemHistory(current, entries) : current;
}

/** Manual stock stepper change: writes Stock edited and clears stale restock rows. */
export function adjustPantryQuantity(
  data: PantryDataState,
  id: string,
  delta: number,
  now: Date,
  makeId: () => string,
): PantryDataState {
  const target = data.items.find((item) => item.id === id);
  if (!target) return data;
  const quantity = Math.min(999, Math.max(0, Math.round((target.quantity + delta) * 100) / 100));
  if (quantity === target.quantity) return data;
  const after: Item = { ...target, quantity };
  const items = data.items.map((item) => (item.id === id ? after : item));
  const itemHistory =
    target.category === "Food"
      ? recordItemHistory(
          data.itemHistory,
          buildPantryHistoryEntry("stock-edit", target, after, now.toISOString(), makeId()),
        )
      : data.itemHistory;
  return {
    items,
    restockState: pruneRestockState(data.restockState, items, now),
    itemHistory,
    shoppingState: data.shoppingState,
    shoppingExtras: data.shoppingExtras, shoppingOrder: data.shoppingOrder,
  };
}

/** Marks a Food item Used, spawns a repeating copy, and logs Used plus Added. */
export function completePantryItem(
  data: PantryDataState,
  id: string,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; result: CompleteActionResult | null } {
  const target = data.items.find((item) => item.id === id);
  if (!target || target.status === "done") return { data, result: null };
  const outcome = finishDueReminderItem(target, now, makeId());
  if (!outcome) return { data, result: null };
  const items = data.items.map((item) => (item.id === id ? outcome.completed : item));
  if (outcome.next) items.push(outcome.next);

  const historyEntries: ItemHistoryEntry[] = [];
  let usedHistoryId: string | null = null;
  let spawnedHistoryId: string | null = null;
  if (target.category === "Food") {
    const usedEntry = buildPantryHistoryEntry(
      "used",
      target,
      outcome.completed,
      now.toISOString(),
      makeId(),
    );
    historyEntries.push(usedEntry);
    usedHistoryId = usedEntry.id;
  }
  if (outcome.next && outcome.next.category === "Food") {
    const addedEntry = buildPantryHistoryEntry(
      "added",
      null,
      outcome.next,
      now.toISOString(),
      makeId(),
    );
    historyEntries.push(addedEntry);
    spawnedHistoryId = addedEntry.id;
  }
  const itemHistory =
    historyEntries.length > 0 ? recordItemHistory(data.itemHistory, historyEntries) : data.itemHistory;
  return {
    data: {
      items,
      restockState: pruneRestockState(data.restockState, items, now),
      itemHistory,
      shoppingState: data.shoppingState,
      shoppingExtras: data.shoppingExtras, shoppingOrder: data.shoppingOrder,
    },
    result: {
      title: target.title,
      spawnedId: outcome.next?.id ?? null,
      nextDate: outcome.next?.dueAt ?? outcome.next?.expiresAt ?? null,
      historyEntryId: usedHistoryId,
      spawnedHistoryEntryId: spawnedHistoryId,
      completedItem: outcome.completed,
      spawnedItem: outcome.next,
    },
  };
}

/** Reopens a done item, removes its spawned copy, and removes matching history rows. */
export function undoCompletePantryItem(
  data: PantryDataState,
  id: string,
  spawnedId: string | null,
  historyEntryId?: string | null,
  spawnedHistoryEntryId?: string | null,
): PantryDataState {
  const items = data.items
    .filter((item) => !(spawnedId && item.id === spawnedId))
    .map((item) =>
      item.id === id && item.status === "done"
        ? { ...item, status: "open" as const, completedAt: null }
        : item,
    );
  let itemHistory = data.itemHistory;
  if (historyEntryId) itemHistory = removeItemHistoryEntry(itemHistory, historyEntryId);
  if (spawnedHistoryEntryId) itemHistory = removeItemHistoryEntry(itemHistory, spawnedHistoryEntryId);
  return { ...data, items, itemHistory };
}

/** Splits a task into a 2-minute first step; a Food first step logs Added. */
export function splitPantryItem(
  data: PantryDataState,
  id: string,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; result: SplitResult | null } {
  const target = data.items.find((item) => item.id === id);
  if (!target || target.status === "done" || target.effortMins <= 2) {
    return { data, result: null };
  }
  const previousEffort = target.effortMins;
  const reducedEffort = Math.max(2, previousEffort - 2);
  const firstStep: Item = {
    id: makeId(),
    title: `Start: ${target.title}`.slice(0, 100),
    category: target.category,
    nextAction: "Open it and do just the first 2 minutes.",
    dueAt: endOfDay(now).toISOString(),
    expiresAt: null,
    amount: null,
    effortMins: 2,
    locationHint: target.locationHint,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: target.source,
    confidence: 1,
    createdAt: now.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: null,
    estimatedValue: null,
    firstStepOf: target.id,
  };
  const items = data.items
    .map((item) => (item.id === id ? { ...item, effortMins: reducedEffort } : item))
    .concat(firstStep);
  const historyEntry =
    firstStep.category === "Food"
      ? buildPantryHistoryEntry("added", null, firstStep, now.toISOString(), makeId())
      : null;
  return {
    data: {
      ...data,
      items,
      itemHistory: historyEntry ? recordItemHistory(data.itemHistory, historyEntry) : data.itemHistory,
    },
    result: {
      firstStepId: firstStep.id,
      previousEffort,
      historyEntryId: historyEntry?.id ?? null,
    },
  };
}

/** Removes the split first step, restores effort, and removes its Added row. */
export function undoSplitPantryItem(
  data: PantryDataState,
  originalId: string,
  firstStepId: string,
  previousEffort: number,
  historyEntryId?: string | null,
): PantryDataState {
  const items = data.items
    .filter((item) => item.id !== firstStepId)
    .map((item) => (item.id === originalId ? { ...item, effortMins: previousEffort } : item));
  const itemHistory = historyEntryId
    ? removeItemHistoryEntry(data.itemHistory, historyEntryId)
    : data.itemHistory;
  return { ...data, items, itemHistory };
}

/** Card edit: applies the edit and records stock, expiry, add, or delete rows. */
export function updatePantryItem(
  data: PantryDataState,
  id: string,
  input: CardEditInput,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; outcome: PantryCardEditOutcome | null } {
  const target = data.items.find((item) => item.id === id);
  if (!target) return { data, outcome: null };
  const outcome = applyCardEdit(target, input, now);
  if (!outcome.ok) return { data, outcome };
  const items = data.items.map((item) => (item.id === id ? outcome.item : item));
  const historyEntries = buildItemHistoryEntriesForEdit(
    target,
    outcome.item,
    now.toISOString(),
    makeId,
  );
  return {
    data: {
      items,
      restockState: pruneRestockState(data.restockState, items, now),
      itemHistory:
        historyEntries.length > 0 ? recordItemHistory(data.itemHistory, historyEntries) : data.itemHistory,
      shoppingState: data.shoppingState,
      shoppingExtras: data.shoppingExtras, shoppingOrder: data.shoppingOrder,
    },
    outcome: { ...outcome, historyEntryIds: historyEntries.map((entry) => entry.id) },
  };
}

/** Undoes a card or quick-repeat edit and removes any history rows from that save. */
export function restorePantryItem(
  data: PantryDataState,
  previous: Item,
  historyEntryIds: string[] = [],
  now: Date = new Date(),
): PantryDataState {
  const items = data.items.map((item) =>
    item.id === previous.id ? undoCardEdit(item, previous) : item,
  );
  let itemHistory = data.itemHistory;
  for (const entryId of historyEntryIds) itemHistory = removeItemHistoryEntry(itemHistory, entryId);
  return {
    ...data,
    items,
    restockState: pruneRestockState(data.restockState, items, now),
    itemHistory,
  };
}

/** Deletes a card; a Food item leaves one Deleted row and its history stays. */
export function deletePantryItem(
  data: PantryDataState,
  id: string,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; deleted: boolean; historyEntryId: string | null } {
  const target = data.items.find((item) => item.id === id);
  if (!target) return { data, deleted: false, historyEntryId: null };
  const items = data.items.filter((item) => item.id !== id);
  const historyEntry =
    target.category === "Food"
      ? buildPantryHistoryEntry("deleted", target, null, now.toISOString(), makeId())
      : null;
  const itemHistory = historyEntry
    ? recordItemHistory(data.itemHistory, historyEntry)
    : data.itemHistory;
  return {
    data: {
      ...data,
      items,
      restockState: pruneRestockState(data.restockState, items, now),
      itemHistory,
    },
    deleted: true,
    historyEntryId: historyEntry?.id ?? null,
  };
}

export interface DeletedPantryItemSnapshot {
  item: Item;
  index: number;
  historyEntryId: string | null;
  restockPurchases?: RestockPurchase[];
}

/**
 * Puts a deleted card back at its old place, removes its Deleted history row,
 * and brings back any restock purchase that the delete pruned. It leaves
 * newer edits to other cards and sections alone.
 */
export function undoDeletePantryItem(
  data: PantryDataState,
  snapshot: DeletedPantryItemSnapshot,
  now: Date,
): { data: PantryDataState; restored: boolean } {
  if (data.items.some((item) => item.id === snapshot.item.id)) {
    return { data, restored: false };
  }
  const items = [...data.items];
  const index = Math.max(0, Math.min(Math.floor(snapshot.index), items.length));
  items.splice(index, 0, snapshot.item);
  let itemHistory = data.itemHistory;
  if (snapshot.historyEntryId) {
    itemHistory = removeItemHistoryEntry(itemHistory, snapshot.historyEntryId);
  }
  let restockState = data.restockState;
  for (const purchase of snapshot.restockPurchases ?? []) {
    if (purchase.itemId !== snapshot.item.id) continue;
    if (restockState.purchases.some((entry) => entry.id === purchase.id)) continue;
    restockState = addRestockPurchase(restockState, purchase);
  }
  return {
    data: {
      ...data,
      items,
      restockState: pruneRestockState(restockState, items, now),
      itemHistory,
    },
    restored: true,
  };
}

/** Completes a Restock row: stock and expiry update together; one Restock row logs it. */
export function completePantryRestock(
  data: PantryDataState,
  purchaseId: string,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; completed: RestockCompleted | null } {
  const outcome = applyRestockCompletion(data.restockState, purchaseId, data.items, now);
  if (!outcome.completion) {
    return {
      data: outcome.state === data.restockState ? data : { ...data, restockState: outcome.state },
      completed: null,
    };
  }
  const { purchase, before, after } = outcome.completion;
  const items = data.items.map((item) => (item.id === after.id ? after : item));
  const entry = buildRestockHistoryEntry(before, after, purchase, now.toISOString(), makeId());
  return {
    data: {
      items,
      restockState: pruneRestockState(outcome.state, items, now),
      itemHistory: recordItemHistory(data.itemHistory, entry),
      shoppingState: data.shoppingState,
      shoppingExtras: data.shoppingExtras, shoppingOrder: data.shoppingOrder,
    },
    completed: {
      purchase,
      title: after.title,
      unit: after.unit ?? null,
      quantityAdded: purchase.quantity,
      quantityBefore: before.quantity,
      quantityAfter: after.quantity,
      expiresAt: after.expiresAt ?? null,
      previousExpiresAt: before.expiresAt ?? null,
      historyEntryId: entry.id,
    },
  };
}

/** Undoes a completed Restock row when stock and expiry still match its result. */
export function undoPantryRestock(
  data: PantryDataState,
  completed: RestockCompleted,
  now: Date,
): { data: PantryDataState; restored: boolean } {
  const target = data.items.find((item) => item.id === completed.purchase.itemId);
  if (!target) return { data, restored: false };
  if (
    target.quantity !== completed.quantityAfter ||
    (target.expiresAt ?? null) !== completed.expiresAt
  ) {
    return { data, restored: false };
  }
  const restored: Item = {
    ...target,
    quantity: completed.quantityBefore,
    expiresAt: completed.previousExpiresAt,
  };
  const items = data.items.map((item) => (item.id === target.id ? restored : item));
  return {
    data: {
      items,
      restockState: pruneRestockState(
        addRestockPurchase(data.restockState, completed.purchase),
        items,
        now,
      ),
      itemHistory: removeItemHistoryEntry(data.itemHistory, completed.historyEntryId),
      shoppingState: data.shoppingState,
      shoppingExtras: data.shoppingExtras, shoppingOrder: data.shoppingOrder,
    },
    restored: true,
  };
}

/** Quick repeat pause, resume, or skip; Skip next logs Expiry changed for Food items. */
export function quickRepeatPantryItem(
  data: PantryDataState,
  id: string,
  action: QuickRepeatAction,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; result: QuickRepeatResult | null; historyEntryIds: string[] } {
  const target = data.items.find((item) => item.id === id);
  if (!target) return { data, result: null, historyEntryIds: [] };
  const result = applyQuickRepeatAction(target, action, now);
  if (!result.changed) return { data, result, historyEntryIds: [] };
  const items = data.items.map((item) => (item.id === id ? result.item : item));
  const historyEntries =
    target.category === "Food"
      ? buildItemHistoryEntriesForEdit(target, result.item, now.toISOString(), makeId)
      : [];
  return {
    data: {
      ...data,
      items,
      itemHistory:
        historyEntries.length > 0 ? recordItemHistory(data.itemHistory, historyEntries) : data.itemHistory,
    },
    result,
    historyEntryIds: historyEntries.map((entry) => entry.id),
  };
}

/** Pauses a repeating item until a local date key, with no history row. */
export function pausePantryQuickRepeat(
  data: PantryDataState,
  id: string,
  dateKey: string,
  now: Date,
): { data: PantryDataState; result: QuickRepeatPauseResult | null } {
  const target = data.items.find((item) => item.id === id);
  if (!target) return { data, result: null };
  const result = applyPauseRepeatUntil(target, dateKey, now);
  if (!result.changed) return { data, result };
  const items = data.items.map((item) => (item.id === id ? result.item : item));
  return { data: { ...data, items }, result };
}

/** Buy a Restock card: adds its purchase to the shopping list and clears the hidden window. */
export function buyPantryRestock(
  data: PantryDataState,
  itemId: string,
  newExpiry: string,
  quantity: number | undefined,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; purchase: RestockPurchase | null } {
  const target = data.items.find((item) => item.id === itemId);
  if (!target) return { data, purchase: null };
  const purchase = buildRestockPurchase(target, now, makeId(), newExpiry, quantity);
  if (!purchase) return { data, purchase: null };
  return {
    data: { ...data, restockState: addRestockPurchase(data.restockState, purchase) },
    purchase,
  };
}

/** Later on a Restock card: hides it for three days and returns the hidden-until time. */
export function laterPantryRestock(
  data: PantryDataState,
  itemId: string,
  now: Date,
): { data: PantryDataState; until: string | null } {
  const target = data.items.find((item) => item.id === itemId);
  if (!target || target.category !== "Food" || target.status === "done") {
    return { data, until: null };
  }
  const restockState = hideRestockCard(data.restockState, itemId, now);
  return {
    data: { ...data, restockState },
    until: restockState.hiddenUntil[itemId] ?? null,
  };
}

/** Removes one Restock row before completion, such as from the Buy Undo toast. */
export function removePantryRestock(data: PantryDataState, purchaseId: string): PantryDataState {
  const restockState = removeRestockPurchase(data.restockState, purchaseId);
  return restockState === data.restockState ? data : { ...data, restockState };
}

/** Edits one Restock row's amount or new expiry before completion. */
export function editPantryRestock(
  data: PantryDataState,
  purchaseId: string,
  input: RestockPurchaseEdit,
  now: Date,
): { data: PantryDataState; saved: boolean } {
  const restockState = updateRestockPurchase(data.restockState, purchaseId, input, now);
  if (restockState === data.restockState) return { data, saved: false };
  return { data: { ...data, restockState }, saved: true };
}

/** Change repeat cycle; any Food expiry change writes history and returns its ids for Undo. */
export function changePantryQuickRepeatCycle(
  data: PantryDataState,
  id: string,
  cycle: RepeatCycle,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; result: (QuickRepeatCycleResult & { historyEntryIds: string[] }) | null } {
  const target = data.items.find((item) => item.id === id);
  if (!target) return { data, result: null };
  const result = applyQuickRepeatCycle(target, cycle, now);
  if (!result.changed) return { data, result: { ...result, historyEntryIds: [] } };
  const items = data.items.map((item) => (item.id === id ? result.item : item));
  const historyEntries =
    target.category === "Food"
      ? buildItemHistoryEntriesForEdit(target, result.item, now.toISOString(), makeId)
      : [];
  return {
    data: {
      ...data,
      items,
      itemHistory:
        historyEntries.length > 0 ? recordItemHistory(data.itemHistory, historyEntries) : data.itemHistory,
    },
    result: { ...result, historyEntryIds: historyEntries.map((entry) => entry.id) },
  };
}

function shoppingTarget(data: PantryDataState, entry: ShoppingItem): Item | null {
  if (entry.group === "restock" || entry.group === "manual") return null;
  return data.items.find((candidate) => candidate.id === entry.key) ?? null;
}

/** Got it on a normal row: hides it while the matching item stays unchanged. */
export function gotPantryShoppingRow(
  data: PantryDataState,
  entry: ShoppingItem,
  now: Date,
): { data: PantryDataState; undo: ShoppingUndoToken | null } {
  const item = shoppingTarget(data, entry);
  if (!item) return { data, undo: null };
  const change = markShoppingGot(data.shoppingState, item, now);
  if (!change.undo) return { data, undo: null };
  return { data: { ...data, shoppingState: change.state }, undo: change.undo };
}

/** Not found: keeps the row and marks it. */
export function markPantryShoppingNotFound(
  data: PantryDataState,
  entry: ShoppingItem,
  now: Date,
): { data: PantryDataState; undo: ShoppingUndoToken | null } {
  const item = shoppingTarget(data, entry);
  if (!item) return { data, undo: null };
  const change = markShoppingNotFound(data.shoppingState, item, now);
  if (!change.undo) return { data, undo: null };
  return { data: { ...data, shoppingState: change.state }, undo: change.undo };
}

/** Clears a Not found mark without changing Pantry stock. */
export function clearPantryShoppingNotFound(
  data: PantryDataState,
  entry: ShoppingItem,
): { data: PantryDataState; undo: ShoppingUndoToken | null } {
  if (!shoppingTarget(data, entry)) return { data, undo: null };
  const change = clearShoppingNotFound(data.shoppingState, { id: entry.key });
  if (!change.undo) return { data, undo: null };
  return { data: { ...data, shoppingState: change.state }, undo: change.undo };
}

/** Move to next week: hides a normal row for seven days. */
export function movePantryShoppingToNextWeek(
  data: PantryDataState,
  entry: ShoppingItem,
  now: Date,
): { data: PantryDataState; undo: ShoppingUndoToken | null; until: string | null } {
  const item = shoppingTarget(data, entry);
  if (!item) return { data, undo: null, until: null };
  const change = moveShoppingToNextWeek(data.shoppingState, item, now);
  if (!change.undo || !change.until) return { data, undo: null, until: null };
  return { data: { ...data, shoppingState: change.state }, undo: change.undo, until: change.until };
}

/** Puts one shopping row mark back as it was before Got it, Not found, or Move. */
export function undoPantryShoppingChange(
  data: PantryDataState,
  token: ShoppingUndoToken,
): PantryDataState {
  const shoppingState = undoShoppingChange(data.shoppingState, token);
  return shoppingState === data.shoppingState ? data : { ...data, shoppingState };
}

/** Adds one bought row's amount to Pantry and logs Stock edited. */
export function addPantryShoppingItem(
  data: PantryDataState,
  entry: ShoppingItem,
  now: Date,
  makeId: () => string,
): { data: PantryDataState; result: PantryAddResult | null; undo: PantryAddUndoToken | null } {
  const target = shoppingTarget(data, entry);
  if (!target) return { data, result: null, undo: null };
  const existing = data.shoppingState.rows[target.id];
  if (
    existing?.pantryAddedAt &&
    existing.quantity === target.quantity &&
    (existing.expiresAt ?? null) === (target.expiresAt ?? null)
  ) {
    return { data, result: null, undo: null };
  }
  const offer = buildPantryOffer(entry, data.items, now);
  if (!offer) return { data, result: null, undo: null };
  const after = addShoppingQuantityToItem(target, offer.quantity);
  if (!after || after.quantity === target.quantity) return { data, result: null, undo: null };
  const items = data.items.map((item) => (item.id === target.id ? after : item));
  const historyEntry = buildPantryHistoryEntry(
    "stock-edit",
    target,
    after,
    now.toISOString(),
    makeId(),
  );
  const restockState = pruneRestockState(data.restockState, items, now);
  const nextData: PantryDataState = {
    items,
    restockState,
    itemHistory: recordItemHistory(data.itemHistory, historyEntry),
    shoppingState: keepShoppingGotAfterPantryAdd(data.shoppingState, target, after, now),
    shoppingExtras: data.shoppingExtras, shoppingOrder: data.shoppingOrder,
  };
  const rowBefore = data.shoppingState.rows[target.id] ?? null;
  const rowAfter = nextData.shoppingState.rows[target.id] ?? null;
  const removedPurchases = data.restockState.purchases.filter(
    (purchase) =>
      purchase.itemId === target.id &&
      !restockState.purchases.some((kept) => kept.id === purchase.id),
  );
  return {
    data: nextData,
    result: {
      itemId: target.id,
      title: after.title,
      unit: after.unit ?? null,
      quantityAdded: offer.quantity,
      quantityBefore: target.quantity,
      quantityAfter: after.quantity,
      historyEntryId: historyEntry.id,
    },
    undo: {
      itemId: target.id,
      rowBefore,
      rowAfter,
      quantityBefore: target.quantity,
      quantityAfter: after.quantity,
      expiresAtAfter: after.expiresAt ?? null,
      historyEntryId: historyEntry.id,
      removedPurchases,
    },
  };
}

/**
 * Undoes Add to Pantry while stock, expiry, and the shopping row still match
 * the add. Puts stock back, restores the row mark, removes the stock history
 * row, and brings back any restock purchase the add dropped.
 */
export function undoPantryShoppingAdd(
  data: PantryDataState,
  token: PantryAddUndoToken,
  now: Date,
): { data: PantryDataState; restored: boolean } {
  const target = data.items.find((item) => item.id === token.itemId);
  if (!target || target.category !== "Food" || !isItemActive(target, now)) {
    return { data, restored: false };
  }
  if (target.quantity !== token.quantityAfter) return { data, restored: false };
  if ((target.expiresAt ?? null) !== token.expiresAtAfter) return { data, restored: false };
  const currentRow = data.shoppingState.rows[token.itemId] ?? null;
  if (!shoppingRowsEqual(currentRow, token.rowAfter)) return { data, restored: false };
  const items = data.items.map((item) =>
    item.id === token.itemId ? { ...item, quantity: token.quantityBefore } : item,
  );
  let restockState = data.restockState;
  for (const purchase of token.removedPurchases) {
    if (purchase.itemId !== token.itemId) continue;
    if (restockState.purchases.some((entry) => entry.id === purchase.id)) continue;
    restockState = addRestockPurchase(restockState, purchase);
  }
  const rows = { ...data.shoppingState.rows };
  if (token.rowBefore === null) delete rows[token.itemId];
  else rows[token.itemId] = token.rowBefore;
  return {
    data: {
      items,
      restockState: pruneRestockState(restockState, items, now),
      itemHistory: removeItemHistoryEntry(data.itemHistory, token.historyEntryId),
      shoppingState: normalizeShoppingState({ rows }),
      shoppingExtras: data.shoppingExtras, shoppingOrder: data.shoppingOrder,
    },
    restored: true,
  };
}

/** Not now on a Pantry add offer; keeps the row hidden and clears the offer. */
export function dismissPantryShoppingOffer(
  data: PantryDataState,
  entry: ShoppingItem,
  now: Date,
): { data: PantryDataState; dismissed: boolean } {
  const item = shoppingTarget(data, entry);
  if (!item) return { data, dismissed: false };
  const shoppingState = dismissShoppingOffer(data.shoppingState, item, now);
  if (shoppingState === data.shoppingState) return { data, dismissed: false };
  return { data: { ...data, shoppingState }, dismissed: true };
}

export interface ShoppingExtraAddActionResult {
  data: PantryDataState;
  extra: ManualShoppingExtra;
  index: number;
}

/** Adds a one-off manual extra to the shopping list. */
export function addPantryShoppingExtra(
  data: PantryDataState,
  input: ShoppingExtraInput,
  now: Date,
  makeId: () => string,
): ShoppingExtraAddActionResult | null {
  const outcome = addShoppingExtra(data.shoppingExtras, input, now, makeId);
  if (!outcome) return null;
  return {
    data: { ...data, shoppingExtras: outcome.state },
    extra: outcome.extra,
    index: outcome.index,
  };
}

/** Removes one manual shopping extra and returns what Undo needs. */
export function removePantryShoppingExtra(
  data: PantryDataState,
  extraId: string,
): { data: PantryDataState; extra: ManualShoppingExtra; index: number } | null {
  const outcome = removeShoppingExtra(data.shoppingExtras, extraId);
  if (!outcome) return null;
  return {
    data: { ...data, shoppingExtras: outcome.state },
    extra: outcome.extra,
    index: outcome.index,
  };
}

/** Puts a removed shopping extra back at its old place. */
export function restorePantryShoppingExtra(
  data: PantryDataState,
  extra: ManualShoppingExtra,
  index: number,
): PantryDataState {
  const next = restoreShoppingExtra(data.shoppingExtras, extra, index);
  return next === data.shoppingExtras ? data : { ...data, shoppingExtras: next };
}

/** Bulk stock and expiry edit across active Food items. Validates every row first. */
export type BulkPantryEditOutcome =
  | { ok: true; data: PantryDataState; changes: BulkPantryChange[] }
  | { ok: false; errors: string[] };

export function bulkEditPantryItems(
  data: PantryDataState,
  input: BulkPantryEditInput,
  now: Date,
  makeId: () => string = uid,
): BulkPantryEditOutcome {
  const checked = validateBulkPantryEdit(data.items, input, now);
  if (!checked.ok) return { ok: false, errors: checked.errors };
  const applied = applyBulkPantryChanges(data, checked.changes);
  let itemHistory = data.itemHistory;
  const changes: BulkPantryChange[] = checked.changes.map((change) => {
    const before = data.items.find((item) => item.id === change.id);
    if (!before) return { ...change, historyEntryIds: [], removedPurchases: [] };
    const after: Item = {
      ...before,
      quantity: change.after.quantity,
      expiresAt: change.after.expiresAt,
    };
    const historyEntries = buildItemHistoryEntriesForEdit(
      before,
      after,
      now.toISOString(),
      makeId,
    );
    if (historyEntries.length > 0) itemHistory = recordItemHistory(itemHistory, historyEntries);
    return {
      ...change,
      historyEntryIds: historyEntries.map((entry) => entry.id),
      removedPurchases: [],
    };
  });
  const restockState = pruneRestockState(data.restockState, applied.items, now);
  for (const change of changes) {
    change.removedPurchases = data.restockState.purchases.filter(
      (purchase) =>
        purchase.itemId === change.id &&
        !restockState.purchases.some((kept) => kept.id === purchase.id),
    );
  }
  return {
    ok: true,
    data: { ...applied, restockState, itemHistory },
    changes,
  };
}

/**
 * Puts stock and expiry back for entries that still match their after snapshot,
 * removes their history rows, and brings back any restock purchase they pruned.
 */
export function undoBulkPantryChanges(
  data: PantryDataState,
  changes: BulkPantryChange[],
  now: Date = new Date(),
): PantryDataState {
  const byId = new Map(changes.map((change) => [change.id, change]));
  const items = data.items.map((item) => {
    const change = byId.get(item.id);
    if (!change) return item;
    return {
      ...item,
      quantity: change.before.quantity,
      expiresAt: change.before.expiresAt,
    };
  });
  let itemHistory = data.itemHistory;
  for (const change of changes) {
    for (const entryId of change.historyEntryIds ?? []) {
      itemHistory = removeItemHistoryEntry(itemHistory, entryId);
    }
  }
  let restockState = data.restockState;
  for (const change of changes) {
    for (const purchase of change.removedPurchases ?? []) {
      if (purchase.itemId !== change.id) continue;
      if (restockState.purchases.some((entry) => entry.id === purchase.id)) continue;
      restockState = addRestockPurchase(restockState, purchase);
    }
  }
  restockState = pruneRestockState(restockState, items, now);
  return { ...data, items, restockState, itemHistory };
}

/** Pantry merge outcome: one kept Undo copy holds the whole merge. */
export type PantryMergeOutcome =
  | { ok: true; data: PantryDataState; change: PantryMergeChange }
  | { ok: false; error: string };

/** Applies a previewed merge only if every source row still matches the preview. */
export function mergePantryItems(
  data: PantryDataState,
  preview: PantryMergePreviewOk,
  now: Date,
  makeId: () => string = uid,
): PantryMergeOutcome {
  return applyPantryMerge(data, preview, now, makeId);
}

/** Splits one merged Pantry row back into its source rows and restores history. */
export function undoPantryMergeChanges(
  data: PantryDataState,
  change: PantryMergeChange,
  now: Date = new Date(),
): PantryDataState {
  return undoPantryMerge(data, change, now);
}

/**
 * Shopping trip: adds each ticked Pantry row's amount to stock with its new
 * expiry, and clears any ticked manual extras. Everything can be undone together.
 */
export function completeShoppingTrip(
  data: PantryDataState,
  entries: ShoppingTripEntryInput[],
  now: Date,
  makeId: () => string,
): { data: PantryDataState; result: ShoppingTripCompleted } | null {
  if (entries.length === 0) return null;
  const seen = new Set<string>();
  const plans: Array<{ entry: ShoppingItem; before: Item; after: Item; quantity: number }> = [];
  const extraPlans: Array<{ extra: ManualShoppingExtra; quantity: number }> = [];
  for (const input of entries) {
    const entry = input.entry;
    if (entry.group === "restock" || seen.has(entry.key)) return null;
    seen.add(entry.key);
    const requested = input.quantity === undefined ? entry.quantity : input.quantity;
    if (typeof requested !== "number" || !Number.isFinite(requested) || requested <= 0 || requested > 999) {
      return null;
    }
    const quantity = Math.round(requested * 100) / 100;
    if (quantity <= 0) return null;
    if (entry.group === "manual") {
      const extraId = entry.extraId ?? entry.key.replace(/^extra:/, "");
      const extra = data.shoppingExtras.extras.find((candidate) => candidate.id === extraId);
      if (!extra) return null;
      extraPlans.push({ extra, quantity });
      continue;
    }
    const before = data.items.find((item) => item.id === entry.key);
    if (!before || before.category !== "Food" || !isItemActive(before, now)) return null;
    const expiry = fromDateInputValue(input.newExpiry);
    if (!expiry || expiry.getTime() < startOfDay(now).getTime()) return null;
    const withStock = addShoppingQuantityToItem(before, quantity);
    if (!withStock) return null;
    const after: Item = { ...withStock, expiresAt: expiry.toISOString() };
    plans.push({ entry, before, after, quantity });
  }
  if (plans.length === 0 && extraPlans.length === 0) return null;

  let items = data.items;
  let itemHistory = data.itemHistory;
  let shoppingState = data.shoppingState;
  const added: ShoppingTripAddedRow[] = [];
  for (const plan of plans) {
    items = items.map((item) => (item.id === plan.after.id ? plan.after : item));
    const historyEntries = buildItemHistoryEntriesForEdit(
      plan.before,
      plan.after,
      now.toISOString(),
      makeId,
    );
    if (historyEntries.length > 0) itemHistory = recordItemHistory(itemHistory, historyEntries);
    const got = markShoppingGotAsPantryAdd(shoppingState, plan.after, now);
    shoppingState = got.state;
    added.push({
      itemId: plan.after.id,
      title: plan.after.title,
      unit: plan.after.unit ?? null,
      quantityAdded: plan.quantity,
      quantityBefore: plan.before.quantity,
      quantityAfter: plan.after.quantity,
      expiryBefore: plan.before.expiresAt ?? null,
      expiresAt: plan.after.expiresAt ?? null,
      historyEntryIds: historyEntries.map((entry) => entry.id),
    });
  }

  const restockState = pruneRestockState(data.restockState, items, now);
  const tripIds = new Set(plans.map((plan) => plan.after.id));
  const shoppingBefore: Record<string, ShoppingRowMemory | null> = {};
  const hiddenUntilBefore: Record<string, string | null> = {};
  for (const itemId of tripIds) {
    const row = data.shoppingState.rows[itemId];
    shoppingBefore[itemId] = row ? { ...row } : null;
    hiddenUntilBefore[itemId] = Object.prototype.hasOwnProperty.call(
      data.restockState.hiddenUntil,
      itemId,
    )
      ? data.restockState.hiddenUntil[itemId]
      : null;
  }
  const removedPurchases = data.restockState.purchases.filter(
    (purchase) =>
      tripIds.has(purchase.itemId) &&
      !restockState.purchases.some((kept) => kept.id === purchase.id),
  );
  const extrasBefore = data.shoppingExtras.extras;
  const removedExtraIds = new Set(extraPlans.map((plan) => plan.extra.id));
  const extrasRemoved = extraPlans.map((plan) => plan.extra);
  const extrasAfter = extrasBefore.filter((extra) => !removedExtraIds.has(extra.id));
  const shoppingExtras: ShoppingExtrasState = normalizeShoppingExtras({ extras: extrasAfter });
  const totalQuantity =
    Math.round(
      (added.reduce((sum, row) => sum + row.quantityAdded, 0) +
        extraPlans.reduce((sum, plan) => sum + plan.quantity, 0)) *
        100,
    ) / 100;

  return {
    data: {
      items,
      restockState,
      itemHistory,
      shoppingState,
      shoppingExtras,
      shoppingOrder: data.shoppingOrder,
    },
    result: {
      count: added.length + extrasRemoved.length,
      totalQuantity,
      added,
      extrasRemoved,
      undo: {
        before: snapshotItems(plans.map((plan) => plan.before)),
        after: snapshotItems(plans.map((plan) => plan.after)),
        shoppingBefore,
        hiddenUntilBefore,
        removedPurchases,
        historyEntryIds: added.flatMap((row) => row.historyEntryIds),
        extrasBefore: extrasBefore.map((extra) => ({ ...extra })),
        extrasAfter: shoppingExtras.extras.map((extra) => ({ ...extra })),
      },
    },
  };
}

/**
 * Undoes one shopping trip when every item still matches the trip result.
 * Restores every row, stock value, expiry, history, pre-trip mark, and extra.
 */
export function undoShoppingTrip(
  data: PantryDataState,
  token: ShoppingTripUndoToken,
): { data: PantryDataState; restored: boolean } {
  for (const snapshot of token.after) {
    const current = data.items.find((item) => item.id === snapshot.itemId);
    if (
      !current ||
      current.quantity !== snapshot.quantity ||
      (current.expiresAt ?? null) !== snapshot.expiresAt
    ) {
      return { data, restored: false };
    }
  }
  let shoppingExtras = data.shoppingExtras;
  if (token.extrasBefore && token.extrasAfter) {
    const currentExtras = normalizeShoppingExtras(data.shoppingExtras).extras;
    const expectedAfter = normalizeShoppingExtras({ extras: token.extrasAfter }).extras;
    if (JSON.stringify(currentExtras) !== JSON.stringify(expectedAfter)) {
      return { data, restored: false };
    }
    shoppingExtras = normalizeShoppingExtras({ extras: token.extrasBefore });
  }
  const beforeById = new Map(token.before.map((snapshot) => [snapshot.itemId, snapshot]));
  const items = data.items.map((item) => {
    const before = beforeById.get(item.id);
    if (!before) return item;
    return { ...item, quantity: before.quantity, expiresAt: before.expiresAt };
  });
  let itemHistory = data.itemHistory;
  for (const entryId of token.historyEntryIds) itemHistory = removeItemHistoryEntry(itemHistory, entryId);

  const rows = { ...data.shoppingState.rows };
  for (const [itemId, previous] of Object.entries(token.shoppingBefore)) {
    if (previous === null) delete rows[itemId];
    else rows[itemId] = previous;
  }
  const hiddenUntil = { ...data.restockState.hiddenUntil };
  for (const [itemId, previous] of Object.entries(token.hiddenUntilBefore)) {
    if (previous === null) delete hiddenUntil[itemId];
    else hiddenUntil[itemId] = previous;
  }
  const keptPurchaseIds = new Set(data.restockState.purchases.map((purchase) => purchase.id));
  const purchases = [
    ...data.restockState.purchases,
    ...token.removedPurchases.filter((purchase) => !keptPurchaseIds.has(purchase.id)),
  ];
  return {
    data: {
      items,
      restockState: normalizeRestockState({ hiddenUntil, purchases }),
      itemHistory,
      shoppingState: normalizeShoppingState({ rows }),
      shoppingExtras,
      shoppingOrder: data.shoppingOrder,
    },
    restored: true,
  };
}
