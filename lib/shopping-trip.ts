import { z } from "zod";
import { fromDateInputValue } from "./dates";
import { suggestedRestockExpiry, type ShoppingItem } from "./pantry";
import type { ShoppingTripCompleted, ShoppingTripEntryInput } from "./pantry-actions";

export const SHOPPING_TRIP_STORAGE_KEY = "daystack:shopping-trip:v1";
export const SHOPPING_TRIP_DRAFT_RESET_EVENT = "daystack:shopping-trip-reset";
export const SHOPPING_TRIP_ROW_LIMIT = 500;
export const SHOPPING_TRIP_QUANTITY_MAX = 999;

export interface ShoppingTripStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface ShoppingTripResetTarget {
  localStorage: Pick<ShoppingTripStorage, "removeItem">;
  dispatchEvent(event: Event): boolean;
}

export interface ShoppingTripDraftRow {
  /** Bought amount as typed, so a half-finished edit survives a screen change. */
  quantity: string;
  /** Local yyyy-mm-dd date for the new stock's expiry. */
  newExpiry: string;
}

export interface ShoppingTripDraft {
  active: boolean;
  rows: Record<string, ShoppingTripDraftRow>;
}

export type ShoppingTripDraftField = "quantity" | "newExpiry";

export interface ShoppingTripEvaluation {
  count: number;
  selections: ShoppingTripEntryInput[];
  totalQuantity: number;
  hasInvalidQuantity: boolean;
  hasInvalidExpiry: boolean;
  ready: boolean;
}

export interface ShoppingTripRowDefaults {
  quantity: string;
  newExpiry: string;
}

const draftRowSchema = z.object({
  quantity: z.string().max(16),
  newExpiry: z.string().max(10),
});

const draftFileSchema = z.object({
  version: z.literal(1),
  active: z.boolean(),
  rows: z.record(z.string().min(1).max(200), draftRowSchema),
});

export function emptyShoppingTripDraft(): ShoppingTripDraft {
  return { active: false, rows: {} };
}

/** Short numeric text without trailing zeros, used in inputs and totals. */
export function formatTripQuantity(value: number): string {
  if (!Number.isFinite(value)) return "";
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

/** Default expiry for a newly ticked row: seven days from now. */
export function tripDraftDefaults(entry: Pick<ShoppingItem, "quantity">, now: Date): ShoppingTripRowDefaults {
  return {
    quantity: formatTripQuantity(entry.quantity),
    newExpiry: suggestedRestockExpiry(now),
  };
}

function cleanQuantityInput(value: string): string {
  return value.replace(/[^\d.,]/g, "").replace(",", ".").slice(0, 7);
}

function cleanExpiryInput(value: string): string {
  return value.slice(0, 10);
}

function normalizeDraftRow(row: ShoppingTripDraftRow): ShoppingTripDraftRow {
  return {
    quantity: cleanQuantityInput(row.quantity),
    newExpiry: cleanExpiryInput(row.newExpiry),
  };
}

/** Normalizes a draft: keeps valid row strings and drops empty or bad rows. */
export function normalizeShoppingTripDraft(draft: ShoppingTripDraft): ShoppingTripDraft {
  const rows: Record<string, ShoppingTripDraftRow> = {};
  let count = 0;
  for (const [key, row] of Object.entries(draft.rows)) {
    if (!key || count >= SHOPPING_TRIP_ROW_LIMIT) continue;
    rows[key] = normalizeDraftRow(row);
    count += 1;
  }
  return { active: Boolean(draft.active), rows };
}

/** Parses a stored draft. Returns null when there is no valid saved draft. */
export function parseShoppingTripDraft(raw: string | null): ShoppingTripDraft | null {
  if (!raw) return null;
  try {
    const parsed = draftFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const draft = normalizeShoppingTripDraft({
      active: parsed.data.active,
      rows: parsed.data.rows,
    });
    if (!draft.active && Object.keys(draft.rows).length === 0) return null;
    return draft;
  } catch {
    return null;
  }
}

export function serializeShoppingTripDraft(draft: ShoppingTripDraft): string {
  const normalized = normalizeShoppingTripDraft(draft);
  return JSON.stringify({ version: 1, ...normalized });
}

/** Reads a saved draft and drops a malformed value so it does not stay in storage. */
export function loadStoredShoppingTripDraft(
  storage: Pick<ShoppingTripStorage, "getItem" | "removeItem"> | null,
): ShoppingTripDraft | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(SHOPPING_TRIP_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const draft = parseShoppingTripDraft(raw);
  if (!draft) {
    try {
      storage.removeItem(SHOPPING_TRIP_STORAGE_KEY);
    } catch {
      // Storage may be unavailable; the draft still starts empty.
    }
  }
  return draft;
}

/** Saves a kept draft, or removes the key when the draft is empty. */
export function persistStoredShoppingTripDraft(
  storage: Pick<ShoppingTripStorage, "setItem" | "removeItem"> | null,
  draft: ShoppingTripDraft,
): void {
  if (!storage) return;
  if (!draft.active && Object.keys(draft.rows).length === 0) {
    storage.removeItem(SHOPPING_TRIP_STORAGE_KEY);
    return;
  }
  storage.setItem(SHOPPING_TRIP_STORAGE_KEY, serializeShoppingTripDraft(draft));
}

/** Clears the saved draft and tells mounted Pantry screens to close any open trip. */
export function clearStoredShoppingTripDraft(
  target: ShoppingTripResetTarget | null = typeof window === "undefined" ? null : window,
): void {
  if (!target) return;
  try {
    target.localStorage.removeItem(SHOPPING_TRIP_STORAGE_KEY);
  } catch {
    // Storage may be blocked; the event still resets the live draft.
  }
  try {
    target.dispatchEvent(new Event(SHOPPING_TRIP_DRAFT_RESET_EVENT));
  } catch {
    // An environment without events has no mounted listener to notify.
  }
}

/** Starts a trip with no ticked rows unless a draft is already kept. */
export function beginShoppingTripDraft(draft: ShoppingTripDraft): ShoppingTripDraft {
  return { active: true, rows: draft.active ? draft.rows : {} };
}

/** Ticks or unticks a row, keeping its amount and expiry while ticked. */
export function toggleShoppingTripDraftRow(
  draft: ShoppingTripDraft,
  key: string,
  defaults: ShoppingTripRowDefaults,
): ShoppingTripDraft {
  if (draft.rows[key]) {
    const rows = { ...draft.rows };
    delete rows[key];
    return { active: draft.active, rows };
  }
  if (Object.keys(draft.rows).length >= SHOPPING_TRIP_ROW_LIMIT) return draft;
  return {
    active: draft.active,
    rows: {
      ...draft.rows,
      [key]: normalizeDraftRow(defaults),
    },
  };
}

/** Edits one field of a ticked row. Unticked rows are unchanged. */
export function updateShoppingTripDraftRow(
  draft: ShoppingTripDraft,
  key: string,
  field: ShoppingTripDraftField,
  value: string,
): ShoppingTripDraft {
  const current = draft.rows[key];
  if (!current) return draft;
  const nextValue = field === "quantity" ? cleanQuantityInput(value) : cleanExpiryInput(value);
  if (current[field] === nextValue) return draft;
  return {
    active: draft.active,
    rows: {
      ...draft.rows,
      [key]: { ...current, [field]: nextValue },
    },
  };
}

/** Drops draft rows that are no longer normal shopping rows; empty drafts stay active. */
export function pruneShoppingTripDraft(draft: ShoppingTripDraft, validKeys: Set<string>): ShoppingTripDraft {
  let changed = false;
  const rows: Record<string, ShoppingTripDraftRow> = {};
  for (const [key, row] of Object.entries(draft.rows)) {
    if (validKeys.has(key)) rows[key] = row;
    else changed = true;
  }
  return changed ? { active: draft.active, rows } : draft;
}

/** Parses a bought amount typed for a ticked row. Null means it is not valid. */
export function parseTripBoughtQuantity(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric)) return null;
  const rounded = Math.round(numeric * 100) / 100;
  if (rounded <= 0 || rounded > SHOPPING_TRIP_QUANTITY_MAX) return null;
  return rounded;
}

/**
 * Turns the kept draft into at most one entry per current normal shopping row.
 * Only ready trips expose selections to the action layer.
 */
export function evaluateShoppingTripDraft(
  draft: ShoppingTripDraft,
  shopping: ShoppingItem[],
  today: string,
): ShoppingTripEvaluation {
  const rows: ShoppingTripEntryInput[] = [];
  let count = 0;
  let totalQuantity = 0;
  let hasInvalidQuantity = false;
  let hasInvalidExpiry = false;
  for (const entry of shopping) {
    if (entry.group === "restock") continue;
    const row = draft.rows[entry.key];
    if (!row) continue;
    count += 1;
    const quantity = parseTripBoughtQuantity(row.quantity);
    const expiryValid = fromDateInputValue(row.newExpiry) !== null && row.newExpiry >= today;
    if (quantity === null) hasInvalidQuantity = true;
    else totalQuantity += quantity;
    if (!expiryValid) hasInvalidExpiry = true;
    if (quantity !== null && expiryValid) {
      rows.push({ entry, newExpiry: row.newExpiry, quantity });
    }
  }
  const ready = count > 0 && !hasInvalidQuantity && !hasInvalidExpiry;
  return {
    count,
    selections: ready ? rows : [],
    totalQuantity: Math.round(totalQuantity * 100) / 100,
    hasInvalidQuantity,
    hasInvalidExpiry,
    ready,
  };
}

/** One summary line after a trip, with the edited total across added rows. */
export function shoppingTripSummaryLine(
  completed: Pick<ShoppingTripCompleted, "count" | "totalQuantity">,
): string {
  const rows = `${completed.count} ${completed.count === 1 ? "row" : "rows"}`;
  const total = formatTripQuantity(completed.totalQuantity);
  const items = `${total} ${completed.totalQuantity === 1 ? "item" : "items"}`;
  return `Shopping trip added ${rows} to Pantry · ${items} total.`;
}
