import { z } from "zod";
import { keptUndoExpiresAt } from "./kept-undo";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import { createKeptUndoStore, type KeptUndoStore } from "./kept-undo-store";
import { restockPurchaseSchema, type RestockPurchase } from "./pantry";
import type { RestockCompleted } from "./pantry-actions";
import {
  shoppingRowSchema,
  type ShoppingRowMemory,
  type ShoppingUndoToken,
} from "./shopping";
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

/** Records kept action copies from Pantry domain hooks. */
export interface PantryKeptUndoRecorder {
  recordDeletedItem(payload: DeletedItemUndoPayload): boolean;
  recordRestock(payload: RestockUndoPayload, title: string): boolean;
  recordShoppingRow(payload: ShoppingRowUndoInput, title: string): boolean;
}
