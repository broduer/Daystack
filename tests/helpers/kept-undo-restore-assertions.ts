import { deepEqual } from "../../lib/deep-equal";
import {
  parseFocusLog,
  FOCUS_LOG_STORAGE_KEY,
  type FocusLogEntry,
} from "../../lib/focus-log";
import {
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  parsePantryWeekPlan,
  weekPlanRowCount,
} from "../../lib/pantry-week-plan";
import { parsePantrySection, pantrySectionStorageKey } from "../../lib/pantry-store";
import {
  parseReminderHistory,
  REMINDER_HISTORY_STORAGE_KEY,
  type ReminderHistoryEntry,
} from "../../lib/reminder-history";
import {
  parseReviewMoveLog,
  REVIEW_MOVE_LOG_STORAGE_KEY,
  type ReviewMoveLogEntry,
} from "../../lib/review-log";
import { STORAGE_KEY } from "../../lib/storage";
import { parseShoppingOrder, SHOPPING_ORDER_STORAGE_KEY } from "../../lib/shopping-order";
import type { Item } from "../../lib/types";
import {
  parseShoppingTripArchive,
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
  type ShoppingTripArchiveEntry,
} from "../../lib/shopping-trip-archive";

/** Every localStorage key that a kept Undo restore can change. */
export const KEPT_UNDO_RESTORE_STORAGE_KEYS = [
  STORAGE_KEY,
  pantrySectionStorageKey("itemHistory"),
  pantrySectionStorageKey("restockState"),
  pantrySectionStorageKey("shoppingState"),
  REVIEW_MOVE_LOG_STORAGE_KEY,
  REMINDER_HISTORY_STORAGE_KEY,
  FOCUS_LOG_STORAGE_KEY,
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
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
  /** Full expected review move log entries: titles, dates and ids. */
  reviewLog?: readonly ReviewMoveLogEntry[];
  /** Full expected reminder history rows: titles, dates and outcomes. */
  reminders?: readonly ReminderHistoryEntry[];
  /** Full expected focus log entries: titles, minutes and dates. */
  focusLog?: readonly FocusLogEntry[];
  /** Expected number of manual shopping extras. */
  shoppingExtrasCount?: number;
  /** Expected number of assigned week plan rows. */
  weekPlanRowCount?: number;
  /** Expected shop order on/off state after Undo. */
  shoppingOrderEnabled?: boolean;
  /** Expected section order after Undo. */
  shoppingOrderSections?: readonly string[];
  /** Expected item history row count after Undo. */
  itemHistoryCount?: number;
  /** Full expected shopping trip archive entries after Undo. */
  tripArchive?: readonly ShoppingTripArchiveEntry[];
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

function entryListMismatch<T extends { id: string }>(
  label: string,
  actual: readonly T[],
  expected: readonly T[],
): string | null {
  const actualById = new Map(actual.map((entry) => [entry.id, entry]));
  if (
    actual.length !== expected.length ||
    expected.some((entry) => !actualById.has(entry.id))
  ) {
    return `expected ${label} ids ${listText(expected.map((entry) => entry.id))}, got ${listText(
      actual.map((entry) => entry.id),
    )}`;
  }
  for (const wanted of expected) {
    const got = actualById.get(wanted.id)!;
    if (!deepEqual(got, wanted)) {
      return `expected ${label} ${wanted.id} ${JSON.stringify(wanted)}, got ${JSON.stringify(got)}`;
    }
  }
  return null;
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

  if (expected.shoppingExtrasCount !== undefined) {
    const extras = parsePantrySection(
      "shoppingExtras",
      raw[pantrySectionStorageKey("shoppingExtras")],
    ).extras;
    if (extras.length !== expected.shoppingExtrasCount) {
      return `expected ${expected.shoppingExtrasCount} shopping extras, got ${extras.length}`;
    }
  }

  if (expected.weekPlanRowCount !== undefined) {
    const rows = weekPlanRowCount(parsePantryWeekPlan(raw[PANTRY_WEEK_PLAN_STORAGE_KEY] ?? null));
    if (rows !== expected.weekPlanRowCount) {
      return `expected ${expected.weekPlanRowCount} week plan rows, got ${rows}`;
    }
  }

  if (expected.shoppingOrderEnabled !== undefined) {
    const order = parseShoppingOrder(raw[SHOPPING_ORDER_STORAGE_KEY] ?? null);
    if (order.enabled !== expected.shoppingOrderEnabled) {
      return `expected shop order enabled ${String(expected.shoppingOrderEnabled)}, got ${String(order.enabled)}`;
    }
  }

  if (expected.shoppingOrderSections) {
    const order = parseShoppingOrder(raw[SHOPPING_ORDER_STORAGE_KEY] ?? null);
    if (JSON.stringify(order.sections) !== JSON.stringify(expected.shoppingOrderSections)) {
      return `expected shop order sections ${listText(expected.shoppingOrderSections)}, got ${listText(order.sections)}`;
    }
  }

  if (expected.itemHistoryCount !== undefined) {
    const history = parsePantrySection(
      "itemHistory",
      raw[pantrySectionStorageKey("itemHistory")],
    );
    if (history.length !== expected.itemHistoryCount) {
      return `expected ${expected.itemHistoryCount} item history rows, got ${history.length}`;
    }
  }

  if (expected.reviewLog) {
    const mismatch = entryListMismatch(
      "review move log",
      parseReviewMoveLog(raw[REVIEW_MOVE_LOG_STORAGE_KEY]),
      expected.reviewLog,
    );
    if (mismatch) return mismatch;
  }

  if (expected.reminders) {
    const mismatch = entryListMismatch(
      "reminder history",
      parseReminderHistory(raw[REMINDER_HISTORY_STORAGE_KEY]),
      expected.reminders,
    );
    if (mismatch) return mismatch;
  }

  if (expected.focusLog) {
    const mismatch = entryListMismatch(
      "focus log",
      parseFocusLog(raw[FOCUS_LOG_STORAGE_KEY]),
      expected.focusLog,
    );
    if (mismatch) return mismatch;
  }

  if (expected.tripArchive) {
    const mismatch = entryListMismatch(
      "shopping trip archive",
      parseShoppingTripArchive(raw[SHOPPING_TRIP_ARCHIVE_STORAGE_KEY] ?? null).entries,
      expected.tripArchive,
    );
    if (mismatch) return mismatch;
  }

  return null;
}
