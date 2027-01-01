import { z } from "zod";
import { keptUndoExpiresAt } from "./kept-undo";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import { createKeptUndoStore, type KeptUndoStore } from "./kept-undo-store";
import { restockPurchaseSchema, type RestockPurchase } from "./pantry";
import type { PantryAddUndoToken, RestockCompleted } from "./pantry-actions";
import type { BulkPantryChange } from "./pantry-bulk";
import type { CardMergeChange } from "./card-merge";
import type { PantryMergeChange } from "./pantry-merge";
import {
  normalizePantryWeekPlan,
  weekPlanChangeCounts,
  type PantryWeekPlanChange,
} from "./pantry-week-plan";
import {
  normalizeShoppingAssignments,
  normalizeShoppingOrder,
  normalizeShoppingSections,
  type ShoppingOrderChange,
} from "./shopping-order";
import { itemHistoryEntrySchema, type ItemHistoryEntry } from "./item-history";
import type { ItemHistoryRestoreChange } from "./item-history-restore";
import {
  shoppingRowSchema,
  type ShoppingRowMemory,
  type ShoppingUndoToken,
} from "./shopping";
import { shoppingExtraSchema, type ManualShoppingExtra } from "./shopping-extras";
import { itemSchema } from "./storage";
import type { Item } from "./types";

export interface KeptActionRecord<T> {
  savedAt: string;
  title: string;
  payload: T;
}

export interface KeptActionUndoInfo {
  savedAt: string;
  expiresAt: number;
  title: string;
}

export function keptActionUndoInfo(record: KeptActionRecord<unknown>): KeptActionUndoInfo {
  return {
    savedAt: record.savedAt,
    expiresAt: keptUndoExpiresAt(record.savedAt),
    title: record.title,
  };
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const actionFileSchema = z.object({
  version: z.literal(1),
  savedAt: isoString,
  title: z.string().min(1).max(200),
  payload: z.unknown(),
});

function createActionUndoStore<T>(
  key: string,
  parsePayload: (value: unknown) => T | null,
): KeptUndoStore<KeptActionRecord<T>> {
  return createKeptUndoStore<
    KeptActionRecord<T>,
    { version: 1; savedAt: string; title: string; payload: T }
  >({
    key,
    parseFile(value) {
      const parsed = actionFileSchema.safeParse(value);
      if (!parsed.success) return null;
      const payload = parsePayload(parsed.data.payload);
      if (!payload) return null;
      return {
        version: 1,
        savedAt: new Date(parsed.data.savedAt).toISOString(),
        title: parsed.data.title,
        payload,
      };
    },
    savedAtOf: (record) => record.savedAt,
    fromFile: (file) => ({ savedAt: file.savedAt, title: file.title, payload: file.payload }),
    toFile: (record) => ({
      version: 1,
      savedAt: new Date(record.savedAt).toISOString(),
      title: record.title,
      payload: record.payload,
    }),
  });
}

/* ---------- Deleted Pantry item ---------- */

export const DELETED_ITEM_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.deletedItem;

export interface DeletedItemUndoPayload {
  item: Item;
  index: number;
  historyEntryId: string | null;
  restockPurchases: RestockPurchase[];
}

const deletedItemPayloadSchema = z.object({
  item: itemSchema,
  index: z.number().int().min(0),
  historyEntryId: z.string().min(1).nullable(),
  restockPurchases: z.array(restockPurchaseSchema).max(100).default([]),
});

export const deletedItemUndoStore = createActionUndoStore<DeletedItemUndoPayload>(
  DELETED_ITEM_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = deletedItemPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    return {
      item: parsed.data.item as Item,
      index: parsed.data.index,
      historyEntryId: parsed.data.historyEntryId,
      restockPurchases: parsed.data.restockPurchases as RestockPurchase[],
    };
  },
);

export function createDeletedItemUndoRecord(
  payload: DeletedItemUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<DeletedItemUndoPayload> {
  return { savedAt: now.toISOString(), title: payload.item.title, payload };
}

/* ---------- Restock change ---------- */

export const RESTOCK_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.restock;

export type RestockUndoPayload =
  | { kind: "buy"; purchaseId: string; itemId: string }
  | { kind: "complete"; completed: RestockCompleted };

/** Returns the Pantry item a restock Undo copy belongs to. */
export function restockUndoTargetItemId(payload: RestockUndoPayload): string {
  return payload.kind === "buy" ? payload.itemId : payload.completed.purchase.itemId;
}

const restockCompletedSchema = z.object({
  purchase: restockPurchaseSchema,
  title: z.string().min(1).max(200),
  unit: z.string().nullable(),
  quantityAdded: z.number().finite(),
  quantityBefore: z.number().finite(),
  quantityAfter: z.number().finite(),
  expiresAt: isoString.nullable(),
  previousExpiresAt: isoString.nullable(),
  historyEntryId: z.string().min(1),
});

const restockPayloadSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("buy"),
    purchaseId: z.string().min(1, "Missing purchase id"),
    itemId: z.string().min(1, "Missing item id"),
  }),
  z.object({ kind: z.literal("complete"), completed: restockCompletedSchema }),
]);

export const restockUndoStore = createActionUndoStore<RestockUndoPayload>(
  RESTOCK_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = restockPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    return parsed.data as RestockUndoPayload;
  },
);

export function createRestockUndoRecord(
  payload: RestockUndoPayload,
  title: string,
  now: Date = new Date(),
): KeptActionRecord<RestockUndoPayload> {
  return { savedAt: now.toISOString(), title, payload };
}

/* ---------- Shopping row change ---------- */

export const SHOPPING_ROW_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.shoppingRow;

export type ShoppingRowUndoKind = "got" | "not-found" | "clear-not-found" | "move-next-week";

export interface ShoppingRowAfterSnapshot {
  /** Row memory right after the change, or null when the row was cleared. */
  row: ShoppingRowMemory | null;
  itemQuantity: number;
  itemExpiresAt: string | null;
}

export interface ShoppingRowUndoPayload {
  kind: ShoppingRowUndoKind;
  token: ShoppingUndoToken;
  /** The state just after the change; Undo applies only while it still matches. */
  after: ShoppingRowAfterSnapshot;
}

const shoppingRowPayloadSchema = z.object({
  kind: z.enum(["got", "not-found", "clear-not-found", "move-next-week"]),
  token: z.object({
    itemId: z.string().min(1),
    previous: shoppingRowSchema.nullable(),
  }),
  after: z.object({
    row: shoppingRowSchema.nullable(),
    itemQuantity: z.number().finite().min(0).max(999),
    itemExpiresAt: isoString.nullable(),
  }),
});

export const shoppingRowUndoStore = createActionUndoStore<ShoppingRowUndoPayload>(
  SHOPPING_ROW_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = shoppingRowPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    return {
      kind: parsed.data.kind,
      token: {
        itemId: parsed.data.token.itemId,
        previous: parsed.data.token.previous as ShoppingUndoToken["previous"],
      },
      after: {
        row: parsed.data.after.row as ShoppingRowMemory | null,
        itemQuantity: parsed.data.after.itemQuantity,
        itemExpiresAt: parsed.data.after.itemExpiresAt,
      },
    };
  },
);

export function createShoppingRowUndoRecord(
  payload: ShoppingRowUndoPayload,
  title: string,
  now: Date = new Date(),
): KeptActionRecord<ShoppingRowUndoPayload> {
  return { savedAt: now.toISOString(), title, payload };
}

/** Records kept action copies from Pantry domain hooks. */
export type ShoppingRowUndoInput = Omit<ShoppingRowUndoPayload, "after">;

/* ---------- Card edit ---------- */

export const CARD_EDIT_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.cardEdit;

export interface CardEditUndoPayload {
  itemId: string;
  previous: Item;
  /** Snapshot right after the edit, so Undo refuses after a newer change. */
  after: Item;
  historyEntryIds: string[];
}

const cardEditPayloadSchema = z.object({
  itemId: z.string().min(1),
  previous: itemSchema,
  after: itemSchema,
  historyEntryIds: z.array(z.string().min(1)).max(100).default([]),
});

export const cardEditUndoStore = createActionUndoStore<CardEditUndoPayload>(
  CARD_EDIT_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = cardEditPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    if (parsed.data.previous.id !== parsed.data.itemId) return null;
    if (parsed.data.after.id !== parsed.data.itemId) return null;
    return {
      itemId: parsed.data.itemId,
      previous: parsed.data.previous as Item,
      after: parsed.data.after as Item,
      historyEntryIds: parsed.data.historyEntryIds,
    };
  },
);

export function createCardEditUndoRecord(
  payload: CardEditUndoPayload,
  title: string,
  now: Date = new Date(),
): KeptActionRecord<CardEditUndoPayload> {
  return { savedAt: now.toISOString(), title, payload };
}

/* ---------- Repeat change ---------- */

export const REPEAT_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.repeat;

export type RepeatUndoKind = "pause" | "resume" | "skip" | "cycle" | "pause-until";

export interface RepeatUndoPayload {
  kind: RepeatUndoKind;
  previous: Item;
  /** Snapshot right after the repeat change, so Undo refuses after a newer change. */
  after: Item;
  historyEntryIds: string[];
}

const repeatPayloadSchema = z.object({
  kind: z.enum(["pause", "resume", "skip", "cycle", "pause-until"]),
  previous: itemSchema,
  after: itemSchema,
  historyEntryIds: z.array(z.string().min(1)).max(100).default([]),
});

export const repeatUndoStore = createActionUndoStore<RepeatUndoPayload>(
  REPEAT_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = repeatPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    if (parsed.data.previous.id !== parsed.data.after.id) return null;
    return {
      kind: parsed.data.kind,
      previous: parsed.data.previous as Item,
      after: parsed.data.after as Item,
      historyEntryIds: parsed.data.historyEntryIds,
    };
  },
);

export function createRepeatUndoRecord(
  payload: RepeatUndoPayload,
  title: string,
  now: Date = new Date(),
): KeptActionRecord<RepeatUndoPayload> {
  return { savedAt: now.toISOString(), title, payload };
}

/* ---------- Card complete ---------- */

export const CARD_COMPLETE_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.cardComplete;

export interface CardCompleteUndoPayload {
  /** The completed card, exactly as it was saved. */
  completedItem: Item;
  /** The spawned repeat card, exactly as it was saved, or null. */
  spawnedItem: Item | null;
  historyEntryId: string | null;
  spawnedHistoryEntryId: string | null;
}

const cardCompletePayloadSchema = z.object({
  completedItem: itemSchema,
  spawnedItem: itemSchema.nullable(),
  historyEntryId: z.string().min(1).nullable(),
  spawnedHistoryEntryId: z.string().min(1).nullable(),
});

export const cardCompleteUndoStore = createActionUndoStore<CardCompleteUndoPayload>(
  CARD_COMPLETE_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = cardCompletePayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    if (parsed.data.spawnedItem && parsed.data.spawnedItem.id === parsed.data.completedItem.id) {
      return null;
    }
    return {
      completedItem: parsed.data.completedItem as Item,
      spawnedItem: parsed.data.spawnedItem as Item | null,
      historyEntryId: parsed.data.historyEntryId,
      spawnedHistoryEntryId: parsed.data.spawnedHistoryEntryId,
    };
  },
);

export function createCardCompleteUndoRecord(
  payload: CardCompleteUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<CardCompleteUndoPayload> {
  return { savedAt: now.toISOString(), title: payload.completedItem.title, payload };
}

/* ---------- Card split ---------- */

export const CARD_SPLIT_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.cardSplit;

export interface CardSplitUndoPayload {
  originalId: string;
  firstStepId: string;
  previousEffort: number;
  historyEntryId: string | null;
  originalAfter: Item;
  firstStep: Item;
}

const cardSplitPayloadSchema = z.object({
  originalId: z.string().min(1),
  firstStepId: z.string().min(1),
  previousEffort: z.number().finite(),
  historyEntryId: z.string().min(1).nullable(),
  originalAfter: itemSchema,
  firstStep: itemSchema,
});

export const cardSplitUndoStore = createActionUndoStore<CardSplitUndoPayload>(
  CARD_SPLIT_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = cardSplitPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    if (parsed.data.originalAfter.id !== parsed.data.originalId) return null;
    if (parsed.data.firstStep.id !== parsed.data.firstStepId) return null;
    if (parsed.data.firstStep.firstStepOf !== parsed.data.originalId) return null;
    return {
      originalId: parsed.data.originalId,
      firstStepId: parsed.data.firstStepId,
      previousEffort: parsed.data.previousEffort,
      historyEntryId: parsed.data.historyEntryId,
      originalAfter: parsed.data.originalAfter as Item,
      firstStep: parsed.data.firstStep as Item,
    };
  },
);

export function createCardSplitUndoRecord(
  payload: CardSplitUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<CardSplitUndoPayload> {
  return { savedAt: now.toISOString(), title: payload.originalAfter.title, payload };
}

/* ---------- Card snooze or wake ---------- */

export const CARD_SNOOZE_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.cardSnooze;

export type CardSnoozeUndoKind = "snooze" | "wake";

export interface CardSnoozeUndoPayload {
  kind: CardSnoozeUndoKind;
  itemId: string;
  /** The card before the change, including its status and snooze time. */
  previous: Item;
  /** Snapshot right after the change, so Undo refuses after any newer change. */
  after: Item;
}

const cardSnoozePayloadSchema = z.object({
  kind: z.enum(["snooze", "wake"]),
  itemId: z.string().min(1),
  previous: itemSchema,
  after: itemSchema,
});

export const cardSnoozeUndoStore = createActionUndoStore<CardSnoozeUndoPayload>(
  CARD_SNOOZE_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = cardSnoozePayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    if (parsed.data.previous.id !== parsed.data.itemId) return null;
    if (parsed.data.after.id !== parsed.data.itemId) return null;
    return {
      kind: parsed.data.kind,
      itemId: parsed.data.itemId,
      previous: parsed.data.previous as Item,
      after: parsed.data.after as Item,
    };
  },
);

export function createCardSnoozeUndoRecord(
  payload: CardSnoozeUndoPayload,
  title: string,
  now: Date = new Date(),
): KeptActionRecord<CardSnoozeUndoPayload> {
  return { savedAt: now.toISOString(), title, payload };
}

/* ---------- Add to Pantry ---------- */

export const PANTRY_ADD_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.pantryAdd;

export type PantryAddUndoPayload = PantryAddUndoToken;

const pantryAddPayloadSchema = z.object({
  itemId: z.string().min(1),
  rowBefore: shoppingRowSchema.nullable(),
  rowAfter: shoppingRowSchema.nullable(),
  quantityBefore: z.number().finite().min(0).max(999),
  quantityAfter: z.number().finite().min(0).max(999),
  expiresAtAfter: isoString.nullable(),
  historyEntryId: z.string().min(1),
  removedPurchases: z.array(restockPurchaseSchema).max(100).default([]),
});

export const pantryAddUndoStore = createActionUndoStore<PantryAddUndoPayload>(
  PANTRY_ADD_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = pantryAddPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    return {
      itemId: parsed.data.itemId,
      rowBefore: parsed.data.rowBefore as ShoppingRowMemory | null,
      rowAfter: parsed.data.rowAfter as ShoppingRowMemory | null,
      quantityBefore: parsed.data.quantityBefore,
      quantityAfter: parsed.data.quantityAfter,
      expiresAtAfter: parsed.data.expiresAtAfter,
      historyEntryId: parsed.data.historyEntryId,
      removedPurchases: parsed.data.removedPurchases as RestockPurchase[],
    };
  },
);

export function createPantryAddUndoRecord(
  payload: PantryAddUndoPayload,
  title: string,
  now: Date = new Date(),
): KeptActionRecord<PantryAddUndoPayload> {
  return { savedAt: now.toISOString(), title, payload };
}

/* ---------- Week review bulk move ---------- */

export const REVIEW_BULK_MOVE_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.reviewBulkMove;

export interface ReviewMoveDateValues {
  dueAt: string | null;
  expiresAt: string | null;
}

export interface ReviewBulkMoveUndoEntry {
  id: string;
  /** Old due and expiry dates to put back. */
  before: ReviewMoveDateValues;
  /** Exact card right after the move, so Undo skips a card changed by hand. */
  after: Item;
}

export interface ReviewBulkMoveUndoPayload {
  entries: ReviewBulkMoveUndoEntry[];
}

const reviewMoveDateValuesSchema = z.object({
  dueAt: isoString.nullable(),
  expiresAt: isoString.nullable(),
});

const reviewBulkMovePayloadSchema = z.object({
  entries: z
    .array(
      z.object({
        id: z.string().min(1),
        before: reviewMoveDateValuesSchema,
        after: itemSchema,
      }),
    )
    .min(1)
    .max(100),
});

export const reviewBulkMoveUndoStore = createActionUndoStore<ReviewBulkMoveUndoPayload>(
  REVIEW_BULK_MOVE_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = reviewBulkMovePayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    const seen = new Set<string>();
    for (const entry of parsed.data.entries) {
      if (seen.has(entry.id)) return null;
      seen.add(entry.id);
      if (entry.after.id !== entry.id) return null;
    }
    return {
      entries: parsed.data.entries.map((entry) => ({
        id: entry.id,
        before: entry.before,
        after: entry.after as Item,
      })),
    };
  },
);

/** Plain words for a bulk Week review move, such as “2 moved cards”. */
export function reviewBulkMoveUndoTitle(payload: ReviewBulkMoveUndoPayload): string {
  const count = payload.entries.length;
  return `${count} moved ${count === 1 ? "card" : "cards"}`;
}

export function createReviewBulkMoveUndoRecord(
  payload: ReviewBulkMoveUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<ReviewBulkMoveUndoPayload> {
  return { savedAt: now.toISOString(), title: reviewBulkMoveUndoTitle(payload), payload };
}

/* ---------- Bulk card close or snooze ---------- */

export const BULK_CARDS_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.bulkCards;

export interface BulkCloseUndoEntry {
  completedItem: Item;
  spawnedItem: Item | null;
  historyEntryId: string | null;
  spawnedHistoryEntryId: string | null;
}

export interface BulkSnoozeUndoEntry {
  before: Item;
  after: Item;
}

export interface BulkDeleteUndoEntry {
  item: Item;
  index: number;
  historyEntryId: string | null;
  restockPurchases: RestockPurchase[];
}

export type BulkCardsUndoPayload =
  | { kind: "close"; entries: BulkCloseUndoEntry[] }
  | { kind: "snooze"; entries: BulkSnoozeUndoEntry[] }
  | { kind: "delete"; entries: BulkDeleteUndoEntry[] };

const bulkCloseEntrySchema = z.object({
  completedItem: itemSchema,
  spawnedItem: itemSchema.nullable(),
  historyEntryId: z.string().min(1).nullable(),
  spawnedHistoryEntryId: z.string().min(1).nullable(),
});

const bulkSnoozeEntrySchema = z.object({
  before: itemSchema,
  after: itemSchema,
});

const bulkDeleteEntrySchema = z.object({
  item: itemSchema,
  index: z.number().int().min(0),
  historyEntryId: z.string().min(1).nullable(),
  restockPurchases: z.array(restockPurchaseSchema).max(100).default([]),
});

const bulkCardsPayloadSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("close"),
    entries: z.array(bulkCloseEntrySchema).min(1).max(100),
  }),
  z.object({
    kind: z.literal("snooze"),
    entries: z.array(bulkSnoozeEntrySchema).min(1).max(100),
  }),
  z.object({
    kind: z.literal("delete"),
    entries: z.array(bulkDeleteEntrySchema).min(1).max(100),
  }),
]);

export const bulkCardsUndoStore = createActionUndoStore<BulkCardsUndoPayload>(
  BULK_CARDS_UNDO_STORAGE_KEY,
  (value) => {
    const parsed = bulkCardsPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    if (parsed.data.kind === "close") {
      const seen = new Set<string>();
      for (const entry of parsed.data.entries) {
        if (seen.has(entry.completedItem.id)) return null;
        seen.add(entry.completedItem.id);
        if (entry.spawnedItem && entry.spawnedItem.id === entry.completedItem.id) return null;
      }
      return {
        kind: "close",
        entries: parsed.data.entries.map((entry) => ({
          completedItem: entry.completedItem as Item,
          spawnedItem: entry.spawnedItem as Item | null,
          historyEntryId: entry.historyEntryId,
          spawnedHistoryEntryId: entry.spawnedHistoryEntryId,
        })),
      };
    }
    if (parsed.data.kind === "delete") {
      const seen = new Set<string>();
      for (const entry of parsed.data.entries) {
        if (seen.has(entry.item.id)) return null;
        seen.add(entry.item.id);
      }
      return {
        kind: "delete",
        entries: parsed.data.entries.map((entry) => ({
          item: entry.item as Item,
          index: entry.index,
          historyEntryId: entry.historyEntryId,
          restockPurchases: entry.restockPurchases as RestockPurchase[],
        })),
      };
    }
    const seen = new Set<string>();
    for (const entry of parsed.data.entries) {
      if (entry.before.id !== entry.after.id) return null;
      if (seen.has(entry.after.id)) return null;
      seen.add(entry.after.id);
    }
    return {
      kind: "snooze",
      entries: parsed.data.entries.map((entry) => ({
        before: entry.before as Item,
        after: entry.after as Item,
      })),
    };
  },
);

/** Plain words for a bulk kept copy, such as “2 closed cards”. */
export function bulkCardsUndoTitle(payload: BulkCardsUndoPayload): string {
  const count = payload.entries.length;
  if (payload.kind === "close") {
    return `${count} closed ${count === 1 ? "card" : "cards"}`;
  }
  if (payload.kind === "delete") {
    return `${count} deleted ${count === 1 ? "card" : "cards"}`;
  }
  return `${count} snoozed ${count === 1 ? "card" : "cards"}`;
}

export function createBulkCardsUndoRecord(
  payload: BulkCardsUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<BulkCardsUndoPayload> {
  return { savedAt: now.toISOString(), title: bulkCardsUndoTitle(payload), payload };
}

/** Shared toast copy for undo and refusal of one bulk kept copy. */
export function bulkCardsUndoFailureTitle(kind?: "close" | "snooze" | "move" | "delete"): string {
  return kind ? `Could not undo ${kind}` : "Could not undo bulk change";
}

/* ---------- Manual shopping extra ---------- */

export type ShoppingExtraUndoKind = "add" | "remove";

export interface ShoppingExtraUndoPayload {
  kind: ShoppingExtraUndoKind;
  extra: ManualShoppingExtra;
  index: number;
}

const shoppingExtraPayloadSchema = z.object({
  kind: z.enum(["add", "remove"]),
  extra: shoppingExtraSchema,
  index: z.number().int().min(0).max(999),
});

export const shoppingExtraUndoStore = createActionUndoStore<ShoppingExtraUndoPayload>(
  KEPT_UNDO_KEYS.shoppingExtra,
  (value) => {
    const parsed = shoppingExtraPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    return parsed.data as ShoppingExtraUndoPayload;
  },
);

export function createShoppingExtraUndoRecord(
  payload: ShoppingExtraUndoPayload,
  title: string,
  now: Date = new Date(),
): KeptActionRecord<ShoppingExtraUndoPayload> {
  return { savedAt: now.toISOString(), title, payload };
}

/* ---------- Bulk Pantry edit ---------- */

export type BulkPantrySnapshot = BulkPantryChange["before"];
export type BulkPantryUndoEntry = BulkPantryChange;

export interface BulkPantryUndoPayload {
  entries: BulkPantryUndoEntry[];
}

const bulkPantrySnapshotSchema = z.object({
  quantity: z.number().finite().min(0).max(999),
  expiresAt: isoString.nullable(),
});

const bulkPantryPayloadSchema = z.object({
  entries: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1).max(200),
        before: bulkPantrySnapshotSchema,
        after: bulkPantrySnapshotSchema,
        historyEntryIds: z.array(z.string().min(1).max(120)).max(100).optional(),
        removedPurchases: z.array(restockPurchaseSchema).max(100).optional(),
      }),
    )
    .min(1)
    .max(100),
});

export const bulkPantryUndoStore = createActionUndoStore<BulkPantryUndoPayload>(
  KEPT_UNDO_KEYS.bulkPantry,
  (value) => {
    const parsed = bulkPantryPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    const seen = new Set<string>();
    for (const entry of parsed.data.entries) {
      if (seen.has(entry.id)) return null;
      seen.add(entry.id);
    }
    return { entries: parsed.data.entries as BulkPantryUndoEntry[] };
  },
);

export function bulkPantryUndoTitle(payload: BulkPantryUndoPayload): string {
  const count = payload.entries.length;
  return `Bulk Pantry edit (${count} ${count === 1 ? "item" : "items"})`;
}

export function createBulkPantryUndoRecord(
  payload: BulkPantryUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<BulkPantryUndoPayload> {
  return { savedAt: now.toISOString(), title: bulkPantryUndoTitle(payload), payload };
}

/* ---------- Pantry merge ---------- */

export interface PantryMergeUndoPayload {
  change: PantryMergeChange;
}

const pantryMergeFoldedHistorySchema = z.object({
  id: z.string().min(1).max(120),
  itemId: z.string().min(1),
  itemTitle: z.string().min(1).max(200),
});

const pantryMergeChangeSchema = z.object({
  survivorId: z.string().min(1),
  survivorBefore: itemSchema,
  survivorAfter: itemSchema,
  removed: z
    .array(
      z.object({
        item: itemSchema,
        index: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(99),
  historyEntryIds: z.array(z.string().min(1).max(120)).max(100).default([]),
  foldedHistory: z.array(pantryMergeFoldedHistorySchema).max(500).default([]),
  removedPurchases: z.array(restockPurchaseSchema).max(100).default([]),
});

const pantryMergePayloadSchema = z.object({
  change: pantryMergeChangeSchema,
});

export const pantryMergeUndoStore = createActionUndoStore<PantryMergeUndoPayload>(
  KEPT_UNDO_KEYS.pantryMerge,
  (value) => {
    const parsed = pantryMergePayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    const change = parsed.data.change as PantryMergeChange;
    if (
      change.survivorId !== change.survivorBefore.id ||
      change.survivorId !== change.survivorAfter.id
    ) {
      return null;
    }
    if (change.removed.some((entry) => entry.item.id === change.survivorId)) return null;
    if (new Set(change.removed.map((entry) => entry.item.id)).size !== change.removed.length) {
      return null;
    }
    return { change };
  },
);

export function pantryMergeItemCount(payload: PantryMergeUndoPayload): number {
  return payload.change.removed.length + 1;
}

export function pantryMergeUndoTitle(payload: PantryMergeUndoPayload): string {
  return `Pantry merge (${pantryMergeItemCount(payload)} items)`;
}

export function createPantryMergeUndoRecord(
  payload: PantryMergeUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<PantryMergeUndoPayload> {
  return { savedAt: now.toISOString(), title: pantryMergeUndoTitle(payload), payload };
}

/* ---------- Card merge ---------- */

export const CARD_MERGE_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.cardMerge;

export interface CardMergeUndoPayload {
  change: CardMergeChange;
}

const cardMergeFoldedHistorySchema = z.object({
  id: z.string().min(1).max(120),
  itemId: z.string().min(1),
  itemTitle: z.string().min(1).max(200),
});

const cardMergeRetargetedStepSchema = z.object({
  before: itemSchema,
  after: itemSchema,
});

const cardMergeChangeSchema = z.object({
  survivorId: z.string().min(1),
  survivorBefore: itemSchema,
  survivorAfter: itemSchema,
  removed: z
    .array(
      z.object({
        item: itemSchema,
        index: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(99),
  historyEntryIds: z.array(z.string().min(1).max(120)).max(100).default([]),
  foldedHistory: z.array(cardMergeFoldedHistorySchema).max(500).default([]),
  removedPurchases: z.array(restockPurchaseSchema).max(100).default([]),
  retargetedSteps: z.array(cardMergeRetargetedStepSchema).max(100).default([]),
});

const cardMergePayloadSchema = z.object({
  change: cardMergeChangeSchema,
});

export const cardMergeUndoStore = createActionUndoStore<CardMergeUndoPayload>(
  KEPT_UNDO_KEYS.cardMerge,
  (value) => {
    const parsed = cardMergePayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    const change = parsed.data.change as CardMergeChange;
    if (
      change.survivorId !== change.survivorBefore.id ||
      change.survivorId !== change.survivorAfter.id
    ) {
      return null;
    }
    if (change.removed.some((entry) => entry.item.id === change.survivorId)) return null;
    if (new Set(change.removed.map((entry) => entry.item.id)).size !== change.removed.length) {
      return null;
    }
    return { change };
  },
);

export function cardMergeItemCount(payload: CardMergeUndoPayload): number {
  return payload.change.removed.length + 1;
}

export function cardMergeUndoTitle(payload: CardMergeUndoPayload): string {
  const count = cardMergeItemCount(payload);
  return `Card merge (${count} ${count === 1 ? "card" : "cards"})`;
}

export function createCardMergeUndoRecord(
  payload: CardMergeUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<CardMergeUndoPayload> {
  return { savedAt: now.toISOString(), title: cardMergeUndoTitle(payload), payload };
}

/* ---------- Pantry use-it-up week plan ---------- */

export const PANTRY_WEEK_PLAN_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.pantryWeekPlan;

export interface PantryWeekPlanUndoPayload {
  change: PantryWeekPlanChange;
}

const weekPlanServingsSchema = z.record(z.string().max(10), z.number().finite());

const weekPlanFileSchema = z.object({
  version: z.literal(1),
  startKey: z.string().max(10),
  days: z.record(z.string().max(10), z.array(z.string().min(1).max(120)).max(50)),
  servings: weekPlanServingsSchema.optional(),
  addedExtras: z.array(z.string().min(1).max(120)).max(50).optional(),
  nextWeek: z
    .object({
      startKey: z.string().max(10),
      days: z.record(z.string().max(10), z.array(z.string().min(1).max(120)).max(50)),
      servings: weekPlanServingsSchema.optional(),
      addedExtras: z.array(z.string().min(1).max(120)).max(50).optional(),
    })
    .optional(),
});

const pantryWeekPlanChangeSchema = z.object({
  planBefore: weekPlanFileSchema,
  planAfter: weekPlanFileSchema,
  extrasBefore: z.array(shoppingExtraSchema).max(50),
  extrasAfter: z.array(shoppingExtraSchema).max(50),
  addedIngredients: z.array(z.string().min(1).max(80)).max(50).default([]),
  updatedIngredients: z.array(z.string().min(1).max(80)).max(50).default([]),
  removedIngredients: z.array(z.string().min(1).max(80)).max(50).default([]),
  cooked: z.number().int().min(1).max(50).optional(),
  itemsBefore: z.array(itemSchema).max(1000).optional(),
  itemsAfter: z.array(itemSchema).max(1000).optional(),
  historyBefore: z.array(itemHistoryEntrySchema).max(5000).optional(),
  historyAfter: z.array(itemHistoryEntrySchema).max(5000).optional(),
});

const pantryWeekPlanPayloadSchema = z.object({
  change: pantryWeekPlanChangeSchema,
});

export const pantryWeekPlanUndoStore = createActionUndoStore<PantryWeekPlanUndoPayload>(
  KEPT_UNDO_KEYS.pantryWeekPlan,
  (value) => {
    const parsed = pantryWeekPlanPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    const change: PantryWeekPlanChange = {
      planBefore: normalizePantryWeekPlan(parsed.data.change.planBefore),
      planAfter: normalizePantryWeekPlan(parsed.data.change.planAfter),
      extrasBefore: parsed.data.change.extrasBefore as ManualShoppingExtra[],
      extrasAfter: parsed.data.change.extrasAfter as ManualShoppingExtra[],
      addedIngredients: parsed.data.change.addedIngredients,
      updatedIngredients: parsed.data.change.updatedIngredients,
      removedIngredients: parsed.data.change.removedIngredients,
      ...(parsed.data.change.cooked !== undefined
        ? {
            cooked: parsed.data.change.cooked,
            itemsBefore: parsed.data.change.itemsBefore as Item[] | undefined,
            itemsAfter: parsed.data.change.itemsAfter as Item[] | undefined,
            historyBefore: parsed.data.change.historyBefore as ItemHistoryEntry[] | undefined,
            historyAfter: parsed.data.change.historyAfter as ItemHistoryEntry[] | undefined,
          }
        : {}),
    };
    return { change };
  },
);

export function pantryWeekPlanUndoTitle(payload: PantryWeekPlanUndoPayload): string {
  const { rows, extras, cooked } = weekPlanChangeCounts(payload.change);
  const rowText = `${rows} ${rows === 1 ? "row" : "rows"}`;
  const extraText = extras > 0 ? `, ${extras} ${extras === 1 ? "extra" : "extras"}` : "";
  if (cooked) {
    return `Cooked day (${cooked} ${cooked === 1 ? "row" : "rows"}${extraText})`;
  }
  return `Week plan (${rowText}${extraText})`;
}

export function createPantryWeekPlanUndoRecord(
  payload: PantryWeekPlanUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<PantryWeekPlanUndoPayload> {
  return { savedAt: now.toISOString(), title: pantryWeekPlanUndoTitle(payload), payload };
}

/* ---------- Shopping list shop order and sections ---------- */

export const SHOPPING_ORDER_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.shoppingOrder;

export interface ShoppingOrderUndoPayload {
  change: ShoppingOrderChange;
}

const shoppingOrderFileSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean(),
  sections: z.array(z.string()).max(20),
  assignments: z.record(z.string(), z.string()).default({}),
  rowOrder: z.record(z.string(), z.array(z.string())).optional(),
});

const shoppingOrderChangeSchema = z.object({
  before: shoppingOrderFileSchema,
  after: shoppingOrderFileSchema,
});

const shoppingOrderPayloadSchema = z.object({
  change: shoppingOrderChangeSchema,
});

function normalizeOrderFile(value: z.infer<typeof shoppingOrderFileSchema>) {
  return normalizeShoppingOrder({
    version: 1,
    enabled: value.enabled,
    sections: normalizeShoppingSections(value.sections),
    assignments: normalizeShoppingAssignments(value.assignments),
    rowOrder: value.rowOrder,
  });
}

export const shoppingOrderUndoStore = createActionUndoStore<ShoppingOrderUndoPayload>(
  KEPT_UNDO_KEYS.shoppingOrder,
  (value) => {
    const parsed = shoppingOrderPayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    return {
      change: {
        before: normalizeOrderFile(parsed.data.change.before),
        after: normalizeOrderFile(parsed.data.change.after),
      },
    };
  },
);

export function shoppingOrderUndoTitle(): string {
  return "Shop order";
}

export function createShoppingOrderUndoRecord(
  payload: ShoppingOrderUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<ShoppingOrderUndoPayload> {
  return { savedAt: now.toISOString(), title: shoppingOrderUndoTitle(), payload };
}

/* ---------- Restore a Pantry item from item history ---------- */

export const ITEM_HISTORY_RESTORE_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.itemHistoryRestore;

export interface ItemHistoryRestoreUndoPayload {
  change: ItemHistoryRestoreChange;
}

const itemHistoryRestorePayloadSchema = z.object({
  change: z.object({
    entryId: z.string().min(1).max(120),
    entry: itemHistoryEntrySchema,
    before: itemSchema.nullable(),
    after: itemSchema,
    historyEntryId: z.string().min(1).max(120),
  }),
});

export const itemHistoryRestoreUndoStore = createActionUndoStore<ItemHistoryRestoreUndoPayload>(
  KEPT_UNDO_KEYS.itemHistoryRestore,
  (value) => {
    const parsed = itemHistoryRestorePayloadSchema.safeParse(value);
    if (!parsed.success) return null;
    const change = parsed.data.change;
    if (change.before && change.before.id !== change.after.id) return null;
    return {
      change: {
        entryId: change.entryId,
        entry: change.entry as ItemHistoryEntry,
        before: change.before as Item | null,
        after: change.after as Item,
        historyEntryId: change.historyEntryId,
      },
    };
  },
);

export function itemHistoryRestoreUndoTitle(payload: ItemHistoryRestoreUndoPayload): string {
  return payload.change.after.title;
}

export function createItemHistoryRestoreUndoRecord(
  payload: ItemHistoryRestoreUndoPayload,
  now: Date = new Date(),
): KeptActionRecord<ItemHistoryRestoreUndoPayload> {
  return { savedAt: now.toISOString(), title: itemHistoryRestoreUndoTitle(payload), payload };
}

/** Every kept action slot, keyed for typed table-driven record and undo calls. */
export interface PantryKeptActionPayloadMap {
  deletedItem: DeletedItemUndoPayload;
  restock: RestockUndoPayload;
  shoppingRow: ShoppingRowUndoPayload;
  cardEdit: CardEditUndoPayload;
  repeat: RepeatUndoPayload;
  cardComplete: CardCompleteUndoPayload;
  cardSplit: CardSplitUndoPayload;
  cardSnooze: CardSnoozeUndoPayload;
  pantryAdd: PantryAddUndoPayload;
  bulkCards: BulkCardsUndoPayload;
  reviewBulkMove: ReviewBulkMoveUndoPayload;
  shoppingExtra: ShoppingExtraUndoPayload;
  bulkPantry: BulkPantryUndoPayload;
  pantryMerge: PantryMergeUndoPayload;
  cardMerge: CardMergeUndoPayload;
  pantryWeekPlan: PantryWeekPlanUndoPayload;
  shoppingOrder: ShoppingOrderUndoPayload;
  itemHistoryRestore: ItemHistoryRestoreUndoPayload;
}

export type PantryKeptActionId = keyof PantryKeptActionPayloadMap;

/** Inputs written by actions; shopping row snapshots are added from live data. */
export interface PantryKeptActionInputMap
  extends Omit<PantryKeptActionPayloadMap, "shoppingRow"> {
  shoppingRow: ShoppingRowUndoInput;
}

/** Records kept action copies from Pantry domain hooks. */
export interface PantryKeptUndoRecorder {
  /** Generic slot writer; a new undoable action adds one slot table entry. */
  record<K extends PantryKeptActionId>(
    id: K,
    payload: PantryKeptActionInputMap[K],
    title?: string,
  ): boolean;
  /** Removes kept copies that can no longer restore against this Pantry state. */
  pruneStale(data: import("./pantry-actions").PantryDataState): void;
}
