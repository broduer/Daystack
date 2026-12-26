"use client";

import * as React from "react";
import type {
  KeptUndoRecoveryEntry,
  KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import {
  addSkippedUndoAllCopy,
  skippedUndoAllCopyFrom,
  skippedUndoAllCopyKey,
  toggleSkippedUndoAllCopy,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";

export interface UseKeptUndoSkipActionsOptions {
  entries: KeptUndoRecoveryEntry[];
  skippedCopies: SkippedUndoAllCopy[];
  skippedKeys: ReadonlySet<string>;
  batchSkippedCopyKeys: ReadonlySet<string>;
  updateSkipped: (next: readonly SkippedUndoAllCopy[]) => void;
  clearRemoteNotice: () => void;
  /** Pending hook rule for one row's Skip; returns the saved skip list. */
  skipPendingCopy: (
    nextStored: readonly SkippedUndoAllCopy[],
  ) => readonly SkippedUndoAllCopy[];
  /** Pending hook rule for Skip all; returns the saved skip list. */
  skipAllPending: (
    nextStored: readonly SkippedUndoAllCopy[],
  ) => readonly SkippedUndoAllCopy[];
  /** Pending hook rule for Unskip all; true when a pending run restarted. */
  unskipAllPending: (entries: readonly KeptUndoRecoveryEntry[]) => boolean;
  /** Pending hook rule for one row's Unskip; no-op without a pending run. */
  returnPendingCopy: (
    entry: KeptUndoRecoveryEntry,
    key: string,
    entries: readonly KeptUndoRecoveryEntry[],
  ) => void;
}

export interface KeptUndoSkipActions {
  handleToggleSkip: (id: KeptUndoRecoveryId) => void;
  handleSkipAll: () => void;
  handleUnskipAll: () => void;
}

/**
 * Skip actions for the Recovery card: one row's Skip/Unskip, Skip all, and
 * Unskip all. The pending hook owns which pending copies still count and when a
 * skip ends a pending Continue run; this hook only reads the skip list, calls
 * those rules, and saves the result.
 */
export function useKeptUndoSkipActions({
  entries,
  skippedCopies,
  skippedKeys,
  batchSkippedCopyKeys,
  updateSkipped,
  clearRemoteNotice,
  skipPendingCopy,
  skipAllPending,
  unskipAllPending,
  returnPendingCopy,
}: UseKeptUndoSkipActionsOptions): KeptUndoSkipActions {
  const handleToggleSkip = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      const entry = entries.find((item) => item.id === id);
      if (!entry) return;
      clearRemoteNotice();
      const key = skippedUndoAllCopyKey(entry);
      const copy = skippedUndoAllCopyFrom(entry);

      if (!batchSkippedCopyKeys.has(key)) {
        const nextStored = toggleSkippedUndoAllCopy(skippedCopies, copy);
        updateSkipped(skipPendingCopy(nextStored));
        return;
      }

      // Unskip: remove only this exact copy from storage, then put it back in
      // the pending Continue run when one is open. Pending dropped copies are
      // not saved skips, so their Unskip only refreshes their pending token.
      const nextStored = skippedKeys.has(key)
        ? toggleSkippedUndoAllCopy(skippedCopies, copy)
        : skippedCopies;
      if (nextStored !== skippedCopies) updateSkipped(nextStored);
      returnPendingCopy(entry, key, entries);
    },
    [
      batchSkippedCopyKeys,
      clearRemoteNotice,
      entries,
      returnPendingCopy,
      skipPendingCopy,
      skippedCopies,
      skippedKeys,
      updateSkipped,
    ],
  );

  const handleSkipAll = React.useCallback(() => {
    if (entries.length === 0) return;
    clearRemoteNotice();
    let nextStored = skippedCopies;
    for (const entry of entries) {
      nextStored = addSkippedUndoAllCopy(nextStored, skippedUndoAllCopyFrom(entry));
    }
    updateSkipped(skipAllPending(nextStored));
  }, [clearRemoteNotice, entries, skipAllPending, skippedCopies, updateSkipped]);

  const handleUnskipAll = React.useCallback(() => {
    clearRemoteNotice();
    const activeKeys = new Set(entries.map(skippedUndoAllCopyKey));
    const nextStored = skippedCopies.filter(
      (copy) => !activeKeys.has(skippedUndoAllCopyKey(copy)),
    );
    const restarted = unskipAllPending(entries);
    if (nextStored.length !== skippedCopies.length || restarted) {
      updateSkipped(nextStored);
    }
  }, [
    clearRemoteNotice,
    entries,
    skippedCopies,
    unskipAllPending,
    updateSkipped,
  ]);

  return { handleToggleSkip, handleSkipAll, handleUnskipAll };
}
