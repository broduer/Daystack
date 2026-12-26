"use client";

import * as React from "react";
import {
  getBrowserSessionStorage,
  getBrowserUndoStorage,
} from "@/lib/browser-storage";
import { resetStorageFullNotice } from "@/lib/storage-write";
import { pendingContinueRestoredMessage } from "@/lib/kept-undo-batch";
import type {
  KeptUndoRecoveryEntry,
  KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import {
  continueSkipPlanFor,
  fillPendingTokens,
  pendingCandidatesFor,
  pendingDroppedFor,
  pendingHeldCopiesOf,
  removePendingCopyUpdate,
  restorePendingRun,
  restartPendingRun,
  returnPendingCopyUpdate,
  skipAllPendingRule,
  skipPendingCopyRule,
  type ContinueSkipPlan,
  type PendingUndoAll,
  type UndoAllCandidate,
} from "@/lib/kept-undo-pending-rules";
import {
  persistStoredPendingUndoAll,
  readStoredPendingUndoAll,
  toStoredPendingUndoAll,
} from "@/lib/kept-undo-pending";
import {
  readStoredSkippedUndoAllCopies,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";

export type {
  ContinueSkipPlan,
  PendingUndoAll,
  UndoAllCandidate,
} from "@/lib/kept-undo-pending-rules";

export interface UseKeptUndoPendingRunOptions {
  /** False until the Recovery app is ready to give copy tokens. */
  appReady: boolean;
  entries: KeptUndoRecoveryEntry[];
  entriesRef: { current: KeptUndoRecoveryEntry[] };
  skippedKeys: ReadonlySet<string>;
  tokenFor: (id: KeptUndoRecoveryId) => string | null;
  /** Called when the last usable copy disappears, so other result text can clear. */
  onRunDropped?: () => void;
  /** Called when the saved pending run cannot be written to session storage. */
  onSaveFailed?: () => void;
}

export interface KeptUndoPendingRun {
  pendingUndoAll: PendingUndoAll | null;
  pendingCandidates: UndoAllCandidate[];
  /** Waiting copies whose exact copy or token no longer matches. */
  pendingDropped: UndoAllCandidate[];
  /** Skipped and stopped copies held by the pending run. */
  pendingHeldCopies: SkippedUndoAllCopy[];
  /** True while at least one usable copy waits for Continue. */
  canContinue: boolean;
  /** True when this run was rebuilt from the saved run after a reload. */
  restoredPendingRun: boolean;
  /** Plain result words owned by the pending run, or null. */
  pendingMessage: string | null;
  clearPendingMessage: () => void;
  /** Ends the run without saving any copies. */
  endPendingRun: () => void;
  /** Saves a stopped copy and the copies that still wait for Continue. */
  stopPendingAt: (
    stopped: SkippedUndoAllCopy,
    remaining: UndoAllCandidate[],
    skipped: SkippedUndoAllCopy[],
  ) => void;
  /** Removes one restored copy from the waiting run. */
  removePendingCopy: (id?: KeptUndoRecoveryId) => void;
  /**
   * Skip rule for one row: if no usable copy remains, saves every copy the
   * pending run holds into the skip list and ends the run.
   */
  skipPendingCopy: (
    nextStored: readonly SkippedUndoAllCopy[],
  ) => readonly SkippedUndoAllCopy[];
  /** Skip all: holds every pending copy and ends the run. */
  skipAllPending: (
    nextStored: readonly SkippedUndoAllCopy[],
  ) => readonly SkippedUndoAllCopy[];
  /** Unskip all restarts an open pending run with fresh tokens. */
  unskipAllPending: (entries: readonly KeptUndoRecoveryEntry[]) => boolean;
  /** Skip list and saved stopped copy for a Continue batch. */
  continueSkipPlan: (storedSkips: readonly SkippedUndoAllCopy[]) => ContinueSkipPlan;
  /** Brings one unskipped copy back into the waiting run in list order. */
  returnPendingCopy: (
    entry: KeptUndoRecoveryEntry,
    key: string,
    entries: readonly KeptUndoRecoveryEntry[],
  ) => void;
}

/**
 * One focused owner for the pending Continue run in this tab. It loads a saved
 * run once by exact copy identity, saves every change to session storage so a
 * reload can rebuild it, fills fresh copy tokens when the app is ready, owns
 * the run's plain messages, and ends the run when no usable copy remains.
 */
export function useKeptUndoPendingRun({
  appReady,
  entries,
  entriesRef,
  skippedKeys,
  tokenFor,
  onRunDropped,
  onSaveFailed,
}: UseKeptUndoPendingRunOptions): KeptUndoPendingRun {
  const [pendingUndoAll, setPendingUndoAll] = React.useState<PendingUndoAll | null>(null);
  const [pendingMessage, setPendingMessage] = React.useState<string | null>(null);
  const [restoredPendingRun, setRestoredPendingRun] = React.useState(false);
  const pendingReadyRef = React.useRef(false);
  const onSaveFailedRef = React.useRef(onSaveFailed);
  onSaveFailedRef.current = onSaveFailed;

  const clearPendingMessage = React.useCallback(() => setPendingMessage(null), []);
  const endPendingRun = React.useCallback(() => {
    setPendingUndoAll(null);
    setRestoredPendingRun(false);
  }, []);

  const stopPendingAt = React.useCallback(
    (
      stopped: SkippedUndoAllCopy,
      remaining: UndoAllCandidate[],
      skipped: SkippedUndoAllCopy[],
    ) => {
      setPendingUndoAll({ stopped, remaining, skipped });
      setRestoredPendingRun(false);
    },
    [],
  );

  const removePendingCopy = React.useCallback(
    (id?: KeptUndoRecoveryId) => {
      // One row undo removes only that copy from a pending Continue run; other
      // remaining copies stay ready for Continue.
      if (!pendingUndoAll || !id) return;
      const next = removePendingCopyUpdate(pendingUndoAll, id);
      if (next === null) {
        setPendingUndoAll(null);
        setRestoredPendingRun(false);
        return;
      }
      setPendingUndoAll(next);
    },
    [pendingUndoAll],
  );

  const pendingHeldCopies = React.useMemo(
    () => pendingHeldCopiesOf(pendingUndoAll),
    [pendingUndoAll],
  );

  const skipPendingCopy = React.useCallback(
    (nextStored: readonly SkippedUndoAllCopy[]): readonly SkippedUndoAllCopy[] => {
      const outcome = skipPendingCopyRule(pendingUndoAll, nextStored, entries, tokenFor);
      if (outcome.ended) {
        setPendingUndoAll(null);
        setRestoredPendingRun(false);
      }
      return outcome.skipped;
    },
    [entries, pendingUndoAll, tokenFor],
  );

  const skipAllPending = React.useCallback(
    (nextStored: readonly SkippedUndoAllCopy[]): readonly SkippedUndoAllCopy[] => {
      const outcome = skipAllPendingRule(pendingUndoAll, nextStored);
      if (outcome.ended) {
        setPendingUndoAll(null);
        setRestoredPendingRun(false);
      }
      return outcome.skipped;
    },
    [pendingUndoAll],
  );

  const unskipAllPending = React.useCallback(
    (activeEntries: readonly KeptUndoRecoveryEntry[]): boolean => {
      if (!pendingUndoAll) return false;
      // Every active copy goes back into the pending Continue run, including a
      // stopped copy, with a fresh token for this page load.
      setPendingUndoAll({
        stopped: null,
        remaining: restartPendingRun(activeEntries, tokenFor),
        skipped: [],
      });
      return true;
    },
    [pendingUndoAll, tokenFor],
  );

  const continueSkipPlan = React.useCallback(
    (storedSkips: readonly SkippedUndoAllCopy[]): ContinueSkipPlan =>
      continueSkipPlanFor(pendingUndoAll, storedSkips),
    [pendingUndoAll],
  );

  const returnPendingCopy = React.useCallback(
    (entry: KeptUndoRecoveryEntry, key: string, activeEntries: readonly KeptUndoRecoveryEntry[]) => {
      setPendingUndoAll((current) =>
        current
          ? returnPendingCopyUpdate(current, entry, key, activeEntries, tokenFor)
          : current,
      );
    },
    [tokenFor],
  );

  // Save the pending run in this tab whenever it changes so a reload can rebuild it.
  React.useEffect(() => {
    if (!pendingReadyRef.current) return;
    const saved = persistStoredPendingUndoAll(
      getBrowserSessionStorage(),
      toStoredPendingUndoAll(pendingUndoAll),
    );
    if (!saved) onSaveFailedRef.current?.();
    else resetStorageFullNotice();
  }, [pendingUndoAll]);

  // Rebuild a saved Continue run once, by exact copy identity, with fresh
  // tokens for this page load. Copies that changed or expired are left out.
  React.useEffect(() => {
    if (!appReady || pendingReadyRef.current) return;
    pendingReadyRef.current = true;
    const pendingStorage = getBrowserSessionStorage();
    const stored = readStoredPendingUndoAll(pendingStorage);
    if (!stored) return;
    const restored = restorePendingRun(
      stored,
      entriesRef.current,
      readStoredSkippedUndoAllCopies(getBrowserUndoStorage()),
      tokenFor,
    );
    if (!restored) {
      const saved = persistStoredPendingUndoAll(pendingStorage, null);
      if (!saved) onSaveFailedRef.current?.();
      else resetStorageFullNotice();
      return;
    }
    setPendingUndoAll(restored.pending);
    setPendingMessage(
      pendingContinueRestoredMessage(restored.waiting, restored.skippedLabels),
    );
    setRestoredPendingRun(true);
  }, [appReady, entriesRef, tokenFor]);

  const pendingCandidates = React.useMemo(
    () => pendingCandidatesFor(pendingUndoAll, entries, skippedKeys, tokenFor),
    [pendingUndoAll, entries, skippedKeys, tokenFor],
  );

  const pendingDropped = React.useMemo(
    () => pendingDroppedFor(pendingUndoAll, pendingCandidates),
    [pendingUndoAll, pendingCandidates],
  );

  const canContinue = pendingUndoAll !== null && pendingCandidates.length > 0;

  // A fresh page can rebuild the pending run before the app loads copy tokens.
  // Fill a missing token only while the exact saved copy is still active. End
  // the pending run when no usable copy remains, so no stale key stays saved.
  React.useEffect(() => {
    if (!pendingUndoAll) return;
    const next = fillPendingTokens(pendingUndoAll, entries, tokenFor);
    if (next !== pendingUndoAll) {
      setPendingUndoAll(next);
      return;
    }
    if (pendingCandidates.length === 0) {
      setPendingUndoAll(null);
      setPendingMessage(null);
      setRestoredPendingRun(false);
      onRunDropped?.();
    }
  }, [pendingUndoAll, entries, tokenFor, pendingCandidates, onRunDropped]);

  return {
    pendingUndoAll,
    pendingCandidates,
    pendingDropped,
    pendingHeldCopies,
    canContinue,
    restoredPendingRun,
    pendingMessage,
    clearPendingMessage,
    endPendingRun,
    stopPendingAt,
    removePendingCopy,
    skipPendingCopy,
    skipAllPending,
    unskipAllPending,
    continueSkipPlan,
    returnPendingCopy,
  };
}
