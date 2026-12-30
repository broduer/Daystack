import { z } from "zod";
import { fromDateInputValue } from "./dates";
import { restockPurchaseSchema, suggestedRestockExpiry, type ShoppingItem } from "./pantry";
import { shoppingRowSchema } from "./shopping";
import { shoppingExtraSchema } from "./shopping-extras";
import type { ShoppingTripCompleted, ShoppingTripEntryInput } from "./pantry-actions";

export const SHOPPING_TRIP_STORAGE_KEY = "daystack:shopping-trip:v1";
export const SHOPPING_TRIP_SUMMARY_STORAGE_KEY = "daystack:shopping-trip-summary:v1";
export const SHOPPING_TRIP_SUMMARY_CHANGED_EVENT = "daystack:shopping-trip-summary-changed";
export const SHOPPING_TRIP_DRAFT_RESET_EVENT = "daystack:shopping-trip-reset";
export const SHOPPING_TRIP_ROW_LIMIT = 500;
export const SHOPPING_TRIP_QUANTITY_MAX = 999;
export const SHOPPING_TRIP_SUMMARY_TTL_MS = 24 * 60 * 60 * 1000;
const SHOPPING_TRIP_SUMMARY_FUTURE_SKEW_MS = 5 * 60 * 1000;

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
    const isExtra = entry.group === "manual";
    const expiryValid = fromDateInputValue(row.newExpiry) !== null && row.newExpiry >= today;
    if (quantity === null) hasInvalidQuantity = true;
    else totalQuantity += quantity;
    if (!expiryValid && !isExtra) hasInvalidExpiry = true;
    if (quantity !== null && (expiryValid || isExtra)) {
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
  completed: Pick<ShoppingTripCompleted, "count" | "totalQuantity"> & {
    extrasRemoved?: readonly unknown[];
    added?: readonly unknown[];
  },
): string {
  const total = formatTripQuantity(completed.totalQuantity);
  const items = `${total} ${completed.totalQuantity === 1 ? "item" : "items"}`;
  const extras = completed.extrasRemoved ?? [];
  if (extras.length > 0) {
    const extraWord = extras.length === 1 ? "extra" : "extras";
    const addedCount = completed.added?.length ?? Math.max(0, completed.count - extras.length);
    if (addedCount === 0) {
      return `Shopping trip cleared ${extras.length} ${extraWord} · ${items} total.`;
    }
    const rows = `${addedCount} ${addedCount === 1 ? "row" : "rows"}`;
    return `Shopping trip added ${rows} to Pantry, cleared ${extras.length} ${extraWord} · ${items} total.`;
  }
  const rows = `${completed.count} ${completed.count === 1 ? "row" : "rows"}`;
  return `Shopping trip added ${rows} to Pantry · ${items} total.`;
}

export interface ShoppingTripSummaryRecord {
  summary: ShoppingTripCompleted;
  /** ISO time when the trip was completed. The summary expires 24 hours later. */
  completedAt: string;
}

const summaryIsoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const tripItemSnapshotSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.number().finite().min(0).max(999),
  expiresAt: summaryIsoString.nullable(),
});

const tripAddedRowSchema = z.object({
  itemId: z.string().min(1),
  title: z.string().min(1).max(200),
  unit: z.string().max(24).nullable(),
  quantityAdded: z.number().finite().positive().max(999),
  quantityBefore: z.number().finite().min(0).max(999),
  quantityAfter: z.number().finite().min(0).max(999),
  expiryBefore: summaryIsoString.nullable(),
  expiresAt: summaryIsoString.nullable(),
  historyEntryIds: z.array(z.string().min(1)).max(1000),
});

const tripUndoTokenSchema = z.object({
  before: z.array(tripItemSnapshotSchema).min(0).max(SHOPPING_TRIP_ROW_LIMIT),
  after: z.array(tripItemSnapshotSchema).min(0).max(SHOPPING_TRIP_ROW_LIMIT),
  shoppingBefore: z.record(z.string().min(1), shoppingRowSchema.nullable()),
  hiddenUntilBefore: z.record(z.string().min(1), summaryIsoString.nullable()),
  removedPurchases: z.array(restockPurchaseSchema).max(100),
  historyEntryIds: z.array(z.string().min(1)).max(1000),
  extrasBefore: z.array(shoppingExtraSchema).max(SHOPPING_TRIP_ROW_LIMIT).optional(),
  extrasAfter: z.array(shoppingExtraSchema).max(SHOPPING_TRIP_ROW_LIMIT).optional(),
});

const completedTripSchema = z
  .object({
    count: z.number().int().min(1).max(SHOPPING_TRIP_ROW_LIMIT),
    totalQuantity: z.number().finite().positive().max(SHOPPING_TRIP_ROW_LIMIT * SHOPPING_TRIP_QUANTITY_MAX),
    added: z.array(tripAddedRowSchema).max(SHOPPING_TRIP_ROW_LIMIT).default([]),
    extrasRemoved: z.array(shoppingExtraSchema).max(SHOPPING_TRIP_ROW_LIMIT).default([]),
    undo: tripUndoTokenSchema,
  })
  .refine((value) => value.count === value.added.length + value.extrasRemoved.length, {
    message: "Count must match added rows and cleared extras",
    path: ["count"],
  });

const summaryFileSchema = z.object({
  version: z.literal(1),
  completedAt: summaryIsoString,
  summary: completedTripSchema,
});

/** Millisecond time when a kept trip summary expires. */
export function shoppingTripSummaryExpiresAt(record: ShoppingTripSummaryRecord): number {
  return new Date(record.completedAt).getTime() + SHOPPING_TRIP_SUMMARY_TTL_MS;
}

/**
 * True until 24 hours after the trip finished. The summary clears at the
 * 24-hour mark. A completion time far in the future is treated as invalid.
 */
export function isShoppingTripSummaryActive(record: ShoppingTripSummaryRecord, now: Date): boolean {
  const completedAt = new Date(record.completedAt).getTime();
  if (Number.isNaN(completedAt)) return false;
  if (completedAt > now.getTime() + SHOPPING_TRIP_SUMMARY_FUTURE_SKEW_MS) return false;
  return now.getTime() < completedAt + SHOPPING_TRIP_SUMMARY_TTL_MS;
}

function notifyShoppingTripSummaryChanged(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT));
  } catch {
    // An environment without events has no mounted listener to notify.
  }
}

export function serializeShoppingTripSummary(record: ShoppingTripSummaryRecord): string {
  return JSON.stringify({
    version: 1,
    completedAt: new Date(record.completedAt).toISOString(),
    summary: record.summary,
  });
}

/** Parses a stored summary and returns null when it is bad or older than 24 hours. */
export function parseShoppingTripSummary(
  raw: string | null,
  now: Date = new Date(),
): ShoppingTripSummaryRecord | null {
  if (!raw) return null;
  try {
    const parsed = summaryFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const record: ShoppingTripSummaryRecord = {
      summary: parsed.data.summary,
      completedAt: new Date(parsed.data.completedAt).toISOString(),
    };
    return isShoppingTripSummaryActive(record, now) ? record : null;
  } catch {
    return null;
  }
}

/** Reads a kept summary and removes a malformed or expired value from storage. */
export function loadStoredShoppingTripSummary(
  storage: Pick<ShoppingTripStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): ShoppingTripSummaryRecord | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const record = parseShoppingTripSummary(raw, now);
  if (!record) {
    try {
      storage.removeItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY);
    } catch {
      // Storage may be unavailable; the summary still starts empty.
    }
  }
  return record;
}

/** Saves a kept summary so Undo still works after a screen change or reload. */
export function persistStoredShoppingTripSummary(
  storage: Pick<ShoppingTripStorage, "setItem" | "removeItem"> | null,
  record: ShoppingTripSummaryRecord | null,
): void {
  if (!storage) return;
  if (!record) {
    storage.removeItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY);
    notifyShoppingTripSummaryChanged();
    return;
  }
  storage.setItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY, serializeShoppingTripSummary(record));
  notifyShoppingTripSummaryChanged();
}

/** Removes the kept summary after Undo, a new trip, a reset, or a restore. */
export function clearStoredShoppingTripSummary(
  storage?: Pick<ShoppingTripStorage, "removeItem"> | null,
): void {
  try {
    const target = storage === undefined ? (typeof window === "undefined" ? null : window.localStorage) : storage;
    target?.removeItem(SHOPPING_TRIP_SUMMARY_STORAGE_KEY);
  } catch {
    // Storage may be blocked; the live summary still clears.
  }
  notifyShoppingTripSummaryChanged();
}
