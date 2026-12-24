"use client";

import * as React from "react";
import {
  backupExtrasFromLocal,
  readLocalBackupState,
  type RestoreChoices,
} from "@/lib/backup-restore";
import {
  commitBackupRestore,
  createBackupRestoreSession,
  type BackupRestoreSession,
} from "@/lib/backup-restore-session";
import { weekKey } from "@/lib/dates";
import type { PantryStoredSections } from "@/lib/pantry-store";
import type { ReminderHistoryEntry } from "@/lib/reminder-history";
import type { ReviewMoveLogEntry } from "@/lib/review-log";
import { clearStoredShoppingTripDraft, clearStoredShoppingTripSummary } from "@/lib/shopping-trip";
import { emptyReset, serializeBackup, type ParsedBackup, type PersistedState } from "@/lib/storage";

interface UseBackupToolsOptions {
  stateRef: { current: PersistedState };
  commit: (next: PersistedState) => void;
  getPantrySections: () => PantryStoredSections;
  setPantrySections: (sections: PantryStoredSections) => void;
  getReminderEntries: () => ReminderHistoryEntry[];
  setReminderEntries: (next: ReminderHistoryEntry[]) => void;
  getReviewEntries: () => ReviewMoveLogEntry[];
  setReviewEntries: (next: ReviewMoveLogEntry[]) => void;
  clearUndoSnapshots: () => void;
}

function readStorageValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

// Writes a restored section and notifies this same tab's providers, since
// browsers only send storage events to other tabs.
function restoreStorageValue(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
  } catch (error) {
    console.warn("[daystack] Could not restore saved data.", error);
  }
}

/**
 * Backup export, restore session snapshot, and restore apply wiring. AppProvider
 * binds the stores and state here so backup orchestration stays out of the
 * provider body.
 */
export function useBackupTools({
  stateRef,
  commit,
  getPantrySections,
  setPantrySections,
  getReminderEntries,
  setReminderEntries,
  getReviewEntries,
  setReviewEntries,
  clearUndoSnapshots,
}: UseBackupToolsOptions) {
  const exportBackup = React.useCallback((): string => {
    const now = new Date();
    const current = stateRef.current;
    const reset = current.reset.weekKey === weekKey(now) ? current.reset : emptyReset(now);
    const local = readLocalBackupState(readStorageValue, {
      pantry: getPantrySections(),
      reminderHistory: getReminderEntries(),
      reviewMoveLog: getReviewEntries(),
    });
    return serializeBackup({ items: current.items, reset }, now, backupExtrasFromLocal(local));
  }, [stateRef, getPantrySections, getReminderEntries, getReviewEntries]);

  const createRestoreSession = React.useCallback(
    (parsed: ParsedBackup, choices: RestoreChoices = {}): BackupRestoreSession => {
      const sections = readLocalBackupState(readStorageValue, {
        pantry: getPantrySections(),
        reminderHistory: getReminderEntries(),
        reviewMoveLog: getReviewEntries(),
      });
      return createBackupRestoreSession(
        parsed,
        {
          items: stateRef.current.items,
          reset: stateRef.current.reset,
          sections,
        },
        choices,
      );
    },
    [stateRef, getPantrySections, getReminderEntries, getReviewEntries],
  );

  const applyRestore = React.useCallback(
    (session: BackupRestoreSession): number | null => {
      const result = commitBackupRestore(session, {
        applyMain: (items, reset) => {
          commit({ items, reset });
          clearUndoSnapshots();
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
        writeStorage: restoreStorageValue,
      });
      return result ? result.count : null;
    },
    [
      commit,
      clearUndoSnapshots,
      setReviewEntries,
      setReminderEntries,
      setPantrySections,
    ],
  );

  return { exportBackup, createRestoreSession, applyRestore };
}
