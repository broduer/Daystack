import type {
  BulkCardsUndoPayload,
  BulkCloseUndoEntry,
  BulkPantryUndoEntry,
  BulkPantryUndoPayload,
  ShoppingExtraUndoPayload,
  BulkDeleteUndoEntry,
  BulkSnoozeUndoEntry,
  CardCompleteUndoPayload,
  CardEditUndoPayload,
  CardMergeUndoPayload,
  CardSnoozeUndoPayload,
  CardSplitUndoPayload,
  DeletedItemUndoPayload,
  PantryAddUndoPayload,
  PantryMergeUndoPayload,
  PantryWeekPlanUndoPayload,
  ShoppingOrderUndoPayload,
  ItemHistoryRestoreUndoPayload,
  RepeatUndoPayload,
  RestockUndoPayload,
  ReviewBulkMoveUndoEntry,
  ReviewBulkMoveUndoPayload,
  ShoppingRowUndoPayload,
} from "./kept-action-undo";
import type { PantryDataState } from "./pantry-actions";
import { isPantryWeekPlanChangeUsable } from "./pantry-week-plan";
import { isShoppingOrderChangeUsable } from "./shopping-order";
import { isItemHistoryRestoreChangeUsable } from "./item-history-restore";
import { shoppingRowsEqual } from "./shopping";
import { SHOPPING_EXTRA_LIMIT } from "./shopping-extras";
import { isItemActive } from "./stack";
import type { Item } from "./types";

export type KeptActionRecoveryId =
  | "deletedItem"
  | "restock"
  | "shoppingRow"
  | "cardEdit"
  | "repeat"
  | "cardComplete"
  | "cardSplit"
  | "cardSnooze"
  | "pantryAdd"
  | "bulkCards"
  | "reviewBulkMove"
  | "shoppingExtra"
  | "bulkPantry"
  | "pantryMerge"
  | "cardMerge"
  | "pantryWeekPlan"
  | "shoppingOrder"
  | "itemHistoryRestore";

/** Compares every saved card field. Used for exact after-change snapshots. */
export function itemSnapshotsEqual(left: Item, right: Item): boolean {
  if (left.id !== right.id) return false;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    const a = (left as unknown as Record<string, unknown>)[key];
    const b = (right as unknown as Record<string, unknown>)[key];
    if (!Object.is(a, b)) return false;
  }
  return true;
}

/** Fields a card edit or repeat change can restore on a card. */
export function cardUndoFieldsEqual(left: Item, right: Item): boolean {
  return (
    left.id === right.id &&
    left.title === right.title &&
    left.nextAction === right.nextAction &&
    left.category === right.category &&
    (left.dueAt ?? null) === (right.dueAt ?? null) &&
    (left.dueTime ?? null) === (right.dueTime ?? null) &&
    (left.expiresAt ?? null) === (right.expiresAt ?? null) &&
    (left.amount ?? null) === (right.amount ?? null) &&
    left.effortMins === right.effortMins &&
    left.repeatCycle === right.repeatCycle &&
    Boolean(left.repeatPaused) === Boolean(right.repeatPaused) &&
    (left.repeatPausedBy ?? null) === (right.repeatPausedBy ?? null) &&
    (left.repeatPausedUntil ?? null) === (right.repeatPausedUntil ?? null)
  );
}

function activeItem(data: PantryDataState, id: string, now: Date): Item | null {
  const item = data.items.find((entry) => entry.id === id);
  if (!item || item.category !== "Food" || !isItemActive(item, now)) return null;
  return item;
}

export function isDeletedItemUndoUsable(
  data: PantryDataState,
  payload: DeletedItemUndoPayload,
): boolean {
  return !data.items.some((item) => item.id === payload.item.id);
}

export function isRestockUndoUsable(
  data: PantryDataState,
  payload: RestockUndoPayload,
  now: Date,
): boolean {
  if (payload.kind === "buy") {
    if (!activeItem(data, payload.itemId, now)) return false;
    return data.restockState.purchases.some(
      (purchase) => purchase.id === payload.purchaseId && purchase.itemId === payload.itemId,
    );
  }
  const completed = payload.completed;
  const target = activeItem(data, completed.purchase.itemId, now);
  if (!target) return false;
  if (target.quantity !== completed.quantityAfter) return false;
  if ((target.expiresAt ?? null) !== completed.expiresAt) return false;
  return !data.restockState.purchases.some((purchase) => purchase.id === completed.purchase.id);
}

export function isShoppingRowUndoUsable(
  data: PantryDataState,
  payload: ShoppingRowUndoPayload,
  now: Date,
): boolean {
  const target = activeItem(data, payload.token.itemId, now);
  if (!target) return false;
  if (target.quantity !== payload.after.itemQuantity) return false;
  if ((target.expiresAt ?? null) !== payload.after.itemExpiresAt) return false;
  const currentRow = data.shoppingState.rows[payload.token.itemId] ?? null;
  return shoppingRowsEqual(currentRow, payload.after.row);
}

export function isCardEditUndoUsable(
  data: PantryDataState,
  payload: CardEditUndoPayload,
): boolean {
  const current = data.items.find((item) => item.id === payload.itemId);
  if (!current || current.status !== "open") return false;
  return cardUndoFieldsEqual(current, payload.after);
}

export function isRepeatUndoUsable(
  data: PantryDataState,
  payload: RepeatUndoPayload,
): boolean {
  const current = data.items.find((item) => item.id === payload.after.id);
  if (!current || current.status !== "open") return false;
  return cardUndoFieldsEqual(current, payload.after);
}

export function isCardCompleteUndoUsable(
  data: PantryDataState,
  payload: CardCompleteUndoPayload,
): boolean {
  const current = data.items.find((item) => item.id === payload.completedItem.id);
  if (!current || !itemSnapshotsEqual(current, payload.completedItem)) return false;
  if (!payload.spawnedItem) return true;
  const spawned = data.items.find((item) => item.id === payload.spawnedItem?.id);
  return Boolean(spawned && itemSnapshotsEqual(spawned, payload.spawnedItem));
}

export function isCardSplitUndoUsable(
  data: PantryDataState,
  payload: CardSplitUndoPayload,
): boolean {
  const original = data.items.find((item) => item.id === payload.originalId);
  if (!original || original.status !== "open") return false;
  if (!itemSnapshotsEqual(original, payload.originalAfter)) return false;
  const firstStep = data.items.find((item) => item.id === payload.firstStepId);
  return Boolean(firstStep && itemSnapshotsEqual(firstStep, payload.firstStep));
}

export function isCardSnoozeUndoUsable(
  data: PantryDataState,
  payload: CardSnoozeUndoPayload,
): boolean {
  const current = data.items.find((item) => item.id === payload.itemId);
  return Boolean(current && itemSnapshotsEqual(current, payload.after));
}

export function isPantryAddUndoUsable(
  data: PantryDataState,
  payload: PantryAddUndoPayload,
  now: Date,
): boolean {
  const target = activeItem(data, payload.itemId, now);
  if (!target) return false;
  if (target.quantity !== payload.quantityAfter) return false;
  if ((target.expiresAt ?? null) !== payload.expiresAtAfter) return false;
  const currentRow = data.shoppingState.rows[payload.itemId] ?? null;
  return shoppingRowsEqual(currentRow, payload.rowAfter);
}

export function isBulkCloseEntryUsable(
  data: PantryDataState,
  entry: BulkCloseUndoEntry,
): boolean {
  return isCardCompleteUndoUsable(data, entry);
}

export function isBulkSnoozeEntryUsable(
  data: PantryDataState,
  entry: BulkSnoozeUndoEntry,
): boolean {
  const current = data.items.find((item) => item.id === entry.after.id);
  return Boolean(current && itemSnapshotsEqual(current, entry.after));
}

export function usableBulkCloseEntries(
  data: PantryDataState,
  payload: Extract<BulkCardsUndoPayload, { kind: "close" }>,
): BulkCloseUndoEntry[] {
  return payload.entries.filter((entry) => isBulkCloseEntryUsable(data, entry));
}

export function usableBulkSnoozeEntries(
  data: PantryDataState,
  payload: Extract<BulkCardsUndoPayload, { kind: "snooze" }>,
): BulkSnoozeUndoEntry[] {
  return payload.entries.filter((entry) => isBulkSnoozeEntryUsable(data, entry));
}

export function isBulkDeleteEntryUsable(
  data: PantryDataState,
  entry: BulkDeleteUndoEntry,
): boolean {
  return !data.items.some((item) => item.id === entry.item.id);
}

export function usableBulkDeleteEntries(
  data: PantryDataState,
  payload: Extract<BulkCardsUndoPayload, { kind: "delete" }>,
): BulkDeleteUndoEntry[] {
  return payload.entries.filter((entry) => isBulkDeleteEntryUsable(data, entry));
}

export function isBulkCardsUndoUsable(
  data: PantryDataState,
  payload: BulkCardsUndoPayload,
): boolean {
  if (payload.kind === "close") {
    return payload.entries.some((entry) => isBulkCloseEntryUsable(data, entry));
  }
  if (payload.kind === "delete") {
    return payload.entries.some((entry) => isBulkDeleteEntryUsable(data, entry));
  }
  return payload.entries.some((entry) => isBulkSnoozeEntryUsable(data, entry));
}

export function isReviewBulkMoveEntryUsable(
  data: PantryDataState,
  entry: ReviewBulkMoveUndoEntry,
): boolean {
  const current = data.items.find((item) => item.id === entry.id);
  return Boolean(current && itemSnapshotsEqual(current, entry.after));
}

export function usableReviewBulkMoveEntries(
  data: PantryDataState,
  payload: ReviewBulkMoveUndoPayload,
): ReviewBulkMoveUndoEntry[] {
  return payload.entries.filter((entry) => isReviewBulkMoveEntryUsable(data, entry));
}

export function isReviewBulkMoveUndoUsable(
  data: PantryDataState,
  payload: ReviewBulkMoveUndoPayload,
): boolean {
  return payload.entries.some((entry) => isReviewBulkMoveEntryUsable(data, entry));
}

function shoppingExtraSnapshotsEqual(left: ShoppingExtraUndoPayload["extra"], right: ShoppingExtraUndoPayload["extra"]): boolean {
  return (
    left.id === right.id &&
    left.title === right.title &&
    left.quantity === right.quantity &&
    (left.unit ?? null) === (right.unit ?? null) &&
    left.createdAt === right.createdAt
  );
}

export function isShoppingExtraUndoUsable(
  data: PantryDataState,
  payload: ShoppingExtraUndoPayload,
): boolean {
  const current = data.shoppingExtras.extras.find((extra) => extra.id === payload.extra.id);
  if (payload.kind === "add") {
    return Boolean(current && shoppingExtraSnapshotsEqual(current, payload.extra));
  }
  return !current && data.shoppingExtras.extras.length < SHOPPING_EXTRA_LIMIT;
}

function isBulkPantryEntryUsable(data: PantryDataState, entry: BulkPantryUndoEntry, now: Date): boolean {
  const current = activeItem(data, entry.id, now);
  if (!current) return false;
  return (
    current.quantity === entry.after.quantity &&
    (current.expiresAt ?? null) === entry.after.expiresAt
  );
}

export function usableBulkPantryEntries(
  data: PantryDataState,
  payload: BulkPantryUndoPayload,
  now: Date,
): BulkPantryUndoEntry[] {
  return payload.entries.filter((entry) => isBulkPantryEntryUsable(data, entry, now));
}

export function isBulkPantryUndoUsable(
  data: PantryDataState,
  payload: BulkPantryUndoPayload,
  now: Date,
): boolean {
  return usableBulkPantryEntries(data, payload, now).length > 0;
}

function isPantryMergeUndoUsable(data: PantryDataState, payload: PantryMergeUndoPayload): boolean {
  const { change } = payload;
  const survivor = data.items.find((item) => item.id === change.survivorId);
  if (!survivor || !itemSnapshotsEqual(survivor, change.survivorAfter)) return false;
  return change.removed.every((entry) => !data.items.some((item) => item.id === entry.item.id));
}

function isCardMergeUndoUsable(data: PantryDataState, payload: CardMergeUndoPayload): boolean {
  const { change } = payload;
  const survivor = data.items.find((item) => item.id === change.survivorId);
  if (!survivor || !itemSnapshotsEqual(survivor, change.survivorAfter)) return false;
  if (change.removed.some((entry) => data.items.some((item) => item.id === entry.item.id))) {
    return false;
  }
  return change.retargetedSteps.every((step) => {
    const current = data.items.find((item) => item.id === step.after.id);
    return Boolean(current && itemSnapshotsEqual(current, step.after));
  });
}

function isPantryWeekPlanUndoUsable(
  data: PantryDataState,
  payload: PantryWeekPlanUndoPayload,
): boolean {
  return isPantryWeekPlanChangeUsable(data, payload.change);
}

/** True when a kept copy for this action can still restore the saved result. */
export function isKeptActionPayloadUsable(
  id: KeptActionRecoveryId,
  payload: unknown,
  data: PantryDataState,
  now: Date,
): boolean {
  switch (id) {
    case "deletedItem":
      return isDeletedItemUndoUsable(data, payload as DeletedItemUndoPayload);
    case "restock":
      return isRestockUndoUsable(data, payload as RestockUndoPayload, now);
    case "shoppingRow":
      return isShoppingRowUndoUsable(data, payload as ShoppingRowUndoPayload, now);
    case "cardEdit":
      return isCardEditUndoUsable(data, payload as CardEditUndoPayload);
    case "repeat":
      return isRepeatUndoUsable(data, payload as RepeatUndoPayload);
    case "cardComplete":
      return isCardCompleteUndoUsable(data, payload as CardCompleteUndoPayload);
    case "cardSplit":
      return isCardSplitUndoUsable(data, payload as CardSplitUndoPayload);
    case "cardSnooze":
      return isCardSnoozeUndoUsable(data, payload as CardSnoozeUndoPayload);
    case "pantryAdd":
      return isPantryAddUndoUsable(data, payload as PantryAddUndoPayload, now);
    case "bulkCards":
      return isBulkCardsUndoUsable(data, payload as BulkCardsUndoPayload);
    case "reviewBulkMove":
      return isReviewBulkMoveUndoUsable(data, payload as ReviewBulkMoveUndoPayload);
    case "shoppingExtra":
      return isShoppingExtraUndoUsable(data, payload as ShoppingExtraUndoPayload);
    case "bulkPantry":
      return isBulkPantryUndoUsable(data, payload as BulkPantryUndoPayload, now);
    case "pantryMerge":
      return isPantryMergeUndoUsable(data, payload as PantryMergeUndoPayload);
    case "cardMerge":
      return isCardMergeUndoUsable(data, payload as CardMergeUndoPayload);
    case "pantryWeekPlan":
      return isPantryWeekPlanUndoUsable(data, payload as PantryWeekPlanUndoPayload);
    case "shoppingOrder":
      return isShoppingOrderChangeUsable(data, (payload as ShoppingOrderUndoPayload).change);
    case "itemHistoryRestore":
      return isItemHistoryRestoreChangeUsable(data, (payload as ItemHistoryRestoreUndoPayload).change);
  }
}
