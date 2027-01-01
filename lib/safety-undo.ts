import { z } from "zod";
import { backupExtrasFromLocal, type LocalBackupState } from "./backup-restore";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import { normalizeDamagedRawValues } from "./damaged-data";
import {
  isKeptUndoActive,
  keptUndoExpiresAt,
  readStoredKeptUndo,
  removeStoredKeptUndo,
  type KeptUndoStorage,
} from "./kept-undo";
import {
  emptyPantryWeekPlan,
  normalizePantryWeekPlan,
  type PantryWeekPlan,
} from "./pantry-week-plan";
import {
  emptyShoppingOrder,
  parseShoppingOrderValue,
  type ShoppingOrderState,
} from "./shopping-order";
import {
  EMPTY_RESTORE_KEPT_UNDOS,
  fullSectionsFromBackup,
  restoreUndoStorageWrites,
  type RestoreUndoKeptUndos,
} from "./restore-undo";
import {
  parseBackup,
  serializeBackup,
  type ParsedBackup,
  type PersistedState,
  type ResetState,
} from "./storage";
import type { Item } from "./types";

export const SAFETY_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.safety;
export type SafetyUndoKind = "reset" | "demo";

export interface SafetyUndoSnapshot {
  items: Item[];
  reset: ResetState;
  sections: LocalBackupState;
  weekPlan: PantryWeekPlan;
  shoppingOrder: ShoppingOrderState;
}

export interface SafetyUndoRecord {
  savedAt: string;
  kind: SafetyUndoKind;
  snapshot: SafetyUndoSnapshot;
  keptUndos: RestoreUndoKeptUndos;
  /** Exact saved text of sections that could not be fully read, by storage key. */
  damagedRaw?: Record<string, string>;
}

export interface SafetyUndoSummary {
  savedAt: string;
  expiresAt: number;
  cardCount: number;
  kind: SafetyUndoKind;
}

export interface SafetyUndoApplyHooks {
  applyMain(items: Item[], reset: ResetState): void;
  applySections(sections: LocalBackupState): void;
  applyWeekPlan(plan: PantryWeekPlan): void;
  applyShoppingOrder?(order: ShoppingOrderState): void;
  writeStorage(key: string, value: string): void;
  applyKeptUndos?(keptUndos: RestoreUndoKeptUndos): void;
}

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

const safetyUndoFileSchema = z.object({
  version: z.literal(1),
  savedAt: isoString,
  kind: z.enum(["reset", "demo"]),
  backup: z.unknown(),
  weekPlan: z.unknown().optional(),
  shoppingOrder: z.unknown().optional(),
  keptUndos: keptUndosFileSchema.optional(),
  damagedRaw: z.record(z.string(), z.string()).optional(),
});

function normalizeKeptUndos(
  value: z.infer<typeof keptUndosFileSchema> | undefined,
): RestoreUndoKeptUndos {
  return {
    ...EMPTY_RESTORE_KEPT_UNDOS,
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

/** Captures every card, checklist, section, and week plan just before reset or demo. */
export function createSafetyUndoRecord(
  kind: SafetyUndoKind,
  state: PersistedState,
  sections: LocalBackupState,
  weekPlan: PantryWeekPlan,
  now: Date = new Date(),
  keptUndos: RestoreUndoKeptUndos = EMPTY_RESTORE_KEPT_UNDOS,
  shoppingOrder: ShoppingOrderState = emptyShoppingOrder(),
): SafetyUndoRecord {
  const savedAt = now.toISOString();
  const raw = serializeBackup(
    { items: state.items, reset: state.reset },
    now,
    backupExtrasFromLocal(sections),
  );
  const parsed = parseBackup(raw, now);
  const allSections = parsed ? fullSectionsFromBackup(parsed) : null;
  if (!parsed || !allSections) {
    throw new Error("Could not build the safety Undo snapshot.");
  }
  return {
    savedAt,
    kind,
    snapshot: {
      items: JSON.parse(JSON.stringify(parsed.items)) as Item[],
      reset: JSON.parse(JSON.stringify(parsed.reset)) as ResetState,
      sections: JSON.parse(JSON.stringify(allSections)) as LocalBackupState,
      weekPlan: normalizePantryWeekPlan(weekPlan),
      shoppingOrder: parseShoppingOrderValue(shoppingOrder),
    },
    keptUndos: normalizeKeptUndos(keptUndos),
  };
}

export function safetyUndoExpiresAt(record: Pick<SafetyUndoRecord, "savedAt">): number {
  return keptUndoExpiresAt(record.savedAt);
}

export function isSafetyUndoActive(record: Pick<SafetyUndoRecord, "savedAt">, now: Date): boolean {
  return isKeptUndoActive(record.savedAt, now);
}

export function safetyUndoSummary(record: SafetyUndoRecord): SafetyUndoSummary {
  return {
    savedAt: record.savedAt,
    expiresAt: safetyUndoExpiresAt(record),
    cardCount: record.snapshot.items.length,
    kind: record.kind,
  };
}

export function serializeSafetyUndo(record: SafetyUndoRecord): string {
  const savedAt = new Date(record.savedAt);
  if (Number.isNaN(savedAt.getTime())) throw new Error("Invalid safety Undo time.");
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
    kind: record.kind,
    backup,
    weekPlan: normalizePantryWeekPlan(record.snapshot.weekPlan),
    shoppingOrder: parseShoppingOrderValue(record.snapshot.shoppingOrder),
    keptUndos: record.keptUndos,
    ...(record.damagedRaw ? { damagedRaw: record.damagedRaw } : {}),
  });
}

/** Parses a stored safety copy and returns null when it is bad or older than 24 hours. */
export function parseSafetyUndo(raw: string | null, now: Date = new Date()): SafetyUndoRecord | null {
  if (!raw) return null;
  try {
    const parsed = safetyUndoFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    if (!isKeptUndoActive(parsed.data.savedAt, now)) return null;
    const backup: ParsedBackup | null = parseBackup(JSON.stringify(parsed.data.backup), now);
    const sections = backup ? fullSectionsFromBackup(backup) : null;
    if (!backup || !sections) return null;
    const record: SafetyUndoRecord = {
      savedAt: new Date(parsed.data.savedAt).toISOString(),
      kind: parsed.data.kind,
      snapshot: {
        items: backup.items,
        reset: backup.reset,
        sections,
        weekPlan: parsed.data.weekPlan === undefined
          ? emptyPantryWeekPlan()
          : normalizePantryWeekPlan(parsed.data.weekPlan),
        shoppingOrder: parsed.data.shoppingOrder === undefined
          ? emptyShoppingOrder()
          : parseShoppingOrderValue(parsed.data.shoppingOrder),
      },
      keptUndos: normalizeKeptUndos(parsed.data.keptUndos),
      ...normalizeDamagedRawValues(parsed.data.damagedRaw),
    };
    return isSafetyUndoActive(record, now) ? record : null;
  } catch {
    return null;
  }
}

export function loadStoredSafetyUndo(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): SafetyUndoRecord | null {
  return readStoredKeptUndo(storage, SAFETY_UNDO_STORAGE_KEY, parseSafetyUndo, now);
}

export function persistStoredSafetyUndo(
  storage: Pick<KeptUndoStorage, "setItem"> | null,
  record: SafetyUndoRecord,
): void {
  if (!storage) return;
  storage.setItem(SAFETY_UNDO_STORAGE_KEY, serializeSafetyUndo(record));
}

export function clearStoredSafetyUndo(
  storage: Pick<KeptUndoStorage, "removeItem"> | null | undefined,
): void {
  removeStoredKeptUndo(storage, SAFETY_UNDO_STORAGE_KEY);
}

/** Applies every card, checklist, section, and the week plan in a safety copy. */
export function applySafetyUndoRecord(record: SafetyUndoRecord, hooks: SafetyUndoApplyHooks): void {
  hooks.applyMain(record.snapshot.items, record.snapshot.reset);
  hooks.applySections(record.snapshot.sections);
  hooks.applyWeekPlan(record.snapshot.weekPlan);
  hooks.applyShoppingOrder?.(record.snapshot.shoppingOrder);
  for (const write of restoreUndoStorageWrites(record.snapshot.sections)) {
    hooks.writeStorage(write.key, write.value);
  }
  hooks.applyKeptUndos?.(record.keptUndos);
}
