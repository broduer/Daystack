import { formatShortDate, formatTime, parseIso } from "./dates";
import { KEPT_UNDO_KEYS, type KeptUndoKeyName } from "./kept-undo-keys";
import {
  KEPT_UNDO_SLOTS,
  keptUndoSlot,
  type KeptClearSlotId,
} from "./kept-action-slots";
import { keptUndoContentFingerprint } from "./kept-undo-fingerprint";
import {
  loadStoredRestoreUndo,
  restoreUndoSummary,
  type RestoreUndoKeptUndos,
  type RestoreUndoSummary,
} from "./restore-undo";
import {
  loadStoredSafetyUndo,
  safetyUndoSummary,
  type SafetyUndoSummary,
} from "./safety-undo";
import {
  loadStoredShoppingTripSummary,
  parseShoppingTripSummary,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
  shoppingTripSummaryExpiresAt,
  type ShoppingTripSummaryRecord,
} from "./shopping-trip";
import {
  keptUndoOutcomeToast,
  type KeptUndoCopyMeta,
  type KeptUndoOutcome,
  type KeptUndoStorage,
  type KeptUndoToastOptions,
} from "./kept-undo";

export type KeptUndoRecoveryId = KeptUndoKeyName;

export interface KeptUndoRecoveryEntry {
  id: KeptUndoRecoveryId;
  label: string;
  /** Plain words for what the Undo copy puts back. */
  restores: string;
  savedAt: string;
  expiresAt: number;
  /** Stable content identity used to detect replacement even at the same made time. */
  fingerprint: string;
  /** Recovery button, shared notice, and newest-copy wording for this copy. */
  copy: KeptUndoCopyMeta;
}

/** Copy wording for the pre-restore snapshot kept for 24 hours. */
export function restoreKeptUndoCopyMeta(
  summary: Pick<RestoreUndoSummary, "cardCount"> & { holdsOther?: boolean; otherName?: string },
): KeptUndoCopyMeta {
  const from = summary.otherName || "another device";
  const cards = `${summary.cardCount === 1 ? "card" : "cards"}${summary.holdsOther ? `, with data from ${from}` : ""}`;
  return {
    command: `Restore backup (${summary.cardCount} ${cards})`,
    notice: {
      message: `Restore backup (${summary.cardCount} ${cards}) is kept for Undo for 24 hours.`,
      actionLabel: "Undo restore",
    },
    success: {
      title: "Restore undone",
      description:
        summary.holdsOther
          ? `The data from before the last restore is back. It includes data from ${from}.`
          : "Your cards, checklist, and saved sections are back as they were before the restore.",
      tone: "success",
    },
    failureTitle: "Could not undo restore",
    failureChanged: "The saved restore snapshot can no longer be applied.",
  };
}

/** Copy wording for the one 24-hour safety copy kept before Reset All or Load Demo. */
export function safetyKeptUndoCopyMeta(
  summary: Pick<SafetyUndoSummary, "kind" | "cardCount">,
): KeptUndoCopyMeta {
  const action = summary.kind === "reset" ? "Reset All" : "Load Demo";
  const cards = summary.cardCount === 1 ? "card" : "cards";
  return {
    command: `Safety Undo (${action}, ${summary.cardCount} ${cards})`,
    notice: {
      message: `${action} safety copy (${summary.cardCount} ${cards}) is kept for Undo for 24 hours.`,
      actionLabel: `Undo ${action}`,
    },
    success: {
      title: `${action} undone`,
      description:
        "All cards, Sunday Reset checklist, and saved sections are back as they were before.",
      tone: "success",
    },
    failureTitle: "Could not undo safety copy",
    failureChanged: "The saved safety copy can no longer be applied.",
  };
}

/** Copy wording for the kept shopping trip summary. */
export function shoppingTripKeptUndoCopyMeta(
  record: Pick<ShoppingTripSummaryRecord, "summary">,
): KeptUndoCopyMeta {
  const count = record.summary.count;
  const extras = record.summary.extrasRemoved?.length ?? 0;
  const added = record.summary.added?.length ?? Math.max(0, count - extras);
  const rows = added === 1 ? "row" : "rows";
  const extraWord = extras === 1 ? "extra" : "extras";
  const label =
    extras === 0
      ? `${count} ${count === 1 ? "row" : "rows"}`
      : added === 0
        ? `${extras} ${extraWord}`
        : `${added} ${rows}, ${extras} ${extraWord}`;
  return {
    command: `Shopping trip (${label})`,
    notice: {
      message: `Shopping trip (${label}) is kept for Undo for 24 hours.`,
      actionLabel: "Undo trip",
    },
    success: {
      title: "Shopping trip undone",
      description: "The trip rows and stock are back as they were.",
      tone: "success",
    },
    failureTitle: "Could not undo shopping trip",
    failureChanged:
      extras > 0 && added === 0
        ? "Shopping extras changed after this trip."
        : "Pantry stock changed after this trip.",
  };
}

type RawKeptUndoField = keyof RestoreUndoKeptUndos;

interface RawKeptSlot {
  field: RawKeptUndoField;
  key: string;
  parse: (raw: string, now: Date) => unknown | null;
}

const RAW_KEPT_SLOTS: RawKeptSlot[] = [
  ...KEPT_UNDO_SLOTS.map((slot) => ({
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
    cardSnooze: null,
    pantryAdd: null,
    bulkCards: null,
    reviewBulkMove: null,
    shoppingExtra: null,
    bulkPantry: null,
    pantryMerge: null,
    cardMerge: null,
    pantryWeekPlan: null,
    shoppingOrder: null,
    itemHistoryRestore: null,
    shoppingTrip: null,
    shoppingTripArchive: null,
    itemHistoryClear: null,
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

/** One list order for Recovery, notices, and Undo all: newest copy first. */
export function compareKeptUndoNewestFirst(
  a: { id: string; savedAt: string },
  b: { id: string; savedAt: string },
): number {
  const savedDiff = Date.parse(b.savedAt) - Date.parse(a.savedAt);
  return savedDiff !== 0 ? savedDiff : a.id.localeCompare(b.id);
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

  const safety = loadStoredSafetyUndo(storage, now);
  if (safety) {
    const summary = safetyUndoSummary(safety);
    entries.push({
      id: "safety",
      label: "Safety undo",
      restores:
        "Cards, Sunday Reset checklist, and saved sections from before the last Reset All or Load Demo",
      savedAt: summary.savedAt,
      expiresAt: summary.expiresAt,
      fingerprint: keptUndoContentFingerprint("safety", safety),
      copy: safetyKeptUndoCopyMeta(summary),
    });
  }

  const restore = loadStoredRestoreUndo(storage, now);
  if (restore) {
    const summary = restoreUndoSummary(restore);
    entries.push({
      id: "restore",
      label: "Restore undo",
      restores: `Cards, Sunday Reset checklist, and saved sections from before the last restore${summary.holdsOther ? `, which include data from ${summary.otherName || "another device"}` : ""}`,
      savedAt: summary.savedAt,
      expiresAt: summary.expiresAt,
      fingerprint: keptUndoContentFingerprint("restore", restore),
      copy: restoreKeptUndoCopyMeta(summary),
    });
  }

  for (const slot of KEPT_UNDO_SLOTS) {
    const record = slot.store.load(storage, now);
    if (!record) continue;
    const recovery = slot.recovery(record);
    entries.push({
      id: slot.id,
      label: recovery.label,
      restores: recovery.restores,
      savedAt: slot.store.savedAt(record),
      expiresAt: slot.store.expiresAt(record),
      fingerprint: keptUndoContentFingerprint(slot.id, record),
      copy: slot.copy(record),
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
      fingerprint: keptUndoContentFingerprint("shoppingTrip", trip),
      copy: shoppingTripKeptUndoCopyMeta(trip),
    });
  }

  return entries.sort(compareKeptUndoNewestFirst);
}

/** Plain time when a kept copy was made, such as “Made Dec 24, 11:30 PM”. */
export function formatKeptUndoMadeAt(savedAt: string): string {
  const date = parseIso(savedAt);
  if (!date) return "Made at an unknown time";
  return `Made ${formatShortDate(date)}, ${formatTime(date)}`;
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

/** Clear-log slot wording for a toast, independent of the current saved copy. */
export function clearKeptUndoCopyMeta(
  id: KeptClearSlotId,
  count = 0,
): KeptUndoCopyMeta {
  const slot = keptUndoSlot(id);
  if (slot.kind !== "clear") throw new Error(`clear slot expected for ${id}`);
  return slot.copyForCount(count);
}

/** One toast for a clear-log Undo click, using the same reason text as Recovery. */
export function clearKeptUndoOutcomeToast(
  id: KeptClearSlotId,
  count: number,
  outcome: KeptUndoOutcome,
): KeptUndoToastOptions {
  return keptUndoOutcomeToast(outcome, clearKeptUndoCopyMeta(id, count));
}

/** Clears all stored kept Undo copies, including the restore copy. */
export function clearAllStoredKeptUndos(
  storage: Pick<KeptUndoStorage, "removeItem"> | null,
  onRemoved?: (key: string) => void,
): void {
  if (!storage) return;
  for (const key of Object.values(KEPT_UNDO_KEYS)) {
    try {
      storage.removeItem(key);
    } catch {
      // Storage may be blocked; the live copy still clears.
    }
    onRemoved?.(key);
  }
}
