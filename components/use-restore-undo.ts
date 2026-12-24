"use client";

import * as React from "react";
import { readLocalBackupState } from "@/lib/backup-restore";
import {
  getBrowserUndoStorage,
  readBrowserStorageValue,
  restoreBrowserStorageValue,
} from "@/lib/browser-storage";
import type { PantryStoredSections } from "@/lib/pantry-store";
import type { ReminderHistoryEntry } from "@/lib/reminder-history";
import {
  applyRestoreUndoRecord,
  clearStoredRestoreUndo,
  createRestoreUndoRecord,
  loadStoredRestoreUndo,
  persistStoredRestoreUndo,
  RESTORE_UNDO_STORAGE_KEY,
  restoreUndoExpiresAt,
  restoreUndoSummary,
  type RestoreUndoRecord,
  type RestoreUndoSummary,
} from "@/lib/restore-undo";
import {
  parseReminderClearUndo,
  REMINDER_CLEAR_UNDO_STORAGE_KEY,
} from "@/lib/reminder-clear-undo";
import type { ReviewMoveLogEntry } from "@/lib/review-log";
import {
  parseReviewClearUndo,
  REVIEW_CLEAR_UNDO_STORAGE_KEY,
} from "@/lib/review-clear-undo";
import {
  clearStoredShoppingTripDraft,
  clearStoredShoppingTripSummary,
} from "@/lib/shopping-trip";
import type { PersistedState } from "@/lib/storage";

interface UseRestoreUndoOptions {
  stateRef: { current: PersistedState };
  commit: (next: PersistedState) => void;
  getPantrySections: () => PantryStoredSections;
  setPantrySections: (sections: PantryStoredSections) => void;
  getReminderEntries: () => ReminderHistoryEntry[];
  setReminderEntries: (next: ReminderHistoryEntry[]) => void;
  getReviewEntries: () => ReviewMoveLogEntry[];
  setReviewEntries: (next: ReviewMoveLogEntry[]) => void;
  clearKeptUndos: () => void;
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
  getReminderEntries,
  setReminderEntries,
  getReviewEntries,
  setReviewEntries,
  clearKeptUndos,
}: UseRestoreUndoOptions) {
  const [record, setRecord] = React.useState<RestoreUndoRecord | null>(null);

  // Load a kept snapshot once after mount and follow other tabs.
  React.useEffect(() => {
    const storage = getBrowserUndoStorage();
    const load = () => {
      try {
        setRecord(loadStoredRestoreUndo(storage, new Date()));
      } catch {
        setRecord(null);
      }
    };
    load();
    const onStorage = (event: StorageEvent) => {
      if (event.key === RESTORE_UNDO_STORAGE_KEY) load();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Remove the saved copy at its 24-hour end.
  React.useEffect(() => {
    if (!record) return;
    const delay = Math.max(0, restoreUndoExpiresAt(record) - Date.now());
    const timer = window.setTimeout(() => {
      clearStoredRestoreUndo(getBrowserUndoStorage());
      setRecord(null);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [record]);

  /** Snapshots the live state at confirm time, before the restore writes anything. */
  const capture = React.useCallback((): RestoreUndoRecord => {
    const sections = readLocalBackupState(readBrowserStorageValue, {
      pantry: getPantrySections(),
      reminderHistory: getReminderEntries(),
      reviewMoveLog: getReviewEntries(),
    });
    return createRestoreUndoRecord(stateRef.current, sections, new Date(), {
      reviewLog: readBrowserStorageValue(REVIEW_CLEAR_UNDO_STORAGE_KEY),
      reminderHistory: readBrowserStorageValue(REMINDER_CLEAR_UNDO_STORAGE_KEY),
    });
  }, [stateRef, getPantrySections, getReminderEntries, getReviewEntries]);

  /**
   * Saves a pre-restore snapshot and only then offers Undo. If the write fails,
   * the earlier saved copy is removed too, so Undo never points at stale state.
   */
  const save = React.useCallback((next: RestoreUndoRecord): boolean => {
    try {
      const storage = getBrowserUndoStorage();
      if (!storage) throw new Error("Browser storage is not available.");
      persistStoredRestoreUndo(storage, next);
      setRecord(next);
      return true;
    } catch (error) {
      console.warn("[daystack] Could not save the restore Undo snapshot.", error);
      try {
        clearStoredRestoreUndo(getBrowserUndoStorage());
      } catch {
        // Storage is already failing; the copy was never offered.
      }
      setRecord(null);
      return false;
    }
  }, []);

  const clear = React.useCallback(() => {
    clearStoredRestoreUndo(getBrowserUndoStorage());
    setRecord(null);
  }, []);

  const undo = React.useCallback((): boolean => {
    const storage = getBrowserUndoStorage();
    const stored = loadStoredRestoreUndo(storage, new Date());
    if (!stored) {
      setRecord(null);
      return false;
    }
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
        });
      },
      writeStorage: restoreBrowserStorageValue,
      applyKeptUndos: (kept) => {
        clearKeptUndos();
        const now = new Date();
        if (kept.reviewLog && parseReviewClearUndo(kept.reviewLog, now)) {
          restoreBrowserStorageValue(REVIEW_CLEAR_UNDO_STORAGE_KEY, kept.reviewLog);
        }
        if (kept.reminderHistory && parseReminderClearUndo(kept.reminderHistory, now)) {
          restoreBrowserStorageValue(REMINDER_CLEAR_UNDO_STORAGE_KEY, kept.reminderHistory);
        }
      },
    });
    clearStoredRestoreUndo(storage);
    setRecord(null);
    return true;
  }, [commit, clearKeptUndos, setReviewEntries, setReminderEntries, setPantrySections]);

  const info = React.useMemo<RestoreUndoSummary | null>(
    () => (record ? restoreUndoSummary(record) : null),
    [record],
  );

  return React.useMemo(
    () => ({ info, capture, save, clear, undo }),
    [info, capture, save, clear, undo],
  );
}
