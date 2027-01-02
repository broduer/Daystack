"use client";

import * as React from "react";
import { readLocalBackupState } from "@/lib/backup-restore";
import {
  clearBrowserStorageValue,
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
  readBrowserStorageValue,
  readBrowserStorageValueStrict,
  replaceBrowserStorageValues,
  restoreBrowserStorageValue,
  writeBrowserStorageQuietly,
} from "@/lib/browser-storage";
import { captureDamagedRawValues } from "@/lib/damaged-data";
import {
  captureKeptUndoRawValues,
  restoreKeptUndoRawValues,
} from "@/lib/kept-undo-catalog";
import { KEPT_UNDO_TTL_MS, type KeptUndoOutcome } from "@/lib/kept-undo";
import type { PantryStoredSections } from "@/lib/pantry-store";
import type { PantryWeekPlan } from "@/lib/pantry-week-plan";
import type { ShoppingOrderState } from "@/lib/shopping-order";
import type { ReminderHistoryEntry } from "@/lib/reminder-history";
import {
  undoRawWrites,
  applyRestoreUndoRecord,
  createRestoreUndoRecord,
  loadStoredRestoreUndo,
  persistStoredRestoreUndo,
  RESTORE_UNDO_STORAGE_KEY,
  restoreUndoExpiresAt,
  restoreUndoSummary,
  serializeRestoreUndo,
  type RestoreUndoRecord,
  type RestoreUndoSummary,
} from "@/lib/restore-undo";
import type { ReviewMoveLogEntry } from "@/lib/review-log";
import {
  clearStoredShoppingTripDraft,
  clearStoredShoppingTripSummary,
} from "@/lib/shopping-trip";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY } from "@/lib/shopping-trip-archive";
import type { PersistedState } from "@/lib/storage";
import { resetStorageFullNotice } from "@/lib/storage-write";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY } from "@/lib/week-digest-archive";

interface UseRestoreUndoOptions {
  stateRef: { current: PersistedState };
  commit: (next: PersistedState) => void;
  getPantrySections: () => PantryStoredSections;
  setPantrySections: (sections: PantryStoredSections) => void;
  setWeekPlan: (next: PantryWeekPlan) => void;
  setShoppingOrder: (next: ShoppingOrderState) => void;
  getReminderEntries: () => ReminderHistoryEntry[];
  setReminderEntries: (next: ReminderHistoryEntry[]) => void;
  getReviewEntries: () => ReviewMoveLogEntry[];
  setReviewEntries: (next: ReviewMoveLogEntry[]) => void;
  clearKeptUndos: () => void;
  /** Called when browser storage refuses the restore Undo copy write. */
  onSaveFailed?: () => void;
}

/**
 * Keeps the complete pre-restore state for 24 hours, exposes whether Undo is
 * available, and restores every section exactly when Undo runs.
 */
export function useRestoreUndo({
  stateRef,
  commit,
  getPantrySections,
  setPantrySections,
  setWeekPlan,
  setShoppingOrder,
  getReminderEntries,
  setReminderEntries,
  getReviewEntries,
  setReviewEntries,
  clearKeptUndos,
  onSaveFailed,
}: UseRestoreUndoOptions) {
  const [record, setRecord] = React.useState<RestoreUndoRecord | null>(null);
  const recordRef = React.useRef<RestoreUndoRecord | null>(null);
  const versionRef = React.useRef(0);
  const updateRecord = React.useCallback((next: RestoreUndoRecord | null) => {
    recordRef.current = next;
    versionRef.current += 1;
    setRecord(next);
  }, []);

  // Load a kept snapshot once after mount and follow other tabs.
  React.useEffect(() => {
    const storage = getBrowserUndoStorage();
    const load = () => {
      try {
        updateRecord(loadStoredRestoreUndo(storage, new Date()));
      } catch {
        updateRecord(null);
      }
    };
    load();
    const onStorage = (event: StorageEvent) => {
      if (event.key === RESTORE_UNDO_STORAGE_KEY) load();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [updateRecord]);

  // Remove the saved copy at its 24-hour end.
  React.useEffect(() => {
    if (!record) return;
    const delay = Math.max(0, restoreUndoExpiresAt(record) - Date.now());
    const timer = window.setTimeout(() => {
      clearBrowserStorageValue(RESTORE_UNDO_STORAGE_KEY);
      updateRecord(null);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [record, updateRecord]);

  /** Snapshots the live state at confirm time, before the restore writes anything. */
  const capture = React.useCallback((): RestoreUndoRecord => {
    const sections = readLocalBackupState(readBrowserStorageValueStrict, {
      pantry: getPantrySections(),
      reminderHistory: getReminderEntries(),
      reviewMoveLog: getReviewEntries(),
    });
    const damagedRaw = captureDamagedRawValues(readBrowserStorageValueStrict);
    const record = createRestoreUndoRecord(
      stateRef.current,
      sections,
      new Date(),
      captureKeptUndoRawValues(readBrowserStorageValue, new Date()),
    );
    // The data being saved now may itself have come from another device.
    const last = loadStoredRestoreUndo(getBrowserUndoStorage(), new Date());
    return {
      ...record,
      ...(Object.keys(damagedRaw).length > 0 ? { damagedRaw } : {}),
      ...(last?.replacedByOther || last?.holdsOther ? { holdsOther: true, ...(last.otherName ? { otherName: last.otherName } : {}) } : {}),
    };
  }, [stateRef, getPantrySections, getReminderEntries, getReviewEntries]);

  /**
   * Saves a pre-restore snapshot and only then offers Undo. If the write fails,
   * the earlier saved copy stays on screen and the caller shows one message.
   */
  const save = React.useCallback((next: RestoreUndoRecord): boolean => {
    try {
      const storage = getBrowserUndoStorage();
      if (!storage) throw new Error("Browser storage is not available.");
      persistStoredRestoreUndo(storage, next);
      notifyBrowserStorageKey(RESTORE_UNDO_STORAGE_KEY, serializeRestoreUndo(next));
      resetStorageFullNotice();
      updateRecord(next);
      return true;
    } catch (error) {
      console.warn("[daystack] Could not save the restore Undo snapshot.", error);
      onSaveFailed?.();
      return false;
    }
  }, [onSaveFailed, updateRecord]);

  const clear = React.useCallback(() => {
    clearBrowserStorageValue(RESTORE_UNDO_STORAGE_KEY);
    updateRecord(null);
  }, [updateRecord]);

  const undoWithReason = React.useCallback((expectedToken?: string): KeptUndoOutcome => {
    const storage = getBrowserUndoStorage();
    if (!storage) return { undone: false, reason: "unavailable" };
    const now = new Date();
    const raw = readBrowserStorageValue(RESTORE_UNDO_STORAGE_KEY);
    const stored = loadStoredRestoreUndo(storage, now);
    if (!stored) {
      updateRecord(null);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { savedAt?: unknown };
          const savedAt = typeof parsed.savedAt === "string" ? new Date(parsed.savedAt).getTime() : NaN;
          if (Number.isFinite(savedAt) && savedAt + KEPT_UNDO_TTL_MS <= now.getTime()) {
            return { undone: false, reason: "expired" };
          }
        } catch {
          // A bad stored value is reported as missing.
        }
      }
      return { undone: false, reason: raw ? "changed" : "missing" };
    }
    if (
      expectedToken !== undefined &&
      `${stored.savedAt}#${versionRef.current}` !== expectedToken
    ) {
      return { undone: false, reason: "replaced" };
    }
    const rawWrites = undoRawWrites(stored.snapshot.sections, stored.damagedRaw);
    if (!replaceBrowserStorageValues(rawWrites.first)) return { undone: false, reason: "unavailable" };
    applyRestoreUndoRecord(stored, {
      applyMain: (items, reset) => {
        commit({ items, reset });
        clearKeptUndos();
        clearStoredShoppingTripDraft();
        clearStoredShoppingTripSummary();
      },
      applySections: (sections) => {
        setReviewEntries(sections.reviewMoveLog);
        setReminderEntries(sections.reminderHistory);
        setPantrySections({
          itemHistory: sections.itemHistory,
          restockState: sections.restockState,
          shoppingState: sections.shoppingState,
          shoppingExtras: sections.shoppingExtras,
        });
        setWeekPlan(sections.weekPlan);
        setShoppingOrder(sections.shoppingOrder);
      },
      writeStorage: (key, value) => {
        if (key !== WEEK_DIGEST_ARCHIVE_STORAGE_KEY && key !== SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) restoreBrowserStorageValue(key, value);
      },
      applyKeptUndos: (kept) => {
        clearKeptUndos();
        restoreKeptUndoRawValues(restoreBrowserStorageValue, kept, new Date());
      },
    });
    for (const write of rawWrites.after) writeBrowserStorageQuietly(write.key, write.value);
    clearBrowserStorageValue(RESTORE_UNDO_STORAGE_KEY);
    updateRecord(null);
    return { undone: true };
  }, [
    commit,
    clearKeptUndos,
    setReviewEntries,
    setReminderEntries,
    setPantrySections,
    setWeekPlan,
    setShoppingOrder,
    updateRecord,
  ]);

  const undo = React.useCallback(
    (expectedToken?: string): boolean => undoWithReason(expectedToken).undone,
    [undoWithReason],
  );

  const getToken = React.useCallback(() => {
    const current = recordRef.current;
    return current ? `${current.savedAt}#${versionRef.current}` : null;
  }, []);

  const info = React.useMemo<RestoreUndoSummary | null>(
    () => (record ? restoreUndoSummary(record) : null),
    [record],
  );

  return React.useMemo(
    () => ({ info, capture, save, clear, undo, undoWithReason, getToken }),
    [info, capture, save, clear, undo, undoWithReason, getToken],
  );
}
