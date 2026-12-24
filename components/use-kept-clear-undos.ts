"use client";

import * as React from "react";
import { useKeptUndoRecord } from "@/components/use-kept-undo-record";
import {
  createFocusClearUndoRecord,
  focusClearUndoInfo,
  focusClearUndoStore,
} from "@/lib/focus-clear-undo";
import { restoreFocusHistory, type FocusLogEntry } from "@/lib/focus-log";
import { keptUndoExpiresAt, type KeptClearUndoInfo } from "@/lib/kept-undo";
import {
  createReminderClearUndoRecord,
  reminderClearUndoStore,
} from "@/lib/reminder-clear-undo";
import {
  clearReminderHistory as clearReminderHistoryEntries,
  restoreReminderHistory as restoreReminderHistoryEntries,
  type ReminderHistoryEntry,
} from "@/lib/reminder-history";
import {
  createReviewClearUndoRecord,
  reviewClearUndoStore,
} from "@/lib/review-clear-undo";
import {
  clearReviewMoveLog,
  restoreReviewMoveLog,
  type ReviewMoveLogEntry,
} from "@/lib/review-log";

interface UseKeptClearUndosOptions {
  getReviewEntries: () => ReviewMoveLogEntry[];
  setReviewEntries: (next: ReviewMoveLogEntry[]) => void;
  getReminderEntries: () => ReminderHistoryEntry[];
  setReminderEntries: (next: ReminderHistoryEntry[]) => void;
  getFocusEntries: () => FocusLogEntry[];
  setFocusEntries: (next: FocusLogEntry[]) => void;
}

/**
 * Clear and kept Undo actions for the review move log, reminder history, and
 * focus history. One kept-Undo hook serves all three slots; each snapshot lasts
 * 24 hours in storage, so Undo still works after reload.
 */
export function useKeptClearUndos({
  getReviewEntries,
  setReviewEntries,
  getReminderEntries,
  setReminderEntries,
  getFocusEntries,
  setFocusEntries,
}: UseKeptClearUndosOptions) {
  const reviewSlot = useKeptUndoRecord(reviewClearUndoStore, (record) => {
    setReviewEntries(restoreReviewMoveLog(getReviewEntries(), record.entries));
    return true;
  });
  const reminderSlot = useKeptUndoRecord(reminderClearUndoStore, (record) => {
    setReminderEntries(restoreReminderHistoryEntries(getReminderEntries(), record.entries));
    return true;
  });
  const focusSlot = useKeptUndoRecord(focusClearUndoStore, (record) => {
    setFocusEntries(restoreFocusHistory(getFocusEntries(), record.entries));
    return true;
  });

  const clearReviewLog = React.useCallback(
    (confirmed = true) => {
      const current = getReviewEntries();
      const next = clearReviewMoveLog(current, confirmed);
      if (next === current || current.length === 0) return;
      const record = createReviewClearUndoRecord(current, new Date());
      setReviewEntries(next);
      reviewSlot.save(record);
    },
    [getReviewEntries, setReviewEntries, reviewSlot.save],
  );

  const clearReminderHistory = React.useCallback(
    (confirmed = true) => {
      const current = getReminderEntries();
      const next = clearReminderHistoryEntries(current, confirmed);
      if (next === current || current.length === 0) return;
      const record = createReminderClearUndoRecord(current, new Date());
      setReminderEntries(next);
      reminderSlot.save(record);
    },
    [getReminderEntries, setReminderEntries, reminderSlot.save],
  );

  const recordFocusHistoryClear = React.useCallback(
    (entries: FocusLogEntry[]): boolean => {
      if (entries.length === 0) return false;
      const record = createFocusClearUndoRecord(entries, new Date());
      return focusSlot.save(record);
    },
    [focusSlot.save],
  );

  /** Removes all kept clear snapshots, such as on reset, demo, or backup restore. */
  const clearKeptUndos = React.useCallback(() => {
    reviewSlot.clear();
    reminderSlot.clear();
    focusSlot.clear();
  }, [reviewSlot.clear, reminderSlot.clear, focusSlot.clear]);

  const reviewLogUndo = React.useMemo<KeptClearUndoInfo | null>(
    () =>
      reviewSlot.record
        ? {
            count: reviewSlot.record.entries.length,
            clearedAt: reviewSlot.record.clearedAt,
            expiresAt: keptUndoExpiresAt(reviewSlot.record.clearedAt),
          }
        : null,
    [reviewSlot.record],
  );

  const reminderHistoryUndo = React.useMemo<KeptClearUndoInfo | null>(
    () =>
      reminderSlot.record
        ? {
            count: reminderSlot.record.entries.length,
            clearedAt: reminderSlot.record.clearedAt,
            expiresAt: keptUndoExpiresAt(reminderSlot.record.clearedAt),
          }
        : null,
    [reminderSlot.record],
  );

  const focusHistoryUndo = React.useMemo<KeptClearUndoInfo | null>(
    () => (focusSlot.record ? focusClearUndoInfo(focusSlot.record) : null),
    [focusSlot.record],
  );

  const getReviewLogUndoToken = reviewSlot.getToken;
  const getReminderHistoryUndoToken = reminderSlot.getToken;
  const getFocusHistoryUndoToken = focusSlot.getToken;

  return React.useMemo(
    () => ({
      reviewLogUndo,
      reminderHistoryUndo,
      focusHistoryUndo,
      clearReviewLog,
      undoClearReviewLog: reviewSlot.undo,
      getReviewLogUndoToken,
      clearReminderHistory,
      undoClearReminderHistory: reminderSlot.undo,
      getReminderHistoryUndoToken,
      recordFocusHistoryClear,
      undoClearFocusHistory: focusSlot.undo,
      getFocusHistoryUndoToken,
      clearKeptUndos,
    }),
    [
      reviewLogUndo,
      reminderHistoryUndo,
      focusHistoryUndo,
      clearReviewLog,
      reviewSlot.undo,
      getReviewLogUndoToken,
      clearReminderHistory,
      reminderSlot.undo,
      getReminderHistoryUndoToken,
      recordFocusHistoryClear,
      focusSlot.undo,
      getFocusHistoryUndoToken,
      clearKeptUndos,
    ],
  );
}
