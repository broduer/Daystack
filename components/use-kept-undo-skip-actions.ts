"use client";

import * as React from "react";
import { filterPendingCandidates } from "@/lib/kept-undo-batch";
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
import type { PendingUndoAll } from "@/components/use-kept-undo-pending-run";

export interface UseKeptUndoSkipActionsOptions {
  entries: KeptUndoRecoveryEntry[];
  skippedCopies: SkippedUndoAllCopy[];
  skippedKeys: ReadonlySet<string>;
  batchSkippedCopyKeys: ReadonlySet<string>;
  pendingUndoAll: PendingUndoAll | null;
  tokenFor: (id: KeptUndoRecoveryId) => string | null;
  updateSkipped: (next: readonly SkippedUndoAllCopy[]) => void;
  clearRemoteNotice: () => void;
  endPendingRun: () => void;
  restartPendingRun: (entries: readonly KeptUndoRecoveryEntry[]) => void;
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
 * Unskip all. Skipping the last usable copy of a pending Continue run ends the
 * run and saves every copy it held. Unskip puts a copy back in the pending run
 * by exact identity, or still lets Pending dropped copies refresh their token.
 */
export function useKeptUndoSkipActions({
  entries,
  skippedCopies,
  skippedKeys,
  batchSkippedCopyKeys,
  pendingUndoAll,
  tokenFor,
  updateSkipped,
  clearRemoteNotice,
  endPendingRun,
  restartPendingRun,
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
        if (pendingUndoAll) {
          const candidatesLeft = filterPendingCandidates(pendingUndoAll.remaining, {
            entries,
            skippedKeys: new Set(nextStored.map(skippedUndoAllCopyKey)),
            pendingSkipped: pendingUndoAll.skipped,
            tokenFor,
          });
          if (candidatesLeft.length === 0) {
            // Skipping the last usable copy ends the pending Continue run and
            // saves every copy it was holding back, so no copy reappears later.
            let allSkipped = nextStored;
            for (const skippedCopy of pendingUndoAll.skipped) {
              allSkipped = addSkippedUndoAllCopy(allSkipped, skippedCopy);
            }
            if (pendingUndoAll.stopped) {
              allSkipped = addSkippedUndoAllCopy(allSkipped, pendingUndoAll.stopped);
            }
            updateSkipped(allSkipped);
            endPendingRun();
            return;
          }
        }
        updateSkipped(nextStored);
        return;
      }

      // Unskip: remove only this exact copy from storage, then put it back in
      // the pending Continue run when one is open. Pending dropped copies are
      // not saved skips, so their Unskip only refreshes their pending token.
      const nextStored = skippedKeys.has(key)
        ? toggleSkippedUndoAllCopy(skippedCopies, copy)
        : skippedCopies;
      if (nextStored !== skippedCopies) updateSkipped(nextStored);
      if (!pendingUndoAll) return;
      returnPendingCopy(entry, key, entries);
    },
    [
      batchSkippedCopyKeys,
      clearRemoteNotice,
      endPendingRun,
      entries,
      pendingUndoAll,
      returnPendingCopy,
      skippedCopies,
      skippedKeys,
      tokenFor,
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
    if (pendingUndoAll) {
      let allSkipped = nextStored;
      for (const skippedCopy of pendingUndoAll.skipped) {
        allSkipped = addSkippedUndoAllCopy(allSkipped, skippedCopy);
      }
      if (pendingUndoAll.stopped) {
        allSkipped = addSkippedUndoAllCopy(allSkipped, pendingUndoAll.stopped);
      }
      nextStored = allSkipped;
      endPendingRun();
    }
    updateSkipped(nextStored);
  }, [
    clearRemoteNotice,
    endPendingRun,
    entries,
    pendingUndoAll,
    skippedCopies,
    updateSkipped,
  ]);

  const handleUnskipAll = React.useCallback(() => {
    clearRemoteNotice();
    const activeKeys = new Set(entries.map(skippedUndoAllCopyKey));
    const nextStored = skippedCopies.filter(
      (copy) => !activeKeys.has(skippedUndoAllCopyKey(copy)),
    );
    if (nextStored.length !== skippedCopies.length || pendingUndoAll) {
      updateSkipped(nextStored);
    }
    if (pendingUndoAll) restartPendingRun(entries);
  }, [
    clearRemoteNotice,
    entries,
    pendingUndoAll,
    restartPendingRun,
    skippedCopies,
    updateSkipped,
  ]);

  return { handleToggleSkip, handleSkipAll, handleUnskipAll };
}
