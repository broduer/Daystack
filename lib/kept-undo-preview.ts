import {
  buildLocalStatePreview,
  type BackupPreviewLocal,
  type BackupRestorePreview,
} from "./backup-preview";
import type { LocalBackupState } from "./backup-restore";
import type { KeptActionRecord } from "./kept-action-undo";
import { keptUndoSlot } from "./kept-action-slots";
import { keptUndoContentFingerprint } from "./kept-undo-fingerprint";
import { isKeptUndoActive, type KeptUndoFailureReason } from "./kept-undo";
import { KEPT_UNDO_KEYS, type KeptUndoKeyName } from "./kept-undo-keys";
import { undoShoppingTrip, type PantryDataState } from "./pantry-actions";
import { parseRestoreUndo, RESTORE_UNDO_STORAGE_KEY } from "./restore-undo";
import {
  parseShoppingTripSummary,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
} from "./shopping-trip";

export type KeptUndoRecoveryKind = KeptUndoKeyName;

export type KeptUndoPreviewResult =
  | { ok: true; preview: BackupRestorePreview }
  | { ok: false; reason: KeptUndoFailureReason };

export interface KeptUndoPreviewInput {
  id: KeptUndoRecoveryKind;
  savedAt: string;
  /** Content identity from the Recovery row; detects same-time replacement. */
  fingerprint?: string;
  local: BackupPreviewLocal;
  readRaw: (key: string) => string | null;
  now?: Date;
}

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function toPantryData(local: BackupPreviewLocal): PantryDataState {
  return {
    items: cloneValue(local.items),
    restockState: cloneValue(local.sections.restockState),
    itemHistory: cloneValue(local.sections.itemHistory),
    shoppingState: cloneValue(local.sections.shoppingState),
  };
}

function fromPantryData(local: BackupPreviewLocal, data: PantryDataState): BackupPreviewLocal {
  return {
    items: data.items,
    reset: local.reset,
    sections: {
      ...local.sections,
      restockState: data.restockState,
      itemHistory: data.itemHistory,
      shoppingState: data.shoppingState,
    },
  };
}

function readRawValue(
  readRaw: (key: string) => string | null,
  key: string,
): { ok: true; raw: string | null } | { ok: false } {
  try {
    return { ok: true, raw: readRaw(key) };
  } catch {
    return { ok: false };
  }
}

function failure(reason: KeptUndoFailureReason): KeptUndoPreviewResult {
  return { ok: false, reason };
}

/**
 * Builds a read-only preview of what one kept Undo copy will restore, using
 * the same diff words as the backup restore preview. It reads storage and
 * simulates the Undo on cloned data; it never writes storage or changes app
 * state.
 */
export function buildKeptUndoPreview(input: KeptUndoPreviewInput): KeptUndoPreviewResult {
  const now = input.now ?? new Date();
  const { id, savedAt, local } = input;

  if (!isKeptUndoActive(savedAt, now)) return failure("expired");

  if (id === "restore") {
    const read = readRawValue(input.readRaw, RESTORE_UNDO_STORAGE_KEY);
    if (!read.ok) return failure("unavailable");
    if (read.raw === null) return failure("missing");
    const record = parseRestoreUndo(read.raw, now);
    if (!record) return failure("changed");
    if (record.savedAt !== savedAt) return failure("replaced");
    if (
      input.fingerprint !== undefined &&
      keptUndoContentFingerprint("restore", record) !== input.fingerprint
    ) {
      return failure("replaced");
    }
    const next: BackupPreviewLocal = {
      items: cloneValue(record.snapshot.items),
      reset: cloneValue(record.snapshot.reset),
      sections: cloneValue(record.snapshot.sections),
    };
    return { ok: true, preview: buildLocalStatePreview(local, next) };
  }

  if (id === "shoppingTrip") {
    const read = readRawValue(input.readRaw, SHOPPING_TRIP_SUMMARY_STORAGE_KEY);
    if (!read.ok) return failure("unavailable");
    if (read.raw === null) return failure("missing");
    const record = parseShoppingTripSummary(read.raw, now);
    if (!record) return failure("changed");
    if (record.completedAt !== savedAt) return failure("replaced");
    if (
      input.fingerprint !== undefined &&
      keptUndoContentFingerprint("shoppingTrip", record) !== input.fingerprint
    ) {
      return failure("replaced");
    }
    const outcome = undoShoppingTrip(toPantryData(local), record.summary.undo);
    if (!outcome.restored) return failure("changed");
    return {
      ok: true,
      preview: buildLocalStatePreview(local, fromPantryData(local, outcome.data)),
    };
  }

  const slot = keptUndoSlot(id);
  const read = readRawValue(input.readRaw, KEPT_UNDO_KEYS[id]);
  if (!read.ok) return failure("unavailable");
  if (read.raw === null) return failure("missing");
  const record = slot.store.parse(read.raw, now);
  if (!record) return failure("changed");
  if (slot.store.savedAt(record) !== savedAt) return failure("replaced");
  if (
    input.fingerprint !== undefined &&
    keptUndoContentFingerprint(id, record) !== input.fingerprint
  ) {
    return failure("replaced");
  }

  if (slot.kind === "action") {
    const payload = (record as KeptActionRecord<unknown>).payload;
    const nextData = slot.apply(toPantryData(local), payload, now);
    if (!nextData) return failure("changed");
    return {
      ok: true,
      preview: buildLocalStatePreview(local, fromPantryData(local, nextData)),
    };
  }

  let reviewMoveLog = cloneValue(local.sections.reviewMoveLog);
  let reminderHistory = cloneValue(local.sections.reminderHistory);
  let focusHistory = cloneValue(local.sections.focusHistory);
  const applied = slot.apply(
    {
      getReviewEntries: () => reviewMoveLog,
      setReviewEntries: (next) => {
        reviewMoveLog = next;
      },
      getReminderEntries: () => reminderHistory,
      setReminderEntries: (next) => {
        reminderHistory = next;
      },
      getFocusEntries: () => focusHistory,
      setFocusEntries: (next) => {
        focusHistory = next;
      },
    },
    record,
  );
  if (!applied) return failure("changed");
  const nextSections: LocalBackupState = {
    ...local.sections,
    reviewMoveLog,
    reminderHistory,
    focusHistory,
  };
  const next: BackupPreviewLocal = {
    items: local.items,
    reset: local.reset,
    sections: nextSections,
  };
  return { ok: true, preview: buildLocalStatePreview(local, next) };
}
