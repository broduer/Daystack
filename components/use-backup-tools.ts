"use client";

import * as React from "react";
import {
  readLocalBackupForExport,
  readLocalBackupState,
  type BackupExportProblem,
  type RestoreChoices,
} from "@/lib/backup-restore";
import {
  commitBackupRestore,
  createBackupRestoreSession,
  type BackupRestoreSession,
} from "@/lib/backup-restore-session";
import {
  readBrowserStorageValueStrict,
  replaceBrowserStorageValues,
  restoreBrowserStorageValue,
} from "@/lib/browser-storage";
import { weekKey } from "@/lib/dates";
import type { PantryStoredSections } from "@/lib/pantry-store";
import type { PantryWeekPlan } from "@/lib/pantry-week-plan";
import type { ShoppingOrderState } from "@/lib/shopping-order";
import type { ReminderHistoryEntry } from "@/lib/reminder-history";
import { deletedCardMark, readDeletedCards, saveDeletedCards } from "@/lib/deleted-cards";
import { readDeviceNames } from "@/lib/device-names";
import type { RestoreUndoRecord } from "@/lib/restore-undo";
import type { ReviewMoveLogEntry } from "@/lib/review-log";
import { clearStoredShoppingTripDraft, clearStoredShoppingTripSummary } from "@/lib/shopping-trip";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY } from "@/lib/shopping-trip-archive";
import { emptyReset, serializeBackup, type ParsedBackup, type PersistedState } from "@/lib/storage";
import { resolveBackupRestore } from "@/lib/backup-restore";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY } from "@/lib/week-digest-archive";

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

export interface BackupExport {
  text: string;
  /** Saved rows that could not be read and are not in the file. */
  problems: BackupExportProblem[];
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
  const exportBackup = React.useCallback((device?: string | null): BackupExport => {
    const now = new Date();
    const current = stateRef.current;
    const reset = current.reset.weekKey === weekKey(now) ? current.reset : emptyReset(now);
    const { extras, problems } = readLocalBackupForExport(readBrowserStorageValueStrict, {
      pantry: getPantrySections(),
      reminderHistory: getReminderEntries(),
      reviewMoveLog: getReviewEntries(),
    });
    // A card that came back, for example by Undo, is not told to another device as deleted.
    const here = new Set(current.items.map((item) => deletedCardMark(item.id)));
    const deletedCards = readDeletedCards().filter((mark) => !here.has(mark));
    return { text: serializeBackup({ items: current.items, reset }, now, { ...extras, device, deviceName: readDeviceNames().own, deletedCards }), problems };
  }, [stateRef, getPantrySections, getReminderEntries, getReviewEntries]);

  const createRestoreSession = React.useCallback(
    (parsed: ParsedBackup, choices: RestoreChoices = {}): BackupRestoreSession => {
      const sections = readLocalBackupState(readBrowserStorageValueStrict, {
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
      let before: RestoreUndoRecord | null;
      try {
        before = session.status === "open" ? captureRestoreUndo() : null;
        if (before && session.fromOtherDevice) before = { ...before, replacedByOther: true, ...(session.otherDeviceName ? { otherName: session.otherDeviceName } : {}) };
      } catch {
        return null;
      }
      const plan = resolveBackupRestore(session.parsed, session.local.sections, session.choices);
      const archiveWrites = plan.storageWrites.filter((write) =>
        write.key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY || write.key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
      );
      if (session.status === "open" && !replaceBrowserStorageValues(archiveWrites)) return null;
      const result = commitBackupRestore(session, {
        applyMain: (items, reset) => {
          commit({ items, reset });
          if (session.addOnly) return;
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
      });
      if (!result) return null;
      if (session.deletedIds?.length) saveDeletedCards([...session.deletedIds.map(deletedCardMark), ...readDeletedCards()]);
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
