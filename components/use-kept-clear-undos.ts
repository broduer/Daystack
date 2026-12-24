"use client";

import * as React from "react";
import { useKeptUndoSlots, type KeptUndoSlotsApi } from "@/components/use-kept-undo-slots";
import { keptUndoSlot, type KeptSlotRecord } from "@/lib/kept-action-slots";
import type { KeptClearUndoRecord } from "@/lib/kept-clear-undo";
import type { FocusLogEntry } from "@/lib/focus-log";
import { keptUndoExpiresAt, type KeptClearUndoInfo } from "@/lib/kept-undo";
import { clearReviewMoveLog, type ReviewMoveLogEntry } from "@/lib/review-log";
import {
  clearReminderHistory as clearReminderHistoryEntries,
  type ReminderHistoryEntry,
} from "@/lib/reminder-history";

export interface UseKeptClearUndosOptions {
  getReviewEntries: () => ReviewMoveLogEntry[];
  setReviewEntries: (next: ReviewMoveLogEntry[]) => void;
  getReminderEntries: () => ReminderHistoryEntry[];
  setReminderEntries: (next: ReminderHistoryEntry[]) => void;
  getFocusEntries: () => FocusLogEntry[];
  setFocusEntries: (next: FocusLogEntry[]) => void;
}

function clearInfo(record: KeptSlotRecord | null): KeptClearUndoInfo | null {
  if (!record || !("clearedAt" in record) || !("entries" in record)) return null;
  const clearRecord = record as KeptClearUndoRecord<unknown>;
  return {
    clearedAt: clearRecord.clearedAt,
    expiresAt: keptUndoExpiresAt(clearRecord.clearedAt),
    count: clearRecord.entries.length,
  };
}

/** Builds the clear-log adapter over the one kept Undo engine. */
export function useKeptClearUndoApi(
  slots: KeptUndoSlotsApi,
  {
    getReviewEntries,
    setReviewEntries,
    getReminderEntries,
    setReminderEntries,
  }: UseKeptClearUndosOptions,
) {
  const saveClear = React.useCallback(
    (id: "reviewLog" | "reminderHistory" | "focusHistory", entries: unknown[], now: Date) => {
      const slot = keptUndoSlot(id);
      if (slot.kind !== "clear") return false;
      const record = slot.buildRecord(entries, now);
      return slots.saveRecord(id, record);
    },
    [slots.saveRecord],
  );

  const clearReviewLog = React.useCallback(
    (confirmed = true) => {
      const current = getReviewEntries();
      const next = clearReviewMoveLog(current, confirmed);
      if (next === current || current.length === 0) return;
      setReviewEntries(next);
      saveClear("reviewLog", current, new Date());
    },
    [getReviewEntries, setReviewEntries, saveClear],
  );

  const clearReminderHistory = React.useCallback(
    (confirmed = true) => {
      const current = getReminderEntries();
      const next = clearReminderHistoryEntries(current, confirmed);
      if (next === current || current.length === 0) return;
      setReminderEntries(next);
      saveClear("reminderHistory", current, new Date());
    },
    [getReminderEntries, setReminderEntries, saveClear],
  );

  const recordFocusHistoryClear = React.useCallback(
    (entries: FocusLogEntry[]): boolean => {
      if (entries.length === 0) return false;
      return saveClear("focusHistory", entries, new Date());
    },
    [saveClear],
  );

  /** Removes all kept clear-log snapshots, such as on reset, demo, or backup restore. */
  const clearKeptUndos = React.useCallback(() => {
    slots.clear("reviewLog");
    slots.clear("reminderHistory");
    slots.clear("focusHistory");
  }, [slots.clear]);

  const reviewLogUndo = clearInfo(slots.getRecord("reviewLog"));
  const reminderHistoryUndo = clearInfo(slots.getRecord("reminderHistory"));
  const focusHistoryUndo = clearInfo(slots.getRecord("focusHistory"));

  const getReviewLogUndoToken = React.useCallback(
    () => slots.token("reviewLog"),
    [slots.token],
  );
  const getReminderHistoryUndoToken = React.useCallback(
    () => slots.token("reminderHistory"),
    [slots.token],
  );
  const getFocusHistoryUndoToken = React.useCallback(
    () => slots.token("focusHistory"),
    [slots.token],
  );
  const undoClearReviewLog = React.useCallback(
    (expectedSavedAt?: string) => slots.undo("reviewLog", expectedSavedAt),
    [slots.undo],
  );
  const undoClearReminderHistory = React.useCallback(
    (expectedSavedAt?: string) => slots.undo("reminderHistory", expectedSavedAt),
    [slots.undo],
  );
  const undoClearFocusHistory = React.useCallback(
    (expectedSavedAt?: string) => slots.undo("focusHistory", expectedSavedAt),
    [slots.undo],
  );

  return React.useMemo(
    () => ({
      reviewLogUndo,
      reminderHistoryUndo,
      focusHistoryUndo,
      clearReviewLog,
      undoClearReviewLog,
      getReviewLogUndoToken,
      clearReminderHistory,
      undoClearReminderHistory,
      getReminderHistoryUndoToken,
      recordFocusHistoryClear,
      undoClearFocusHistory,
      getFocusHistoryUndoToken,
      clearKeptUndos,
    }),
    [
      reviewLogUndo,
      reminderHistoryUndo,
      focusHistoryUndo,
      clearReviewLog,
      undoClearReviewLog,
      getReviewLogUndoToken,
      clearReminderHistory,
      undoClearReminderHistory,
      getReminderHistoryUndoToken,
      recordFocusHistoryClear,
      undoClearFocusHistory,
      getFocusHistoryUndoToken,
      clearKeptUndos,
    ],
  );
}

/**
 * Standalone clear-log kept Undo wrapper. AppProvider uses one shared
 * useKeptUndoSlots call and this adapter so the whole app has one owner.
 */
export function useKeptClearUndos(options: UseKeptClearUndosOptions) {
  const slots = useKeptUndoSlots({ clearAccess: options });
  return useKeptClearUndoApi(slots, options);
}
