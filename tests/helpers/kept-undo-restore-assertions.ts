import { parseFocusLog, FOCUS_LOG_STORAGE_KEY } from "../../lib/focus-log";
import { parsePantrySection, pantrySectionStorageKey } from "../../lib/pantry-store";
import {
  parseReminderHistory,
  REMINDER_HISTORY_STORAGE_KEY,
} from "../../lib/reminder-history";
import { parseReviewMoveLog, REVIEW_MOVE_LOG_STORAGE_KEY } from "../../lib/review-log";
import { STORAGE_KEY } from "../../lib/storage";
import type { Item } from "../../lib/types";
import type { KeptUndoKind } from "./kept-undo-scenarios";

const DAY = 24 * 60 * 60 * 1000;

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

/**
 * Returns null when the stored state matches what Undo for this slot kind
 * restores, or a short mismatch description when it does not. Shared by the
 * unit and browser restore tests so both check the same storage contract.
 */
export function keptUndoRestoreMismatch(
  id: KeptUndoKind,
  raw: KeptUndoRestoreSnapshot,
  now: number,
): string | null {
  const items = readItems(raw);
  const restockState = () =>
    parsePantrySection("restockState", raw[pantrySectionStorageKey("restockState")]);
  const shoppingState = () =>
    parsePantrySection("shoppingState", raw[pantrySectionStorageKey("shoppingState")]);
  switch (id) {
    case "deletedItem":
      return items.some((item) => item.id === "milk")
        ? null
        : `expected milk in items, got ${items.map((item) => item.id).join(",")}`;
    case "restock": {
      const purchases = restockState().purchases;
      return purchases.length === 0
        ? null
        : `expected no restock purchases, got ${purchases.length}`;
    }
    case "shoppingRow":
      return shoppingState().rows.milk === undefined
        ? null
        : "expected shopping row milk to be removed";
    case "cardEdit": {
      const title = items.find((item) => item.id === "milk")?.title;
      return title === "Milk" ? null : `expected milk title Milk, got ${title ?? "missing"}`;
    }
    case "repeat": {
      const milk = items.find((item) => item.id === "milk");
      if (!milk) return "expected milk in items";
      if (milk.repeatPaused) return "expected milk repeatPaused false";
      if (milk.repeatCycle !== "weekly") {
        return `expected milk repeatCycle weekly, got ${milk.repeatCycle}`;
      }
      return null;
    }
    case "cardComplete": {
      const status = items.find((item) => item.id === "milk")?.status;
      return status === "open" ? null : `expected milk status open, got ${status ?? "missing"}`;
    }
    case "cardSplit": {
      const ids = items.map((item) => item.id);
      if (ids.length !== 1 || ids[0] !== "milk") {
        return `expected items [milk], got [${ids.join(",")}]`;
      }
      return items[0]?.effortMins === 5
        ? null
        : `expected milk effortMins 5, got ${String(items[0]?.effortMins)}`;
    }
    case "pantryAdd": {
      const quantity = items.find((item) => item.id === "milk")?.quantity;
      return quantity === 1
        ? null
        : `expected milk quantity 1, got ${String(quantity ?? "missing")}`;
    }
    case "bulkCards": {
      const milk = items.find((item) => item.id === "milk")?.status;
      const eggs = items.find((item) => item.id === "eggs")?.status;
      return milk === "open" && eggs === "open"
        ? null
        : `expected milk and eggs open, got milk=${milk ?? "missing"} eggs=${eggs ?? "missing"}`;
    }
    case "reviewBulkMove": {
      const oldDue = new Date(now - 2 * DAY).toISOString();
      const milk = items.find((item) => item.id === "milk")?.dueAt;
      const eggs = items.find((item) => item.id === "eggs")?.dueAt;
      return milk === oldDue && eggs === oldDue
        ? null
        : `expected milk and eggs dueAt ${oldDue}, got milk=${milk ?? "missing"} eggs=${eggs ?? "missing"}`;
    }
    case "reviewLog": {
      const ids = parseReviewMoveLog(raw[REVIEW_MOVE_LOG_STORAGE_KEY]).map((entry) => entry.id);
      return ids.length === 1 && ids[0] === "move-1"
        ? null
        : `expected review move ids [move-1], got [${ids.join(",")}]`;
    }
    case "reminderHistory": {
      const count = parseReminderHistory(raw[REMINDER_HISTORY_STORAGE_KEY]).length;
      return count === 2 ? null : `expected 2 reminders, got ${count}`;
    }
    case "focusHistory": {
      const ids = parseFocusLog(raw[FOCUS_LOG_STORAGE_KEY])
        .map((entry) => entry.id)
        .sort();
      return ids.length === 2 && ids[0] === "f-1" && ids[1] === "f-2"
        ? null
        : `expected focus ids [f-1,f-2], got [${ids.join(",")}]`;
    }
    case "restore": {
      const ids = items.map((item) => item.id);
      return ids.length === 1 && ids[0] === "restored-card"
        ? null
        : `expected items [restored-card], got [${ids.join(",")}]`;
    }
    case "shoppingTrip": {
      const quantity = items.find((item) => item.id === "pasta")?.quantity;
      return quantity === 0
        ? null
        : `expected pasta quantity 0, got ${String(quantity ?? "missing")}`;
    }
  }
}
