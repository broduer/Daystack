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
import {
  clearBrowserStorageValue,
  readBrowserStorageValue,
  restoreBrowserStorageValue,
} from "@/lib/browser-storage";
import { weekKey } from "@/lib/dates";
import type { PantryStoredSections } from "@/lib/pantry-store";
import type { PantryWeekPlan } from "@/lib/pantry-week-plan";
import type { ShoppingOrderState } from "@/lib/shopping-order";
import type { ReminderHistoryEntry } from "@/lib/reminder-history";
import type { RestoreUndoRecord } from "@/lib/restore-undo";
import type { ReviewMoveLogEntry } from "@/lib/review-log";
import { clearStoredShoppingTripDraft, clearStoredShoppingTripSummary } from "@/lib/shopping-trip";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY } from "@/lib/shopping-trip-archive";
import { emptyReset, serializeBackup, type ParsedBackup, type PersistedState } from "@/lib/storage";

interface UseBackupToolsOptions {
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
  captureRestoreUndo: () => RestoreUndoRecord;
  saveRestoreUndo: (record: RestoreUndoRecord) => void;
}

/**
 * Backup export, restore session snapshot, and restore apply wiring. AppProvider
 * binds the stores and state here so backup orchestration stays out of the
 * provider body. A confirmed restore saves the pre-restore state for Undo.
 */
export function useBackupTools({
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
  captureRestoreUndo,
  saveRestoreUndo,
}: UseBackupToolsOptions) {
  const exportBackup = React.useCallback((): string => {
    const now = new Date();
    const current = stateRef.current;
    const reset = current.reset.weekKey === weekKey(now) ? current.reset : emptyReset(now);
    const local = readLocalBackupState(readBrowserStorageValue, {
      pantry: getPantrySections(),
      reminderHistory: getReminderEntries(),
      reviewMoveLog: getReviewEntries(),
    });
    return serializeBackup({ items: current.items, reset }, now, backupExtrasFromLocal(local));
  }, [stateRef, getPantrySections, getReminderEntries, getReviewEntries]);

  const createRestoreSession = React.useCallback(
    (parsed: ParsedBackup, choices: RestoreChoices = {}): BackupRestoreSession => {
      const sections = readLocalBackupState(readBrowserStorageValue, {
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
      // Capture the real pre-restore state right before the write gate. Undo
      // restores exactly this state; a second restore replaces the saved copy.
      const before = session.status === "open" ? captureRestoreUndo() : null;
      const result = commitBackupRestore(session, {
        applyMain: (items, reset) => {
          commit({ items, reset });
          clearKeptUndos();
          clearStoredShoppingTripDraft();
          clearStoredShoppingTripSummary();
          clearBrowserStorageValue(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY);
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
        writeStorage: restoreBrowserStorageValue,
      });
      if (!result) return null;
      if (before) saveRestoreUndo(before);
      return result.count;
    },
    [
      commit,
      clearKeptUndos,
      captureRestoreUndo,
      saveRestoreUndo,
      setReviewEntries,
      setReminderEntries,
      setPantrySections,
      setWeekPlan,
      setShoppingOrder,
    ],
  );

  return { exportBackup, createRestoreSession, applyRestore };
}
