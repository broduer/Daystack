"use client";

import * as React from "react";
import { useKeptUndoBatch, type KeptUndoBatch } from "@/components/use-kept-undo-batch";
import type { KeptUndoSkipSync } from "@/components/use-kept-undo-skip-sync";
import type { KeptUndoPendingRun } from "@/components/use-kept-undo-pending-run";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import {
  copyKey,
  type KeptUndoBatchCheck,
  type KeptUndoRecoveryApp,
  type KeptUndoRecoveryToast,
  type PreviewDroppedCopy,
} from "@/lib/kept-undo-batch";
import type {
  KeptUndoBatchController,
  KeptUndoBatchPreflight,
} from "@/lib/kept-undo-batch-controller";
import { createUndoAllClaimOwner, runWithUndoAllClaim } from "@/lib/kept-undo-batch-claim";
import type { KeptUndoRecoveryEntry, KeptUndoRecoveryId } from "@/lib/kept-undo-catalog";
import { KEPT_UNDO_STORAGE_FULL_MESSAGE } from "@/lib/kept-undo-storage";
import { markStorageFull } from "@/lib/storage-write";

function defaultBatchCheck(entries: readonly KeptUndoRecoveryEntry[]): KeptUndoBatchCheck {
  return {
    ready: entries.map((entry) => ({
      id: entry.id,
      savedAt: entry.savedAt,
      fingerprint: entry.fingerprint,
    })),
    dropped: [],
  };
}

export interface KeptUndoBatchState {
  owner: string;
  message: string | null;
  dropped: PreviewDroppedCopy[];
  undoingAllRef: React.MutableRefObject<boolean>;
  reportStorageFull: () => void;
  setMessage: React.Dispatch<React.SetStateAction<string | null>>;
  setDropped: React.Dispatch<React.SetStateAction<PreviewDroppedCopy[]>>;
  clearMessage: () => void;
  clearDropped: () => void;
  resetResult: () => void;
}

/**
 * Batch-owned UI state: the result line, dropped-copy reasons, the running
 * flag, and the claim owner. Recovery reads and clears this state; the
 * controller hook below owns its use.
 */
export function useKeptUndoBatchState(): KeptUndoBatchState {
  const [message, setMessage] = React.useState<string | null>(null);
  const [dropped, setDropped] = React.useState<PreviewDroppedCopy[]>([]);
  const [owner] = React.useState(createUndoAllClaimOwner);
  const undoingAllRef = React.useRef(false);
  const reportStorageFull = React.useCallback(() => {
    markStorageFull();
    setMessage(KEPT_UNDO_STORAGE_FULL_MESSAGE);
  }, []);
  const clearMessage = React.useCallback(() => setMessage(null), []);
  const clearDropped = React.useCallback(() => setDropped([]), []);
  const resetResult = React.useCallback(() => {
    setMessage(null);
    setDropped([]);
  }, []);
  return {
    owner,
    message,
    dropped,
    undoingAllRef,
    reportStorageFull,
    setMessage,
    setDropped,
    clearMessage,
    clearDropped,
    resetResult,
  };
}

export interface KeptUndoBatchControllerOptions {
  state: KeptUndoBatchState;
  app: KeptUndoRecoveryApp | null;
  toastContext: KeptUndoRecoveryToast | null;
  preflightBatch?: (entries: readonly KeptUndoRecoveryEntry[]) => KeptUndoBatchCheck;
  eligibleEntries: KeptUndoRecoveryEntry[];
  skippedKeys: ReadonlySet<string>;
  tokenFor: (id: KeptUndoRecoveryId) => string | null;
  refresh: () => void;
  clearRemoteNotice: () => void;
  skipSync: KeptUndoSkipSync;
  pendingRun: KeptUndoPendingRun;
}

/**
 * The batch controller for Recovery. It owns the cross-tab claim, the fresh
 * preflight check, result state, and the wiring to the batch hook.
 */
export function useKeptUndoBatchController({
  state,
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
}: KeptUndoBatchControllerOptions): KeptUndoBatch {
  const runClaimed = React.useCallback(
    (run: () => void): boolean => {
      const storage = getBrowserUndoStorage();
      return runWithUndoAllClaim(storage, state.owner, Date.now(), run).ran;
    },
    [state.owner],
  );

  const preflight = React.useCallback(
    (entries: readonly KeptUndoRecoveryEntry[]): KeptUndoBatchPreflight => {
      const check = (preflightBatch ?? defaultBatchCheck)(entries);
      const readyKeys = new Set(check.ready.map(copyKey));
      return {
        readyEntries: entries.filter((entry) => readyKeys.has(copyKey(entry))),
        dropped: check.dropped.map((copy) => ({
          label: copy.label,
          description: copy.description,
        })),
      };
    },
    [preflightBatch],
  );

  const controller: KeptUndoBatchController = {
    services: { app, toastContext },
    copies: {
      eligible: eligibleEntries,
      skipped: skipSync.skippedCopies,
      skippedKeys,
      pending: pendingRun.pendingUndoAll,
      candidates: pendingRun.pendingCandidates,
      droppedCandidates: pendingRun.pendingDropped,
      held: pendingRun.pendingHeldCopies,
      canContinue: pendingRun.canContinue,
    },
    actions: {
      tokenFor,
      saveSkips: skipSync.updateSkipped,
      stopAt: pendingRun.stopPendingAt,
      endPending: pendingRun.endPendingRun,
      skipPlan: pendingRun.continueSkipPlan,
      flushRemote: skipSync.flushRemote,
      clearRemoteNotice,
      refresh,
    },
    result: {
      undoingAllRef: state.undoingAllRef,
      setMessage: state.setMessage,
      setDropped: state.setDropped,
    },
    runClaimed,
    preflight,
  };

  return useKeptUndoBatch(controller);
}
