"use client";

import * as React from "react";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import { nextKeptUndoExpiryDelay } from "@/lib/kept-undo-batch";
import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { measureOldKeptUndoCopies } from "@/lib/kept-undo-old-copies";
import { skippedUndoAllCopyKey } from "@/lib/kept-undo-skipped";
import type {
  KeptUndoBatchCheck,
  KeptUndoRecoveryApp,
  KeptUndoRecoveryToast,
} from "@/components/use-kept-undo-batch";
import {
  useKeptUndoBatchController,
  useKeptUndoBatchState,
} from "@/components/use-kept-undo-batch-controller";
import { useKeptUndoClearActions } from "@/components/use-kept-undo-clear-actions";
import { useKeptUndoCrossTab } from "@/components/use-kept-undo-cross-tab";
import { useKeptUndoPendingRun } from "@/components/use-kept-undo-pending-run";
import { useKeptUndoSkipActions } from "@/components/use-kept-undo-skip-actions";
import { useKeptUndoSkipSync } from "@/components/use-kept-undo-skip-sync";
import { SHOPPING_TRIP_SUMMARY_CHANGED_EVENT } from "@/lib/shopping-trip";

export type { PreviewDroppedCopy } from "@/lib/kept-undo-batch";
export type { UndoAllCandidate } from "@/components/use-kept-undo-pending-run";
export type {
  KeptUndoBatchCheck,
  KeptUndoRecoveryApp,
  KeptUndoRecoveryToast,
} from "@/components/use-kept-undo-batch";

export interface UseKeptUndoRecoveryOptions {
  app: KeptUndoRecoveryApp | null;
  toastContext: KeptUndoRecoveryToast | null;
  /**
   * Fresh live check before any batch write. Every Undo all and Continue
   * action, header or preview panel, uses this same check. When omitted, all
   * entries are treated as ready (for hook tests with a mocked app).
   */
  preflightBatch?: (entries: readonly KeptUndoRecoveryEntry[]) => KeptUndoBatchCheck;
  /** Test seam: counts every Recovery list refresh. */
  loadEntries?: (
    storage: Parameters<typeof loadKeptUndoRecoveryEntries>[0],
    now: Date,
  ) => KeptUndoRecoveryEntry[];
}

/**
 * One hook for the Recovery list. It owns list refreshes and expiry timers,
 * connects the skip sync, pending Continue run, cross-tab notices, batch
 * actions, clear and Undo clear actions, and skip actions. Batch
 * orchestration, preflight checks, and the cross-tab claim live in
 * `components/use-kept-undo-batch.ts`; pure wording and matching helpers live
 * in `lib/kept-undo-batch.ts` and `lib/kept-undo-cleared.ts`; pending rules
 * live in `lib/kept-undo-pending-rules.ts`; the pending hook lives in
 * `components/use-kept-undo-pending-run.ts`, skip actions in
 * `components/use-kept-undo-skip-actions.ts`, and clear actions in
 * `components/use-kept-undo-clear-actions.ts`.
 */
export function useKeptUndoRecovery({
  app,
  toastContext,
  preflightBatch,
  loadEntries = loadKeptUndoRecoveryEntries,
}: UseKeptUndoRecoveryOptions) {
  const [entries, setEntries] = React.useState<KeptUndoRecoveryEntry[]>([]);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const entriesRef = React.useRef<KeptUndoRecoveryEntry[]>([]);
  const batchState = useKeptUndoBatchState();
  const {
    owner: batchOwner,
    message: undoAllMessage,
    dropped: batchDropped,
    undoingAllRef,
    reportStorageFull,
    setMessage: setUndoAllMessage,
    setDropped: setBatchDropped,
    clearMessage: clearBatchMessage,
    clearDropped: clearBatchDropped,
    resetResult,
  } = batchState;

  const skipSync = useKeptUndoSkipSync({
    isDeferred: () => undoingAllRef.current,
    onSaveFailed: reportStorageFull,
  });
  const { skippedCopies, updateSkipped, syncEntries } = skipSync;

  const refresh = React.useCallback(() => {
    const now = new Date();
    setNowMs(now.getTime());
    let next: KeptUndoRecoveryEntry[] = [];
    try {
      next = loadEntries(getBrowserUndoStorage(), now);
    } catch {
      next = [];
    }
    entriesRef.current = next;
    setEntries(next);
    syncEntries(next);
  }, [loadEntries, syncEntries]);

  const tokenFor = React.useCallback(
    (id: KeptUndoRecoveryId): string | null => app?.getKeptUndoCopyToken(id) ?? null,
    [app],
  );

  const skippedKeys = React.useMemo(
    () => new Set(skippedCopies.map(skippedUndoAllCopyKey)),
    [skippedCopies],
  );
  const eligibleEntries = React.useMemo(
    () =>
      entries.filter((entry) => !skippedKeys.has(skippedUndoAllCopyKey(entry))),
    [entries, skippedKeys],
  );

  React.useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const pendingRun = useKeptUndoPendingRun({
    appReady: app !== null,
    entries,
    entriesRef,
    skippedKeys,
    tokenFor,
    onRunDropped: clearBatchMessage,
    onSaveFailed: reportStorageFull,
  });
  const {
    canContinue,
    restoredPendingRun,
    pendingMessage,
    clearPendingMessage,
    endPendingRun,
    removePendingCopy,
    skipPendingCopy,
    skipAllPending,
    unskipAllPending,
    returnPendingCopy,
  } = pendingRun;

  const {
    remoteMessage,
    clearedSnapshot,
    setClearedSnapshot,
    clearRemoteNotice,
  } = useKeptUndoCrossTab({
    entriesRef,
    refresh,
    isDeferred: () => undoingAllRef.current,
    onCopyAdded: () => {
      resetResult();
      clearPendingMessage();
    },
    onRemoteMessage: clearBatchDropped,
  });

  // A new copy clears the last batch result. Removing an expired or stale
  // copy does not, so dropped-copy reasons stay readable after a timer prunes one.
  React.useEffect(() => {
    const onShoppingChanged = () => {
      if (undoingAllRef.current) return;
      resetResult();
      clearPendingMessage();
      clearRemoteNotice();
      refresh();
    };
    window.addEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onShoppingChanged);
    return () => {
      window.removeEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onShoppingChanged);
    };
  }, [refresh, clearRemoteNotice, clearPendingMessage, resetResult]);

  // Remove expired entries at their exact 24-hour boundary, not on the next tick.
  React.useEffect(() => {
    const delay = nextKeptUndoExpiryDelay(entries, Date.now());
    if (delay === null) return;
    const timer = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timer);
  }, [entries, refresh]);

  const {
    batchEntries,
    batchSkippedLabels,
    batchSkippedCopyKeys,
    announceBatchBusy,
    handleUndoAll,
    handleContinue,
  } = useKeptUndoBatchController({
    state: batchState,
    app,
    toastContext,
    preflightBatch,
    eligibleEntries,
    skippedKeys,
    tokenFor,
    refresh,
    clearRemoteNotice,
    skipSync,
    pendingRun,
  });

  const oldCopies = React.useMemo(
    () => measureOldKeptUndoCopies(getBrowserUndoStorage()),
    [entries, skippedCopies, clearedSnapshot],
  );

  const { handleClear, handleClearAll, handleUndoClear, handleClearOldCopies } =
    useKeptUndoClearActions({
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
      reportClearAllBusy: announceBatchBusy,
    });

  const handleUndoDone = React.useCallback(
    (undoneId?: KeptUndoRecoveryId) => {
      resetResult();
      clearPendingMessage();
      clearRemoteNotice();
      removePendingCopy(undoneId);
      refresh();
    },
    [clearPendingMessage, clearRemoteNotice, refresh, removePendingCopy, resetResult],
  );

  const { handleToggleSkip, handleSkipAll, handleUnskipAll } = useKeptUndoSkipActions({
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
  });

  return {
    entries,
    nowMs,
    undoAllMessage: undoAllMessage ?? pendingMessage,
    restoredPendingRun,
    remoteMessage,
    eligibleEntries,
    canContinue,
    batchEntries,
    batchSkippedLabels,
    skippedCopyKeys: skippedKeys as ReadonlySet<string>,
    batchSkippedCopyKeys,
    batchDropped,
    clearBatchDropped,
    canUndoClear: clearedSnapshot !== null,
    oldCopies,
    handleToggleSkip,
    handleSkipAll,
    handleUnskipAll,
    handleClear,
    handleClearAll,
    handleUndoClear,
    handleClearOldCopies,
    handleUndoDone,
    handleUndoAll,
    handleContinue,
  };
}
