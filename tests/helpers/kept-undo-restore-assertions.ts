import { parseFocusLog, FOCUS_LOG_STORAGE_KEY } from "../../lib/focus-log";
import { parsePantrySection, pantrySectionStorageKey } from "../../lib/pantry-store";
import {
  parseReminderHistory,
  REMINDER_HISTORY_STORAGE_KEY,
} from "../../lib/reminder-history";
import { parseReviewMoveLog, REVIEW_MOVE_LOG_STORAGE_KEY } from "../../lib/review-log";
import { STORAGE_KEY } from "../../lib/storage";
import type { Item } from "../../lib/types";

/** Every localStorage key that a kept Undo restore can change. */
export const KEPT_UNDO_RESTORE_STORAGE_KEYS = [
  STORAGE_KEY,
  pantrySectionStorageKey("itemHistory"),
  pantrySectionStorageKey("restockState"),
  pantrySectionStorageKey("shoppingState"),
  REVIEW_MOVE_LOG_STORAGE_KEY,
  REMINDER_HISTORY_STORAGE_KEY,
  FOCUS_LOG_STORAGE_KEY,
] as const;

export type KeptUndoRestoreSnapshot = Record<string, string | null>;

/** Expected values for one card or Pantry item after Undo, supplied by the test. */
export interface ExpectedRestoredItem {
  id: string;
  title?: string;
  nextAction?: string;
  status?: Item["status"];
  repeatPaused?: boolean;
  repeatCycle?: Item["repeatCycle"];
  effortMins?: number;
  quantity?: number;
  dueAt?: string | null;
}

/**
 * Expected storage state after one kept Undo. Every field is supplied by the
 * caller so the shared assertion helper has no fixture data of its own.
 */
export interface KeptUndoRestoreExpectation {
  /** Items that must exist and match the given fields. */
  items?: readonly ExpectedRestoredItem[];
  /** Exact set of item ids, for restores that replace the card list. */
  exactItemIds?: readonly string[];
  /** Expected number of restock purchases, for example 0 after Undo Buy. */
  restockPurchaseCount?: number;
  /** Shopping row ids that must be absent. */
  absentShoppingRowIds?: readonly string[];
  /** Exact review move log ids, in any order. */
  reviewLogIds?: readonly string[];
  /** Expected number of reminder history rows. */
  reminderCount?: number;
  /** Exact focus log ids, in any order. */
  focusLogIds?: readonly string[];
}

function readItems(raw: KeptUndoRestoreSnapshot): Item[] {
  const stored = raw[STORAGE_KEY];
  if (!stored) return [];
  try {
    const parsed = JSON.parse(stored) as { items?: Item[] };
    return parsed.items ?? [];
  } catch {
    return [];
  }
}

function readRestockState(raw: KeptUndoRestoreSnapshot) {
  return parsePantrySection("restockState", raw[pantrySectionStorageKey("restockState")]);
}

function readShoppingState(raw: KeptUndoRestoreSnapshot) {
  return parsePantrySection("shoppingState", raw[pantrySectionStorageKey("shoppingState")]);
}

function listText(values: readonly string[]): string {
  return `[${[...values].sort().join(",")}]`;
}

function sortedIds(ids: readonly string[]): string[] {
  return [...ids].sort();
}

function itemMismatch(item: Item, expected: ExpectedRestoredItem): string | null {
  if (expected.title !== undefined && item.title !== expected.title) {
    return `expected ${expected.id} title ${expected.title}, got ${item.title}`;
  }
  if (expected.nextAction !== undefined && item.nextAction !== expected.nextAction) {
    return `expected ${expected.id} nextAction ${expected.nextAction}, got ${item.nextAction}`;
  }
  if (expected.status !== undefined && item.status !== expected.status) {
    return `expected ${expected.id} status ${expected.status}, got ${item.status}`;
  }
  if (
    expected.repeatPaused !== undefined &&
    Boolean(item.repeatPaused) !== expected.repeatPaused
  ) {
    return `expected ${expected.id} repeatPaused ${expected.repeatPaused}, got ${Boolean(item.repeatPaused)}`;
  }
  if (expected.repeatCycle !== undefined && item.repeatCycle !== expected.repeatCycle) {
    return `expected ${expected.id} repeatCycle ${expected.repeatCycle}, got ${item.repeatCycle}`;
  }
  if (expected.effortMins !== undefined && item.effortMins !== expected.effortMins) {
    return `expected ${expected.id} effortMins ${expected.effortMins}, got ${String(item.effortMins)}`;
  }
  if (expected.quantity !== undefined && item.quantity !== expected.quantity) {
    return `expected ${expected.id} quantity ${expected.quantity}, got ${String(item.quantity)}`;
  }
  if (
    expected.dueAt !== undefined &&
    (item.dueAt ?? null) !== expected.dueAt
  ) {
    return `expected ${expected.id} dueAt ${String(expected.dueAt)}, got ${String(item.dueAt ?? "missing")}`;
  }
  return null;
}

/**
 * Returns null when the stored state matches the expected values, or a short
 * mismatch description when it does not. Shared by the unit and browser
 * restore tests so both check the same storage contract.
 */
export function keptUndoRestoreMismatch(
  raw: KeptUndoRestoreSnapshot,
  expected: KeptUndoRestoreExpectation,
): string | null {
  const items = readItems(raw);

  if (expected.exactItemIds) {
    const actualIds = items.map((item) => item.id);
    if (listText(actualIds) !== listText(expected.exactItemIds)) {
      return `expected items ${listText(expected.exactItemIds)}, got ${listText(actualIds)}`;
    }
  }

  for (const wanted of expected.items ?? []) {
    const item = items.find((entry) => entry.id === wanted.id);
    if (!item) return `expected item ${wanted.id} in items`;
    const mismatch = itemMismatch(item, wanted);
    if (mismatch) return mismatch;
  }

  if (expected.restockPurchaseCount !== undefined) {
    const purchases = readRestockState(raw).purchases;
    if (purchases.length !== expected.restockPurchaseCount) {
      return `expected ${expected.restockPurchaseCount} restock purchases, got ${purchases.length}`;
    }
  }

  if (expected.absentShoppingRowIds) {
    const rows = readShoppingState(raw).rows as Record<string, unknown>;
    for (const id of expected.absentShoppingRowIds) {
      if (rows[id] !== undefined) return `expected shopping row ${id} to be removed`;
    }
  }

  if (expected.reviewLogIds) {
    const ids = parseReviewMoveLog(raw[REVIEW_MOVE_LOG_STORAGE_KEY]).map((entry) => entry.id);
    if (listText(ids) !== listText(expected.reviewLogIds)) {
      return `expected review move ids ${listText(expected.reviewLogIds)}, got ${listText(ids)}`;
    }
  }

  if (expected.reminderCount !== undefined) {
    const count = parseReminderHistory(raw[REMINDER_HISTORY_STORAGE_KEY]).length;
    if (count !== expected.reminderCount) {
      return `expected ${expected.reminderCount} reminders, got ${count}`;
    }
  }

  if (expected.focusLogIds) {
    const ids = parseFocusLog(raw[FOCUS_LOG_STORAGE_KEY]).map((entry) => entry.id);
    if (sortedIds(ids).join(",") !== sortedIds(expected.focusLogIds).join(",")) {
      return `expected focus ids ${listText(expected.focusLogIds)}, got ${listText(ids)}`;
    }
  }

  return null;
}
