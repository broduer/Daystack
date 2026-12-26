"use client";

import * as React from "react";
import {
  clearBrowserStorageValue,
  getBrowserSessionStorage,
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
} from "@/lib/browser-storage";
import { clearAllResultMessage } from "@/lib/kept-undo-clear-all";
import {
  clearAllStoredKeptUndos,
  keptUndoStorageKey,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { runWithUndoAllClaim } from "@/lib/kept-undo-batch-claim";
import {
  captureClearedUndoSnapshot,
  persistClearedUndoSnapshot,
  readClearedUndoSnapshot,
  restoreClearedUndoResultMessage,
  restoreClearedUndoSnapshot,
  type ClearedUndoSnapshot,
} from "@/lib/kept-undo-cleared";
import {
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";
import type { PreviewDroppedCopy } from "@/lib/kept-undo-batch";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import {
  clearOldKeptUndoCopies,
  clearedOldCopiesMessage,
} from "@/lib/kept-undo-old-copies";
import { KEPT_UNDO_STORAGE_FULL_MESSAGE } from "@/lib/kept-undo-storage";
import { markStorageFull, resetStorageFullNotice } from "@/lib/storage-write";

export interface UseKeptUndoClearActionsOptions {
  entriesRef: { current: KeptUndoRecoveryEntry[] };
  batchSkippedCopyKeys: ReadonlySet<string>;
  batchOwner: string;
  setClearedSnapshot: React.Dispatch<React.SetStateAction<ClearedUndoSnapshot | null>>;
  setUndoAllMessage: React.Dispatch<React.SetStateAction<string | null>>;
  setBatchDropped: React.Dispatch<React.SetStateAction<PreviewDroppedCopy[]>>;
  updateSkipped: (next: readonly SkippedUndoAllCopy[]) => void;
  refresh: () => void;
  clearRemoteNotice: () => void;
  endPendingRun: () => void;
  /** Busy notice for Clear all, which keeps the dropped-copy list visible. */
  reportClearAllBusy: () => void;
}

export interface KeptUndoClearActions {
  /** Clears one row and returns false when storage kept it on screen. */
  handleClear: (id: KeptUndoRecoveryId) => boolean;
  handleClearAll: () => void;
  /** Restores cleared copies and returns false when storage rolled it back. */
  handleUndoClear: () => boolean;
  /** Frees space by removing all stored kept Undo copies and their state. */
  handleClearOldCopies: () => void;
}

/**
 * Clear and Undo clear actions for the Recovery card. Clearing one row or all
 * rows saves a five-minute safety copy, ends any pending Continue run, and
 * clears the rows. Undo clear restores empty slots, keeps newer copies, and
 * counts only the copies the list still shows after refresh.
 */
export function useKeptUndoClearActions({
  entriesRef,
  batchSkippedCopyKeys,
  batchOwner,
  setClearedSnapshot,
  setUndoAllMessage,
  setBatchDropped,
  updateSkipped,
  refresh,
  clearRemoteNotice,
  endPendingRun,
  reportClearAllBusy,
}: UseKeptUndoClearActionsOptions): KeptUndoClearActions {
  const failStorageFull = React.useCallback(() => {
    markStorageFull();
    clearRemoteNotice();
    setUndoAllMessage(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  }, [clearRemoteNotice, setUndoAllMessage]);

  const handleClear = React.useCallback(
    (id: KeptUndoRecoveryId): boolean => {
      const storage = getBrowserUndoStorage();
      const key = keptUndoStorageKey(id);
      const snapshot = captureClearedUndoSnapshot(storage, "one", Date.now(), key);
      if (
        snapshot.copies.length > 0 &&
        !persistClearedUndoSnapshot(storage, snapshot)
      ) {
        // Keep every copy on screen when the safety copy cannot be saved.
        failStorageFull();
        return false;
      }
      setClearedSnapshot(snapshot.copies.length > 0 ? snapshot : null);
      resetStorageFullNotice();
      clearRemoteNotice();
      clearBrowserStorageValue(key);
      setUndoAllMessage(
        snapshot.copies.length > 0
          ? "Cleared 1 copy. Undo clear is ready for 5 minutes."
          : "Cleared 1 copy.",
      );
      endPendingRun();
      setBatchDropped([]);
      refresh();
      return true;
    },
    [
      clearRemoteNotice,
      endPendingRun,
      failStorageFull,
      refresh,
      setBatchDropped,
      setClearedSnapshot,
      setUndoAllMessage,
    ],
  );

  const handleClearAll = React.useCallback(() => {
    const active = entriesRef.current;
    if (active.length === 0) return;
    const skippedCount = active.filter((entry) =>
      batchSkippedCopyKeys.has(skippedUndoAllCopyKey(entry)),
    ).length;
    const storage = getBrowserUndoStorage();
    const outcome = runWithUndoAllClaim(storage, batchOwner, Date.now(), () => {
      const snapshot = captureClearedUndoSnapshot(storage, "all", Date.now());
      if (
        snapshot.copies.length > 0 &&
        !persistClearedUndoSnapshot(storage, snapshot)
      ) {
        // Keep every copy on screen when the safety copy cannot be saved.
        failStorageFull();
        return;
      }
      setClearedSnapshot(snapshot.copies.length > 0 ? snapshot : null);
      resetStorageFullNotice();
      clearRemoteNotice();
      clearAllStoredKeptUndos(storage, (key) => notifyBrowserStorageKey(key, null));
      updateSkipped([]);
      endPendingRun();
      setBatchDropped([]);
      setUndoAllMessage(clearAllResultMessage(active.length, skippedCount));
      refresh();
    });
    if (!outcome.ran) reportClearAllBusy();
  }, [
    batchOwner,
    batchSkippedCopyKeys,
    clearRemoteNotice,
    endPendingRun,
    entriesRef,
    failStorageFull,
    refresh,
    reportClearAllBusy,
    setBatchDropped,
    setClearedSnapshot,
    setUndoAllMessage,
    updateSkipped,
  ]);

  const handleUndoClear = React.useCallback(() => {
    const storage = getBrowserUndoStorage();
    const snapshot = readClearedUndoSnapshot(storage, Date.now());
    clearRemoteNotice();
    if (!snapshot) {
      setClearedSnapshot(null);
      setUndoAllMessage("No cleared copies are left to restore.");
      return true;
    }
    const result = restoreClearedUndoSnapshot(storage, snapshot);
    if (result.storageFailed) {
      // Keep the safety copy and every visible copy when storage is full.
      failStorageFull();
      return false;
    }
    persistClearedUndoSnapshot(storage, null);
    resetStorageFullNotice();
    setClearedSnapshot(null);
    if (result.skippedChanged) updateSkipped(result.skipped);
    for (const key of result.restoredKeys) {
      const copy = snapshot.copies.find((entry) => entry.key === key);
      notifyBrowserStorageKey(key, copy?.raw ?? null);
    }
    refresh();
    // A restored copy may already be past its 24-hour limit. Count only the
    // copies the list still shows after refresh.
    const activeKeys = new Set(entriesRef.current.map((entry) => keptUndoStorageKey(entry.id)));
    const visibleRestored = result.restoredKeys.filter((key) => activeKeys.has(key)).length;
    setUndoAllMessage(restoreClearedUndoResultMessage(visibleRestored, result.keptKeys.length));
    return true;
  }, [
    clearRemoteNotice,
    entriesRef,
    failStorageFull,
    refresh,
    setClearedSnapshot,
    setUndoAllMessage,
    updateSkipped,
  ]);

  const handleClearOldCopies = React.useCallback(() => {
    const storage = getBrowserUndoStorage();
    const outcome = runWithUndoAllClaim(storage, batchOwner, Date.now(), () => {
      const summary = clearOldKeptUndoCopies(storage, getBrowserSessionStorage());
      for (const key of Object.values(KEPT_UNDO_KEYS)) {
        notifyBrowserStorageKey(key, null);
      }
      resetStorageFullNotice();
      clearRemoteNotice();
      setClearedSnapshot(null);
      updateSkipped([]);
      endPendingRun();
      setBatchDropped([]);
      setUndoAllMessage(clearedOldCopiesMessage(summary));
      refresh();
    });
    if (!outcome.ran) reportClearAllBusy();
  }, [
    batchOwner,
    clearRemoteNotice,
    endPendingRun,
    refresh,
    reportClearAllBusy,
    setBatchDropped,
    setClearedSnapshot,
    setUndoAllMessage,
    updateSkipped,
  ]);

  return { handleClear, handleClearAll, handleUndoClear, handleClearOldCopies };
}
