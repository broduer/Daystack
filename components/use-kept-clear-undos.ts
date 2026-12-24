"use client";

import * as React from "react";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import { keptUndoExpiresAt, type KeptClearUndoInfo } from "@/lib/kept-undo";
import {
  clearStoredReminderClearUndo,
  createReminderClearUndoRecord,
  isReminderClearUndoActive,
  loadStoredReminderClearUndo,
  parseReminderClearUndo,
  persistStoredReminderClearUndo,
  REMINDER_CLEAR_UNDO_STORAGE_KEY,
  reminderClearUndoExpiresAt,
  type ReminderClearUndoRecord,
} from "@/lib/reminder-clear-undo";
import {
  clearReminderHistory as clearReminderHistoryEntries,
  restoreReminderHistory as restoreReminderHistoryEntries,
  type ReminderHistoryEntry,
} from "@/lib/reminder-history";
import {
  clearStoredReviewClearUndo,
  createReviewClearUndoRecord,
  isReviewClearUndoActive,
  loadStoredReviewClearUndo,
  parseReviewClearUndo,
  persistStoredReviewClearUndo,
  REVIEW_CLEAR_UNDO_STORAGE_KEY,
  reviewClearUndoExpiresAt,
  type ReviewClearUndoRecord,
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
}

/**
 * Clear and kept Undo actions for the review move log and reminder history.
 * Each snapshot lasts 24 hours in storage, so Undo still works after reload.
 */
export function useKeptClearUndos({
  getReviewEntries,
  setReviewEntries,
  getReminderEntries,
  setReminderEntries,
}: UseKeptClearUndosOptions) {
  const [reviewUndo, setReviewUndoState] = React.useState<ReviewClearUndoRecord | null>(null);
  const [reminderUndo, setReminderUndoState] = React.useState<ReminderClearUndoRecord | null>(null);
  const reviewUndoRef = React.useRef<ReviewClearUndoRecord | null>(null);
  const reminderUndoRef = React.useRef<ReminderClearUndoRecord | null>(null);

  const setReviewUndo = React.useCallback((next: ReviewClearUndoRecord | null) => {
    reviewUndoRef.current = next;
    setReviewUndoState(next);
  }, []);

  const setReminderUndo = React.useCallback((next: ReminderClearUndoRecord | null) => {
    reminderUndoRef.current = next;
    setReminderUndoState(next);
  }, []);

  // Load kept snapshots once after mount, clean expired or bad values, and follow other tabs.
  React.useEffect(() => {
    const storage = getBrowserUndoStorage();
    const now = new Date();
    setReviewUndo(loadStoredReviewClearUndo(storage, now));
    setReminderUndo(loadStoredReminderClearUndo(storage, now));

    const onStorage = (event: StorageEvent) => {
      const eventNow = new Date();
      if (event.key === REVIEW_CLEAR_UNDO_STORAGE_KEY) {
        setReviewUndo(parseReviewClearUndo(event.newValue, eventNow));
        return;
      }
      if (event.key === REMINDER_CLEAR_UNDO_STORAGE_KEY) {
        setReminderUndo(parseReminderClearUndo(event.newValue, eventNow));
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [setReviewUndo, setReminderUndo]);

  // Remove each kept snapshot at its 24-hour end.
  React.useEffect(() => {
    if (!reviewUndo) return;
    const delay = Math.max(0, reviewClearUndoExpiresAt(reviewUndo) - Date.now());
    const timer = window.setTimeout(() => {
      clearStoredReviewClearUndo(getBrowserUndoStorage());
      setReviewUndo(null);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [reviewUndo, setReviewUndo]);

  React.useEffect(() => {
    if (!reminderUndo) return;
    const delay = Math.max(0, reminderClearUndoExpiresAt(reminderUndo) - Date.now());
    const timer = window.setTimeout(() => {
      clearStoredReminderClearUndo(getBrowserUndoStorage());
      setReminderUndo(null);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [reminderUndo, setReminderUndo]);

  const clearReviewLog = React.useCallback(
    (confirmed = true) => {
      const current = getReviewEntries();
      const next = clearReviewMoveLog(current, confirmed);
      if (next === current || current.length === 0) return;
      const record = createReviewClearUndoRecord(current, new Date());
      setReviewEntries(next);
      try {
        persistStoredReviewClearUndo(getBrowserUndoStorage(), record);
      } catch (error) {
        console.warn("[daystack] Could not save the review Undo snapshot.", error);
      }
      setReviewUndo(record);
    },
    [getReviewEntries, setReviewEntries, setReviewUndo],
  );

  const undoClearReviewLog = React.useCallback((): boolean => {
    const record = reviewUndoRef.current;
    if (!record) return false;
    const storage = getBrowserUndoStorage();
    if (!isReviewClearUndoActive(record, new Date())) {
      clearStoredReviewClearUndo(storage);
      setReviewUndo(null);
      return false;
    }
    setReviewEntries(restoreReviewMoveLog(getReviewEntries(), record.entries));
    clearStoredReviewClearUndo(storage);
    setReviewUndo(null);
    return true;
  }, [getReviewEntries, setReviewEntries, setReviewUndo]);

  const clearReminderHistory = React.useCallback(
    (confirmed = true) => {
      const current = getReminderEntries();
      const next = clearReminderHistoryEntries(current, confirmed);
      if (next === current || current.length === 0) return;
      const record = createReminderClearUndoRecord(current, new Date());
      setReminderEntries(next);
      try {
        persistStoredReminderClearUndo(getBrowserUndoStorage(), record);
      } catch (error) {
        console.warn("[daystack] Could not save the reminder Undo snapshot.", error);
      }
      setReminderUndo(record);
    },
    [getReminderEntries, setReminderEntries, setReminderUndo],
  );

  const undoClearReminderHistory = React.useCallback((): boolean => {
    const record = reminderUndoRef.current;
    if (!record) return false;
    const storage = getBrowserUndoStorage();
    if (!isReminderClearUndoActive(record, new Date())) {
      clearStoredReminderClearUndo(storage);
      setReminderUndo(null);
      return false;
    }
    setReminderEntries(restoreReminderHistoryEntries(getReminderEntries(), record.entries));
    clearStoredReminderClearUndo(storage);
    setReminderUndo(null);
    return true;
  }, [getReminderEntries, setReminderEntries, setReminderUndo]);

  /** Removes both kept clear snapshots, such as on reset, demo, or backup restore. */
  const clearKeptUndos = React.useCallback(() => {
    const storage = getBrowserUndoStorage();
    clearStoredReviewClearUndo(storage);
    clearStoredReminderClearUndo(storage);
    setReviewUndo(null);
    setReminderUndo(null);
  }, [setReviewUndo, setReminderUndo]);

  const reviewLogUndo = React.useMemo<KeptClearUndoInfo | null>(
    () =>
      reviewUndo
        ? {
            count: reviewUndo.entries.length,
            clearedAt: reviewUndo.clearedAt,
            expiresAt: keptUndoExpiresAt(reviewUndo.clearedAt),
          }
        : null,
    [reviewUndo],
  );

  const reminderHistoryUndo = React.useMemo<KeptClearUndoInfo | null>(
    () =>
      reminderUndo
        ? {
            count: reminderUndo.entries.length,
            clearedAt: reminderUndo.clearedAt,
            expiresAt: keptUndoExpiresAt(reminderUndo.clearedAt),
          }
        : null,
    [reminderUndo],
  );

  return React.useMemo(
    () => ({
      reviewLogUndo,
      reminderHistoryUndo,
      clearReviewLog,
      undoClearReviewLog,
      clearReminderHistory,
      undoClearReminderHistory,
      clearKeptUndos,
    }),
    [
      reviewLogUndo,
      reminderHistoryUndo,
      clearReviewLog,
      undoClearReviewLog,
      clearReminderHistory,
      undoClearReminderHistory,
      clearKeptUndos,
    ],
  );
}
