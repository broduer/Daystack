import { KEPT_UNDO_KEYS, type KeptUndoKeyName } from "./kept-undo-keys";
import { loadStoredFocusClearUndo, parseFocusClearUndo } from "./focus-clear-undo";
import {
  cardCompleteUndoStore,
  cardEditUndoStore,
  cardSplitUndoStore,
  deletedItemUndoStore,
  pantryAddUndoStore,
  repeatUndoStore,
  restockUndoStore,
  shoppingRowUndoStore,
  type CardCompleteUndoPayload,
  type CardEditUndoPayload,
  type CardSplitUndoPayload,
  type KeptActionRecord,
  type PantryAddUndoPayload,
  type RepeatUndoPayload,
  type RestockUndoPayload,
  type ShoppingRowUndoPayload,
} from "./kept-action-undo";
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
  {
    field: "deletedItem",
    key: KEPT_UNDO_KEYS.deletedItem,
    parse: (raw, now) => deletedItemUndoStore.parse(raw, now),
  },
  {
    field: "restock",
    key: KEPT_UNDO_KEYS.restock,
    parse: (raw, now) => restockUndoStore.parse(raw, now),
  },
  {
    field: "shoppingRow",
    key: KEPT_UNDO_KEYS.shoppingRow,
    parse: (raw, now) => shoppingRowUndoStore.parse(raw, now),
  },
  {
    field: "cardEdit",
    key: KEPT_UNDO_KEYS.cardEdit,
    parse: (raw, now) => cardEditUndoStore.parse(raw, now),
  },
  {
    field: "repeat",
    key: KEPT_UNDO_KEYS.repeat,
    parse: (raw, now) => repeatUndoStore.parse(raw, now),
  },
  {
    field: "cardComplete",
    key: KEPT_UNDO_KEYS.cardComplete,
    parse: (raw, now) => cardCompleteUndoStore.parse(raw, now),
  },
  {
    field: "cardSplit",
    key: KEPT_UNDO_KEYS.cardSplit,
    parse: (raw, now) => cardSplitUndoStore.parse(raw, now),
  },
  {
    field: "pantryAdd",
    key: KEPT_UNDO_KEYS.pantryAdd,
    parse: (raw, now) => pantryAddUndoStore.parse(raw, now),
  },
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

function restockRestores(record: KeptActionRecord<RestockUndoPayload>): string {
  if (record.payload.kind === "buy") {
    return `Restock purchase for “${record.title}” on the shopping list`;
  }
  return `Restock stock and expiry for “${record.title}”`;
}

function shoppingRowRestores(
  record: KeptActionRecord<ShoppingRowUndoPayload>,
): string {
  switch (record.payload.kind) {
    case "got":
      return `Shopping row “${record.title}” removed by Got it`;
    case "not-found":
      return `Shopping row “${record.title}” without its Not found mark`;
    case "clear-not-found":
      return `Not found mark on shopping row “${record.title}”`;
    case "move-next-week":
      return `Shopping row “${record.title}” moved to next week`;
  }
}

function repeatKindLabel(kind: RepeatUndoPayload["kind"]): string {
  switch (kind) {
    case "pause":
      return "pausing the repeat";
    case "resume":
      return "resuming the repeat";
    case "skip":
      return "skipping to the next repeat";
    case "cycle":
      return "changing the repeat cycle";
    case "pause-until":
      return "pausing the repeat until a date";
  }
}

function cardEditRestores(record: KeptActionRecord<CardEditUndoPayload>): string {
  return `Card details for “${record.title}” from before the edit`;
}

function repeatRestores(record: KeptActionRecord<RepeatUndoPayload>): string {
  return `Repeat schedule for “${record.title}” from before ${repeatKindLabel(record.payload.kind)}`;
}

function cardCompleteRestores(record: KeptActionRecord<CardCompleteUndoPayload>): string {
  return record.payload.spawnedItem
    ? `Completed card “${record.title}” and its repeat copy`
    : `Completed card “${record.title}”`;
}

function cardSplitRestores(record: KeptActionRecord<CardSplitUndoPayload>): string {
  return `Card “${record.title}” and its 2-minute first step`;
}

function pantryAddRestores(record: KeptActionRecord<PantryAddUndoPayload>): string {
  return `Pantry stock and shopping row for “${record.title}” from before Add to Pantry`;
}

/**
 * Loads every active kept Undo copy. Expired or malformed copies are removed
 * from storage and are never listed.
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

  const deletedItem = deletedItemUndoStore.load(storage, now);
  if (deletedItem) {
    entries.push({
      id: "deletedItem",
      label: "Deleted Pantry item",
      restores: `Deleted Pantry item “${deletedItem.title}” and its stock`,
      savedAt: deletedItem.savedAt,
      expiresAt: deletedItemUndoStore.expiresAt(deletedItem),
    });
  }

  const restock = restockUndoStore.load(storage, now);
  if (restock) {
    entries.push({
      id: "restock",
      label: "Restock change",
      restores: restockRestores(restock),
      savedAt: restock.savedAt,
      expiresAt: restockUndoStore.expiresAt(restock),
    });
  }

  const shoppingRow = shoppingRowUndoStore.load(storage, now);
  if (shoppingRow) {
    entries.push({
      id: "shoppingRow",
      label: "Shopping row change",
      restores: shoppingRowRestores(shoppingRow),
      savedAt: shoppingRow.savedAt,
      expiresAt: shoppingRowUndoStore.expiresAt(shoppingRow),
    });
  }

  const cardEdit = cardEditUndoStore.load(storage, now);
  if (cardEdit) {
    entries.push({
      id: "cardEdit",
      label: "Card edit",
      restores: cardEditRestores(cardEdit),
      savedAt: cardEdit.savedAt,
      expiresAt: cardEditUndoStore.expiresAt(cardEdit),
    });
  }

  const repeat = repeatUndoStore.load(storage, now);
  if (repeat) {
    entries.push({
      id: "repeat",
      label: "Repeat change",
      restores: repeatRestores(repeat),
      savedAt: repeat.savedAt,
      expiresAt: repeatUndoStore.expiresAt(repeat),
    });
  }

  const cardComplete = cardCompleteUndoStore.load(storage, now);
  if (cardComplete) {
    entries.push({
      id: "cardComplete",
      label: "Completed card",
      restores: cardCompleteRestores(cardComplete),
      savedAt: cardComplete.savedAt,
      expiresAt: cardCompleteUndoStore.expiresAt(cardComplete),
    });
  }

  const cardSplit = cardSplitUndoStore.load(storage, now);
  if (cardSplit) {
    entries.push({
      id: "cardSplit",
      label: "Split card",
      restores: cardSplitRestores(cardSplit),
      savedAt: cardSplit.savedAt,
      expiresAt: cardSplitUndoStore.expiresAt(cardSplit),
    });
  }

  const pantryAdd = pantryAddUndoStore.load(storage, now);
  if (pantryAdd) {
    entries.push({
      id: "pantryAdd",
      label: "Pantry add",
      restores: pantryAddRestores(pantryAdd),
      savedAt: pantryAdd.savedAt,
      expiresAt: pantryAddUndoStore.expiresAt(pantryAdd),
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
