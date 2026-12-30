import { z } from "zod";
import { addDays } from "./dates";
import { buildShoppingList, type RestockState, type ShoppingItem } from "./pantry";
import type { ShoppingExtrasState } from "./shopping-extras";
import { isItemActive } from "./stack";
import type { Item } from "./types";

export const SHOPPING_STATE_STORAGE_KEY = "daystack:shopping-state:v1";
export const SHOPPING_NEXT_WEEK_DAYS = 7;
export const SHOPPING_ROW_LIMIT = 500;

export interface ShoppingRowMemory {
  /** Item quantity when the row was marked, so a later stock change clears the mark. */
  quantity: number;
  /** Item expiry when the row was marked. */
  expiresAt: string | null;
  /** Set when Got it removed the row while the item stays the same. */
  gotAt?: string;
  /** Set when Not found marked the row; the row stays in the list. */
  notFoundAt?: string;
  /** ISO time when a row moved to a later week comes back. */
  laterUntil?: string;
  /** Set after Add to Pantry kept the row hidden with the new stock snapshot. */
  pantryAddedAt?: string;
  /** Set when Not now dismissed the Pantry add offer. */
  pantryOfferDismissedAt?: string;
}

export interface ShoppingState {
  rows: Record<string, ShoppingRowMemory>;
}

export interface ShoppingUndoToken {
  itemId: string;
  previous: ShoppingRowMemory | null;
}

/** True when two remembered row marks carry the same values. */
export function shoppingRowsEqual(
  left: ShoppingRowMemory | null | undefined,
  right: ShoppingRowMemory | null | undefined,
): boolean {
  const a = left ?? null;
  const b = right ?? null;
  if (!a || !b) return a === b;
  return (
    a.quantity === b.quantity &&
    (a.expiresAt ?? null) === (b.expiresAt ?? null) &&
    (a.gotAt ?? null) === (b.gotAt ?? null) &&
    (a.notFoundAt ?? null) === (b.notFoundAt ?? null) &&
    (a.laterUntil ?? null) === (b.laterUntil ?? null) &&
    (a.pantryAddedAt ?? null) === (b.pantryAddedAt ?? null) &&
    (a.pantryOfferDismissedAt ?? null) === (b.pantryOfferDismissedAt ?? null)
  );
}

export interface ShoppingStateChange {
  state: ShoppingState;
  undo: ShoppingUndoToken | null;
}

export interface ShoppingMoveChange extends ShoppingStateChange {
  until: string | null;
}

export interface PantryOffer {
  itemId: string;
  title: string;
  quantity: number;
  unit: string | null;
  quantityBefore: number;
  quantityAfter: number;
}

export interface ShoppingView {
  list: ShoppingItem[];
  state: ShoppingState;
  /** Got it rows that still offer a Pantry add for their matching item. */
  offers: ShoppingItem[];
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

export const shoppingRowSchema = z.object({
  quantity: z.number().finite().min(0).max(999),
  expiresAt: isoString.nullable(),
  gotAt: isoString.optional(),
  notFoundAt: isoString.optional(),
  laterUntil: isoString.optional(),
  pantryAddedAt: isoString.optional(),
  pantryOfferDismissedAt: isoString.optional(),
});

export const shoppingStateBackupSchema = z.object({
  rows: z.record(z.string().min(1), shoppingRowSchema),
});

const shoppingFileSchema = z.object({
  version: z.literal(1),
  ...shoppingStateBackupSchema.shape,
});

export function emptyShoppingState(): ShoppingState {
  return { rows: {} };
}

function isoOrNull(value: string | null): string | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function normalizeRow(row: ShoppingRowMemory): ShoppingRowMemory | null {
  if (!row.gotAt && !row.notFoundAt && !row.laterUntil) return null;
  const next: ShoppingRowMemory = {
    quantity: Math.min(999, Math.max(0, Math.round(row.quantity * 100) / 100)),
    expiresAt: isoOrNull(row.expiresAt),
  };
  const gotAt = row.gotAt ? isoOrNull(row.gotAt) : null;
  const notFoundAt = row.notFoundAt ? isoOrNull(row.notFoundAt) : null;
  const laterUntil = row.laterUntil ? isoOrNull(row.laterUntil) : null;
  const pantryAddedAt = row.pantryAddedAt ? isoOrNull(row.pantryAddedAt) : null;
  const pantryOfferDismissedAt = row.pantryOfferDismissedAt ? isoOrNull(row.pantryOfferDismissedAt) : null;
  if (row.gotAt && !gotAt) return null;
  if (row.notFoundAt && !notFoundAt) return null;
  if (row.laterUntil && !laterUntil) return null;
  if (row.pantryAddedAt && !pantryAddedAt) return null;
  if (row.pantryOfferDismissedAt && !pantryOfferDismissedAt) return null;
  if (gotAt) next.gotAt = gotAt;
  if (notFoundAt) next.notFoundAt = notFoundAt;
  if (laterUntil) next.laterUntil = laterUntil;
  if (pantryAddedAt) next.pantryAddedAt = pantryAddedAt;
  if (pantryOfferDismissedAt) next.pantryOfferDismissedAt = pantryOfferDismissedAt;
  return next;
}

export function normalizeShoppingState(state: ShoppingState): ShoppingState {
  const rows: Record<string, ShoppingRowMemory> = {};
  let count = 0;
  for (const [itemId, row] of Object.entries(state.rows)) {
    if (!itemId || count >= SHOPPING_ROW_LIMIT) continue;
    const normalized = normalizeRow(row);
    if (!normalized) continue;
    rows[itemId] = normalized;
    count += 1;
  }
  return { rows };
}

export function parseShoppingState(raw: string | null): ShoppingState {
  if (!raw) return emptyShoppingState();
  try {
    const parsed = shoppingFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return emptyShoppingState();
    return normalizeShoppingState({ rows: parsed.data.rows });
  } catch {
    return emptyShoppingState();
  }
}

export function serializeShoppingState(state: ShoppingState): string {
  return JSON.stringify({ version: 1, ...normalizeShoppingState(state) });
}

function snapshotOf(item: Item): { quantity: number; expiresAt: string | null } {
  return { quantity: item.quantity, expiresAt: item.expiresAt ?? null };
}

function snapshotMatches(memory: ShoppingRowMemory, item: Item): boolean {
  return memory.quantity === item.quantity && (memory.expiresAt ?? null) === (item.expiresAt ?? null);
}

function cleanQuantity(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(999, Math.round(value * 100) / 100);
}

/**
 * Builds the shopping list with local Got it and Not found marks. A mark only
 * applies while the Pantry item's quantity and expiry stay the same. Got it
 * hides the row; Not found keeps it and marks it; a row moved to next week is
 * hidden until its return time and then comes back fresh.
 */
export function buildShoppingRows(
  items: Item[],
  now: Date,
  restock: RestockState,
  state: ShoppingState,
  extras: ShoppingExtrasState = { extras: [] },
): ShoppingView {
  const base = buildShoppingList(items, now, restock);
  const byId = new Map(items.map((item) => [item.id, item]));
  const baseNormal = new Map(
    base.filter((entry) => entry.group !== "restock").map((entry) => [entry.key, entry]),
  );
  const baseIds = new Set(baseNormal.keys());
  const rows: Record<string, ShoppingRowMemory> = {};
  const offers: ShoppingItem[] = [];
  const nowMs = now.getTime();
  for (const [itemId, memory] of Object.entries(state.rows)) {
    const item = byId.get(itemId);
    if (!item || item.category !== "Food" || !isItemActive(item, now) || !baseIds.has(itemId)) continue;
    if (!snapshotMatches(memory, item)) continue;
    if (memory.gotAt) {
      rows[itemId] = memory;
      const baseEntry = baseNormal.get(itemId);
      if (baseEntry && !memory.pantryAddedAt && !memory.pantryOfferDismissedAt) offers.push(baseEntry);
      continue;
    }
    const laterMs = memory.laterUntil ? new Date(memory.laterUntil).getTime() : null;
    if (laterMs !== null) {
      if (laterMs > nowMs) rows[itemId] = memory;
      continue;
    }
    if (memory.notFoundAt) rows[itemId] = memory;
  }

  const list: ShoppingItem[] = [];
  for (const entry of base) {
    if (entry.group === "restock") {
      list.push(entry);
      continue;
    }
    const memory = rows[entry.key];
    if (memory?.gotAt) continue;
    if (memory?.laterUntil && new Date(memory.laterUntil).getTime() > nowMs) continue;
    list.push(memory?.notFoundAt ? { ...entry, notFound: true } : entry);
  }
  for (const extra of extras.extras) {
    list.push({
      key: `extra:${extra.id}`,
      title: extra.title,
      quantity: extra.quantity,
      unit: extra.unit,
      group: "manual",
      reasons: ["Added by you"],
      extraId: extra.id,
    });
  }
  return { list, state: { rows }, offers };
}

function markedState(
  state: ShoppingState,
  item: Item,
  row: ShoppingRowMemory | null,
  now: Date,
): ShoppingStateChange {
  if (!row || item.category !== "Food" || !isItemActive(item, now)) {
    return { state, undo: null };
  }
  const previous = state.rows[item.id] ?? null;
  return {
    state: normalizeShoppingState({ rows: { ...state.rows, [item.id]: row } }),
    undo: { itemId: item.id, previous },
  };
}

/** Got it: removes a normal row while the item's stock and expiry stay the same. */
export function markShoppingGot(state: ShoppingState, item: Item, now: Date): ShoppingStateChange {
  return markedState(
    state,
    item,
    { ...snapshotOf(item), gotAt: now.toISOString() },
    now,
  );
}

/** Not found: keeps the row and marks it; an existing mark keeps the same state. */
export function markShoppingNotFound(state: ShoppingState, item: Item, now: Date): ShoppingStateChange {
  const existing = state.rows[item.id];
  if (
    existing?.notFoundAt &&
    snapshotMatches(existing, item) &&
    !existing.gotAt &&
    !existing.laterUntil
  ) {
    return { state, undo: null };
  }
  return markedState(
    state,
    item,
    { ...snapshotOf(item), notFoundAt: now.toISOString() },
    now,
  );
}

/** Clears a Not found mark without changing the Pantry item. */
export function clearShoppingNotFound(
  state: ShoppingState,
  item: Pick<Item, "id">,
): ShoppingStateChange {
  const previous = state.rows[item.id] ?? null;
  if (!previous) return { state, undo: null };
  const rows = { ...state.rows };
  delete rows[item.id];
  return { state: normalizeShoppingState({ rows }), undo: { itemId: item.id, previous } };
}

/**
 * Moves a marked shopping row to next week: hides it for seven days and keeps
 * the Not found mark and snapshot, so changing the item clears the move. At
 * the return time the row comes back fresh.
 */
export function moveShoppingToNextWeek(
  state: ShoppingState,
  item: Item,
  now: Date,
): ShoppingMoveChange {
  if (item.category !== "Food" || !isItemActive(item, now)) {
    return { state, undo: null, until: null };
  }
  const previous = state.rows[item.id] ?? null;
  const until = addDays(now, SHOPPING_NEXT_WEEK_DAYS).toISOString();
  const row: ShoppingRowMemory = {
    ...snapshotOf(item),
    notFoundAt: previous?.notFoundAt ?? now.toISOString(),
    laterUntil: until,
  };
  return {
    state: normalizeShoppingState({ rows: { ...state.rows, [item.id]: row } }),
    undo: { itemId: item.id, previous },
    until,
  };
}

/** Puts one row's mark back as it was before Got it, Not found, or Move. */
export function undoShoppingChange(state: ShoppingState, token: ShoppingUndoToken): ShoppingState {
  const current = state.rows[token.itemId];
  const previous = token.previous;
  if (!current && previous === null) return state;
  const rows = { ...state.rows };
  if (previous === null) delete rows[token.itemId];
  else rows[token.itemId] = previous;
  return normalizeShoppingState({ rows });
}

/**
 * A Pantry add offer for a normal shopping row whose matching Pantry item is
 * active. Restock rows, missing items, and done items get no offer.
 */
export function buildPantryOffer(
  entry: ShoppingItem,
  items: Item[],
  now: Date = new Date(),
): PantryOffer | null {
  if (entry.group === "restock" || entry.group === "manual") return null;
  const item = items.find((candidate) => candidate.id === entry.key);
  if (!item || item.category !== "Food" || !isItemActive(item, now)) return null;
  const quantity = cleanQuantity(entry.quantity);
  if (quantity === null) return null;
  return {
    itemId: item.id,
    title: item.title,
    quantity,
    unit: entry.unit ?? item.unit ?? null,
    quantityBefore: item.quantity,
    quantityAfter: Math.min(999, Math.round((item.quantity + quantity) * 100) / 100),
  };
}

/**
 * After Add to Pantry, keeps the Got it row hidden by matching the new stock
 * snapshot and marks the offer handled, so reload keeps both choices.
 */
export function keepShoppingGotAfterPantryAdd(
  state: ShoppingState,
  before: Item,
  after: Item,
  now: Date = new Date(),
): ShoppingState {
  const existing = state.rows[before.id];
  if (!existing?.gotAt || !snapshotMatches(existing, before)) return state;
  const row: ShoppingRowMemory = {
    ...snapshotOf(after),
    gotAt: existing.gotAt,
    pantryAddedAt: now.toISOString(),
  };
  return normalizeShoppingState({ rows: { ...state.rows, [after.id]: row } });
}

/** Got it after adding stock from a shopping trip: keeps the row hidden without an offer. */
export function markShoppingGotAsPantryAdd(
  state: ShoppingState,
  item: Item,
  now: Date,
): ShoppingStateChange {
  const change = markShoppingGot(state, item, now);
  if (!change.undo) return change;
  const row = change.state.rows[item.id];
  if (!row?.gotAt) return change;
  return {
    state: normalizeShoppingState({
      rows: {
        ...change.state.rows,
        [item.id]: { ...row, pantryAddedAt: now.toISOString() },
      },
    }),
    undo: change.undo,
  };
}

/** Not now on a Pantry add offer: keeps the Got it row hidden without an offer. */
export function dismissShoppingOffer(
  state: ShoppingState,
  item: Item,
  now: Date = new Date(),
): ShoppingState {
  const existing = state.rows[item.id];
  if (
    !existing?.gotAt ||
    existing.pantryAddedAt ||
    existing.pantryOfferDismissedAt ||
    !snapshotMatches(existing, item)
  ) {
    return state;
  }
  const row: ShoppingRowMemory = { ...existing, pantryOfferDismissedAt: now.toISOString() };
  return normalizeShoppingState({ rows: { ...state.rows, [item.id]: row } });
}

/** Adds a bought shopping amount to a Pantry item, capped at 999. */
export function addShoppingQuantityToItem(item: Item, quantity: number): Item | null {
  if (item.category !== "Food" || item.status === "done") return null;
  const added = cleanQuantity(quantity);
  if (added === null) return null;
  return {
    ...item,
    quantity: Math.min(999, Math.round((item.quantity + added) * 100) / 100),
  };
}
