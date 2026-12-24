import { KEPT_UNDO_KEYS, type KeptUndoKeyName } from "./kept-undo-keys";
import { loadStoredFocusClearUndo, parseFocusClearUndo } from "./focus-clear-undo";
import { KEPT_ACTION_SLOTS } from "./kept-action-slots";
import {
  loadStoredReminderClearUndo,
  parseReminderClearUndo,
} from "./reminder-clear-undo";
import {
  loadStoredReviewClearUndo,
  parseReviewClearUndo,
} from "./review-clear-undo";
import {
  loadStoredRestoreUndo,
  restoreUndoSummary,
  type RestoreUndoKeptUndos,
} from "./restore-undo";
import {
  loadStoredShoppingTripSummary,
  parseShoppingTripSummary,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
  shoppingTripSummaryExpiresAt,
} from "./shopping-trip";
import { keptUndoExpiresAt, type KeptUndoStorage } from "./kept-undo";

export type KeptUndoRecoveryId = KeptUndoKeyName;

export interface KeptUndoRecoveryEntry {
  id: KeptUndoRecoveryId;
  label: string;
  /** Plain words for what the Undo copy puts back. */
  restores: string;
  savedAt: string;
  expiresAt: number;
}

type RawKeptUndoField = keyof RestoreUndoKeptUndos;

interface RawKeptSlot {
  field: RawKeptUndoField;
  key: string;
  parse: (raw: string, now: Date) => unknown | null;
}

const RAW_KEPT_SLOTS: RawKeptSlot[] = [
  {
    field: "reviewLog",
    key: KEPT_UNDO_KEYS.reviewLog,
    parse: (raw, now) => parseReviewClearUndo(raw, now),
  },
  {
    field: "reminderHistory",
    key: KEPT_UNDO_KEYS.reminderHistory,
    parse: (raw, now) => parseReminderClearUndo(raw, now),
  },
  {
    field: "focusHistory",
    key: KEPT_UNDO_KEYS.focusHistory,
    parse: (raw, now) => parseFocusClearUndo(raw, now),
  },
  ...KEPT_ACTION_SLOTS.map((slot) => ({
    field: slot.id as RawKeptUndoField,
    key: slot.key,
    parse: (raw: string, now: Date) => slot.store.parse(raw, now),
  })),
  {
    field: "shoppingTrip",
    key: SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
    parse: (raw, now) => parseShoppingTripSummary(raw, now),
  },
];

export function emptyKeptUndos(): RestoreUndoKeptUndos {
  return {
    reviewLog: null,
    reminderHistory: null,
    focusHistory: null,
    deletedItem: null,
    restock: null,
    shoppingRow: null,
    cardEdit: null,
    repeat: null,
    cardComplete: null,
    cardSplit: null,
    pantryAdd: null,
    bulkCards: null,
    shoppingTrip: null,
  };
}

/** Reads the active raw kept Undo copies just before a restore or reset. */
export function captureKeptUndoRawValues(
  read: (key: string) => string | null,
  now: Date = new Date(),
): RestoreUndoKeptUndos {
  const kept = emptyKeptUndos();
  for (const slot of RAW_KEPT_SLOTS) {
    const raw = read(slot.key);
    if (!raw) continue;
    try {
      if (slot.parse(raw, now)) kept[slot.field] = raw;
    } catch {
      kept[slot.field] = null;
    }
  }
  return kept;
}

/** Writes back only the kept copies that are still inside their 24-hour window. */
export function restoreKeptUndoRawValues(
  write: (key: string, value: string) => void,
  kept: RestoreUndoKeptUndos,
  now: Date = new Date(),
): void {
  for (const slot of RAW_KEPT_SLOTS) {
    const raw = kept[slot.field];
    if (!raw) continue;
    try {
      if (slot.parse(raw, now)) write(slot.key, raw);
    } catch {
      // Bad saved copies are skipped so one bad value cannot block the restore.
    }
  }
}

/**
 * Loads every active kept Undo copy. Expired or malformed copies are removed
 * from storage and are never listed. Action slots come from the kept slot
 * table, so a new undoable action shows up here with its own Recovery text.
 */
export function loadKeptUndoRecoveryEntries(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): KeptUndoRecoveryEntry[] {
  const entries: KeptUndoRecoveryEntry[] = [];

  const restore = loadStoredRestoreUndo(storage, now);
  if (restore) {
    const summary = restoreUndoSummary(restore);
    entries.push({
      id: "restore",
      label: "Restore undo",
      restores: "Cards, Sunday Reset checklist, and saved sections from before the last restore",
      savedAt: summary.savedAt,
      expiresAt: summary.expiresAt,
    });
  }

  const review = loadStoredReviewClearUndo(storage, now);
  if (review) {
    entries.push({
      id: "reviewLog",
      label: "Review move log clear",
      restores: `${review.entries.length} cleared ${
        review.entries.length === 1 ? "move" : "moves"
      } in the Week review move log`,
      savedAt: review.clearedAt,
      expiresAt: keptUndoExpiresAt(review.clearedAt),
    });
  }

  const reminder = loadStoredReminderClearUndo(storage, now);
  if (reminder) {
    entries.push({
      id: "reminderHistory",
      label: "Reminder history clear",
      restores: `${reminder.entries.length} cleared ${
        reminder.entries.length === 1 ? "reminder" : "reminders"
      } in reminder history`,
      savedAt: reminder.clearedAt,
      expiresAt: keptUndoExpiresAt(reminder.clearedAt),
    });
  }

  const focus = loadStoredFocusClearUndo(storage, now);
  if (focus) {
    entries.push({
      id: "focusHistory",
      label: "Focus history clear",
      restores: `${focus.entries.length} cleared focus ${
        focus.entries.length === 1 ? "session" : "sessions"
      }`,
      savedAt: focus.clearedAt,
      expiresAt: keptUndoExpiresAt(focus.clearedAt),
    });
  }

  for (const slot of KEPT_ACTION_SLOTS) {
    const record = slot.store.load(storage, now);
    if (!record) continue;
    const recovery = slot.recovery(record);
    entries.push({
      id: slot.id,
      label: recovery.label,
      restores: recovery.restores,
      savedAt: record.savedAt,
      expiresAt: slot.store.expiresAt(record),
    });
  }

  const trip = loadStoredShoppingTripSummary(storage, now);
  if (trip) {
    entries.push({
      id: "shoppingTrip",
      label: "Shopping trip",
      restores: "Rows and stock from the last completed shopping trip",
      savedAt: trip.completedAt,
      expiresAt: shoppingTripSummaryExpiresAt(trip),
    });
  }

  return entries.sort((a, b) => a.expiresAt - b.expiresAt);
}

/** Time left text for a kept Undo copy, rounded up to the next minute. */
export function formatKeptUndoTimeLeft(expiresAt: number, nowMs: number): string {
  const remaining = expiresAt - nowMs;
  if (!Number.isFinite(remaining) || remaining <= 0) return "Expired";
  const minutes = Math.ceil(remaining / 60_000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours > 0) return rest > 0 ? `${hours}h ${rest}m left` : `${hours}h left`;
  return `${minutes}m left`;
}

export function keptUndoStorageKey(id: KeptUndoRecoveryId): string {
  return KEPT_UNDO_KEYS[id];
}

/** Removes one kept Undo copy from storage. Returns true when its key was known. */
export function removeStoredKeptUndoCopy(
  storage: Pick<KeptUndoStorage, "removeItem"> | null,
  id: KeptUndoRecoveryId,
): boolean {
  if (!(id in KEPT_UNDO_KEYS)) return false;
  try {
    storage?.removeItem(KEPT_UNDO_KEYS[id]);
  } catch {
    // Storage may be blocked; the live copy still clears.
  }
  return true;
}

export { SHOPPING_TRIP_SUMMARY_STORAGE_KEY };

/** Clears all stored kept Undo copies, including the restore copy. */
export function clearAllStoredKeptUndos(
  storage: Pick<KeptUndoStorage, "removeItem"> | null,
): void {
  if (!storage) return;
  for (const key of Object.values(KEPT_UNDO_KEYS)) {
    try {
      storage.removeItem(key);
    } catch {
      // Storage may be blocked; the live copy still clears.
    }
  }
}
