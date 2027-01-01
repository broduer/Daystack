import { z } from "zod";
import {
  backupExtrasFromLocal,
  backupStorageWriteForSection,
  type BackupStorageWrite,
  type LocalBackupState,
} from "./backup-restore";
import {
  isKeptUndoActive,
  keptUndoExpiresAt,
  readStoredKeptUndo,
  removeStoredKeptUndo,
  type KeptUndoStorage,
} from "./kept-undo";
import {
  parseBackup,
  serializeBackup,
  type ParsedBackup,
  type PersistedState,
  type ResetState,
} from "./storage";
import type { Item } from "./types";
import { emptyPantryWeekPlan } from "./pantry-week-plan";
import { emptyShoppingOrder } from "./shopping-order";

export const RESTORE_UNDO_STORAGE_KEY = "daystack:restore-undo:v1";

export interface RestoreUndoSnapshot {
  items: Item[];
  reset: ResetState;
  sections: LocalBackupState;
}

export interface RestoreUndoKeptUndos {
  /** Raw kept Undo copies from just before the restore, or null when none existed. */
  reviewLog: string | null;
  reminderHistory: string | null;
  focusHistory: string | null;
  deletedItem: string | null;
  restock: string | null;
  shoppingRow: string | null;
  cardEdit: string | null;
  repeat: string | null;
  cardComplete: string | null;
  cardSplit: string | null;
  cardSnooze: string | null;
  pantryAdd: string | null;
  bulkCards: string | null;
  reviewBulkMove: string | null;
  shoppingExtra: string | null;
  bulkPantry: string | null;
  pantryMerge: string | null;
  cardMerge: string | null;
  pantryWeekPlan: string | null;
  shoppingOrder: string | null;
  itemHistoryRestore: string | null;
  shoppingTrip: string | null;
  shoppingTripArchive: string | null;
  itemHistoryClear: string | null;
}

export interface RestoreUndoRecord {
  /** ISO time just before the confirmed restore. The kept Undo lasts 24 hours. */
  savedAt: string;
  snapshot: RestoreUndoSnapshot;
  keptUndos: RestoreUndoKeptUndos;
}

export interface RestoreUndoSummary {
  savedAt: string;
  expiresAt: number;
  cardCount: number;
}

export interface RestoreUndoApplyHooks {
  applyMain(items: Item[], reset: ResetState): void;
  applySections(sections: LocalBackupState): void;
  writeStorage(key: string, value: string): void;
  /** Restores the cleared-log Undo copies that existed before the restore. */
  applyKeptUndos?(keptUndos: RestoreUndoKeptUndos): void;
}

export const EMPTY_RESTORE_KEPT_UNDOS: RestoreUndoKeptUndos = {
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

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const keptUndoRawSchema = z.string().max(500_000).nullable();

const keptUndosFileSchema = z.object({
  reviewLog: keptUndoRawSchema.optional(),
  reminderHistory: keptUndoRawSchema.optional(),
  focusHistory: keptUndoRawSchema.optional(),
  deletedItem: keptUndoRawSchema.optional(),
  restock: keptUndoRawSchema.optional(),
  shoppingRow: keptUndoRawSchema.optional(),
  cardEdit: keptUndoRawSchema.optional(),
  repeat: keptUndoRawSchema.optional(),
  cardComplete: keptUndoRawSchema.optional(),
  cardSplit: keptUndoRawSchema.optional(),
  cardSnooze: keptUndoRawSchema.optional(),
  pantryAdd: keptUndoRawSchema.optional(),
  bulkCards: keptUndoRawSchema.optional(),
  reviewBulkMove: keptUndoRawSchema.optional(),
  shoppingExtra: keptUndoRawSchema.optional(),
  bulkPantry: keptUndoRawSchema.optional(),
  pantryMerge: keptUndoRawSchema.optional(),
  cardMerge: keptUndoRawSchema.optional(),
  pantryWeekPlan: keptUndoRawSchema.optional(),
  shoppingOrder: keptUndoRawSchema.optional(),
  itemHistoryRestore: keptUndoRawSchema.optional(),
  shoppingTrip: keptUndoRawSchema.optional(),
  shoppingTripArchive: keptUndoRawSchema.optional(),
  itemHistoryClear: keptUndoRawSchema.optional(),
});

const restoreUndoFileSchema = z.object({
  version: z.literal(1),
  savedAt: isoString,
  backup: z.unknown(),
  keptUndos: keptUndosFileSchema.optional(),
});

function normalizeKeptUndos(
  value: z.infer<typeof keptUndosFileSchema> | undefined,
): RestoreUndoKeptUndos {
  return {
    reviewLog: value?.reviewLog ?? null,
    reminderHistory: value?.reminderHistory ?? null,
    focusHistory: value?.focusHistory ?? null,
    deletedItem: value?.deletedItem ?? null,
    restock: value?.restock ?? null,
    shoppingRow: value?.shoppingRow ?? null,
    cardEdit: value?.cardEdit ?? null,
    repeat: value?.repeat ?? null,
    cardComplete: value?.cardComplete ?? null,
    cardSplit: value?.cardSplit ?? null,
    cardSnooze: value?.cardSnooze ?? null,
    pantryAdd: value?.pantryAdd ?? null,
    bulkCards: value?.bulkCards ?? null,
    reviewBulkMove: value?.reviewBulkMove ?? null,
    shoppingExtra: value?.shoppingExtra ?? null,
    bulkPantry: value?.bulkPantry ?? null,
    pantryMerge: value?.pantryMerge ?? null,
    cardMerge: value?.cardMerge ?? null,
    pantryWeekPlan: value?.pantryWeekPlan ?? null,
    shoppingOrder: value?.shoppingOrder ?? null,
    itemHistoryRestore: value?.itemHistoryRestore ?? null,
    shoppingTrip: value?.shoppingTrip ?? null,
    shoppingTripArchive: value?.shoppingTripArchive ?? null,
    itemHistoryClear: value?.itemHistoryClear ?? null,
  };
}

export function fullSectionsFromBackup(parsed: ParsedBackup): LocalBackupState | null {
  if (
    parsed.focusHistory === null ||
    parsed.savedSearches === null ||
    parsed.itemHistory === null ||
    parsed.reminderHistory === null ||
    parsed.restockState === null ||
    parsed.shoppingState === null ||
    parsed.reviewMoveLog === null ||
    parsed.focusGoalMinutes === null ||
    parsed.heatmapRange === null ||
    parsed.calendarReminderMinutes === null
  ) {
    return null;
  }
  return {
    focusHistory: parsed.focusHistory,
    savedSearches: parsed.savedSearches,
    itemHistory: parsed.itemHistory,
    reminderHistory: parsed.reminderHistory,
    restockState: parsed.restockState,
    shoppingState: parsed.shoppingState,
    // Older snapshots kept before shopping extras existed load with an empty list.
    shoppingExtras: parsed.shoppingExtras ?? { extras: [] },
    reviewMoveLog: parsed.reviewMoveLog,
    focusGoalMinutes: parsed.focusGoalMinutes,
    heatmapRange: parsed.heatmapRange,
    calendarReminderMinutes: parsed.calendarReminderMinutes,
    // Older restore snapshots kept before these sections load with empty copies.
    weekPlan: parsed.weekPlan ?? emptyPantryWeekPlan(),
    shoppingOrder: parsed.shoppingOrder ?? emptyShoppingOrder(),
    ...(parsed.weekDigestArchive ? { weekDigestArchive: parsed.weekDigestArchive } : {}),
    ...(parsed.shoppingTripArchive ? { shoppingTripArchive: parsed.shoppingTripArchive } : {}),
  };
}

/** Captures the complete state just before a confirmed restore. */
export function createRestoreUndoRecord(
  state: PersistedState,
  sections: LocalBackupState,
  now: Date = new Date(),
  keptUndos: RestoreUndoKeptUndos = EMPTY_RESTORE_KEPT_UNDOS,
): RestoreUndoRecord {
  const savedAt = now.toISOString();
  const raw = serializeBackup(
    { items: state.items, reset: state.reset },
    now,
    backupExtrasFromLocal(sections),
  );
  const parsed = parseBackup(raw, now);
  const allSections = parsed ? fullSectionsFromBackup(parsed) : null;
  if (!parsed || !allSections) {
    throw new Error("Could not build the restore Undo snapshot.");
  }
  return {
    savedAt,
    snapshot: {
      items: JSON.parse(JSON.stringify(parsed.items)) as Item[],
      reset: JSON.parse(JSON.stringify(parsed.reset)) as ResetState,
      sections: JSON.parse(JSON.stringify(allSections)) as LocalBackupState,
    },
    keptUndos: normalizeKeptUndos(keptUndos),
  };
}

export function restoreUndoExpiresAt(record: Pick<RestoreUndoRecord, "savedAt">): number {
  return keptUndoExpiresAt(record.savedAt);
}

export function isRestoreUndoActive(record: Pick<RestoreUndoRecord, "savedAt">, now: Date): boolean {
  return isKeptUndoActive(record.savedAt, now);
}

export function restoreUndoSummary(record: RestoreUndoRecord): RestoreUndoSummary {
  return {
    savedAt: record.savedAt,
    expiresAt: restoreUndoExpiresAt(record),
    cardCount: record.snapshot.items.length,
  };
}

export function serializeRestoreUndo(record: RestoreUndoRecord): string {
  const savedAt = new Date(record.savedAt);
  if (Number.isNaN(savedAt.getTime())) throw new Error("Invalid restore Undo time.");
  const backup = JSON.parse(
    serializeBackup(
      { items: record.snapshot.items, reset: record.snapshot.reset },
      savedAt,
      backupExtrasFromLocal(record.snapshot.sections),
    ),
  ) as unknown;
  return JSON.stringify({
    version: 1,
    savedAt: savedAt.toISOString(),
    backup,
    keptUndos: record.keptUndos,
  });
}

/** Parses a stored restore-Undo snapshot and returns null when it is bad or older than 24 hours. */
export function parseRestoreUndo(
  raw: string | null,
  now: Date = new Date(),
): RestoreUndoRecord | null {
  if (!raw) return null;
  try {
    const parsed = restoreUndoFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    if (!isKeptUndoActive(parsed.data.savedAt, now)) return null;
    const backup = parseBackup(JSON.stringify(parsed.data.backup), now);
    const sections = backup ? fullSectionsFromBackup(backup) : null;
    if (!backup || !sections) return null;
    const record: RestoreUndoRecord = {
      savedAt: new Date(parsed.data.savedAt).toISOString(),
      snapshot: {
        items: backup.items,
        reset: backup.reset,
        sections,
      },
      keptUndos: normalizeKeptUndos(parsed.data.keptUndos),
    };
    return isRestoreUndoActive(record, now) ? record : null;
  } catch {
    return null;
  }
}

/** Reads a kept restore-Undo record and removes a malformed or expired value from storage. */
export function loadStoredRestoreUndo(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): RestoreUndoRecord | null {
  return readStoredKeptUndo(storage, RESTORE_UNDO_STORAGE_KEY, parseRestoreUndo, now);
}

/** Saves a pre-restore snapshot. A later restore overwrites any earlier saved copy. */
export function persistStoredRestoreUndo(
  storage: Pick<KeptUndoStorage, "setItem"> | null,
  record: RestoreUndoRecord,
): void {
  if (!storage) return;
  storage.setItem(RESTORE_UNDO_STORAGE_KEY, serializeRestoreUndo(record));
}

export function clearStoredRestoreUndo(
  storage: Pick<KeptUndoStorage, "removeItem"> | null | undefined,
): void {
  removeStoredKeptUndo(storage, RESTORE_UNDO_STORAGE_KEY);
}

/** Storage writes for the five sections kept outside AppProvider state. */
export function restoreUndoStorageWrites(sections: LocalBackupState): BackupStorageWrite[] {
  const ids = [
    "focusHistory",
    "savedSearches",
    "focusGoalMinutes",
    "heatmapRange",
    "calendarReminderMinutes",
    "weekDigestArchive",
    "shoppingTripArchive",
  ] as const;
  const writes: BackupStorageWrite[] = [];
  for (const id of ids) {
    if (id === "weekDigestArchive" && sections.weekDigestArchive === undefined) continue;
    if (id === "shoppingTripArchive" && sections.shoppingTripArchive === undefined) continue;
    const write = backupStorageWriteForSection(id, sections);
    if (write) writes.push(write);
  }
  return writes;
}

/** Applies every card, checklist, and section in a restore-Undo snapshot. */
export function applyRestoreUndoRecord(record: RestoreUndoRecord, hooks: RestoreUndoApplyHooks): void {
  hooks.applyMain(record.snapshot.items, record.snapshot.reset);
  hooks.applySections(record.snapshot.sections);
  for (const write of restoreUndoStorageWrites(record.snapshot.sections)) {
    hooks.writeStorage(write.key, write.value);
  }
  hooks.applyKeptUndos?.(record.keptUndos);
}

/**
 * Undoes the last confirmed restore when its saved copy is still inside the
 * 24-hour window, then clears that saved copy.
 */
export function undoStoredRestore(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  hooks: RestoreUndoApplyHooks,
  now: Date = new Date(),
): boolean {
  const record = loadStoredRestoreUndo(storage, now);
  if (!record) return false;
  applyRestoreUndoRecord(record, hooks);
  clearStoredRestoreUndo(storage);
  return true;
}
