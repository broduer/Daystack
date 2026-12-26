"use client";

import * as React from "react";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import {
  keptUndoFailureDescription,
  type KeptUndoAllCommand,
  type KeptUndoAllResult,
} from "@/lib/kept-undo";
import {
  batchBusyMessage,
  copyKey,
  noCopiesRestoredMessage,
  undoAllFinishedMessage,
  undoAllStoppedMessage,
  withDroppedMessage,
  type PreviewDroppedCopy,
} from "@/lib/kept-undo-batch";
import { runWithUndoAllClaim } from "@/lib/kept-undo-batch-claim";
import type {
  KeptUndoRecoveryEntry,
  KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import type {
  ContinueSkipPlan,
  PendingUndoAll,
  UndoAllCandidate,
} from "@/lib/kept-undo-pending-rules";
import {
  addSkippedUndoAllCopy,
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";
import type { ToastOptions } from "@/lib/toast-state";

export interface KeptUndoRecoveryApp {
  getKeptUndoCopyToken: (id: KeptUndoRecoveryId) => string | null;
  undoAllKeptCopies: (command: readonly KeptUndoAllCommand[]) => KeptUndoAllResult;
}

export interface KeptUndoRecoveryToast {
  toast: (options: ToastOptions) => unknown;
}

/** The part of a preflight result that a batch action needs. */
export interface KeptUndoBatchCheck {
  ready: readonly {
    id: KeptUndoRecoveryId;
    savedAt: string;
    fingerprint?: string;
  }[];
  dropped: readonly PreviewDroppedCopy[];
}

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

export interface UseKeptUndoBatchOptions {
  app: KeptUndoRecoveryApp | null;
  toastContext: KeptUndoRecoveryToast | null;
  preflightBatch?: (entries: readonly KeptUndoRecoveryEntry[]) => KeptUndoBatchCheck;
  eligibleEntries: KeptUndoRecoveryEntry[];
  skippedCopies: readonly SkippedUndoAllCopy[];
  skippedKeys: ReadonlySet<string>;
  pendingUndoAll: PendingUndoAll | null;
  pendingCandidates: UndoAllCandidate[];
  pendingDropped: UndoAllCandidate[];
  pendingHeldCopies: SkippedUndoAllCopy[];
  canContinue: boolean;
  tokenFor: (id: KeptUndoRecoveryId) => string | null;
  updateSkipped: (next: readonly SkippedUndoAllCopy[]) => void;
  stopPendingAt: (
    stopped: SkippedUndoAllCopy,
    remaining: UndoAllCandidate[],
    skipped: SkippedUndoAllCopy[],
  ) => void;
  endPendingRun: () => void;
  continueSkipPlan: (storedSkips: readonly SkippedUndoAllCopy[]) => ContinueSkipPlan;
  flushRemote: () => void;
  clearRemoteNotice: () => void;
  refresh: () => void;
  undoingAllRef: { current: boolean };
  batchOwner: string;
  setUndoAllMessage: React.Dispatch<React.SetStateAction<string | null>>;
  setBatchDropped: React.Dispatch<React.SetStateAction<PreviewDroppedCopy[]>>;
}

export interface KeptUndoBatch {
  batchEntries: KeptUndoRecoveryEntry[];
  batchSkippedLabels: string[];
  batchSkippedCopyKeys: ReadonlySet<string>;
  announceBatchBusy: () => void;
  handleUndoAll: () => void;
  handleContinue: () => void;
}

/**
 * Focused owner for Undo all and Continue: batch entries, labels, skipped
 * keys, the one cross-tab claim, the fresh preflight check, the result
 * messages, toast announcements, and the stopped-copy handoff to the pending
 * Continue run.
 */
export function useKeptUndoBatch({
  app,
  toastContext,
  preflightBatch,
  eligibleEntries,
  skippedCopies,
  skippedKeys,
  pendingUndoAll,
  pendingCandidates,
  pendingDropped,
  pendingHeldCopies,
  canContinue,
  tokenFor,
  updateSkipped,
  stopPendingAt,
  endPendingRun,
  continueSkipPlan,
  flushRemote,
  clearRemoteNotice,
  refresh,
  undoingAllRef,
  batchOwner,
  setUndoAllMessage,
  setBatchDropped,
}: UseKeptUndoBatchOptions): KeptUndoBatch {
  const batchEntries = React.useMemo(
    () => (canContinue ? pendingCandidates.map((candidate) => candidate.entry) : eligibleEntries),
    [canContinue, pendingCandidates, eligibleEntries],
  );
  const batchSkippedLabels = React.useMemo(() => {
    let copies: SkippedUndoAllCopy[] = [];
    for (const copy of skippedCopies) copies = addSkippedUndoAllCopy(copies, copy);
    if (canContinue) {
      for (const copy of pendingHeldCopies) {
        copies = addSkippedUndoAllCopy(copies, copy);
      }
    }
    const labels = copies
      .map((copy) => copy.label)
      .filter((label, index, all) => all.indexOf(label) === index);
    if (canContinue) {
      for (const candidate of pendingDropped) {
        const label = candidate.entry.label;
        if (!labels.includes(label)) labels.push(label);
      }
    }
    return labels;
  }, [canContinue, pendingDropped, pendingHeldCopies, skippedCopies]);

  const batchSkippedCopyKeys = React.useMemo(() => {
    const keys = new Set<string>(skippedKeys);
    if (canContinue) {
      for (const copy of pendingHeldCopies) keys.add(skippedUndoAllCopyKey(copy));
      for (const candidate of pendingDropped) keys.add(skippedUndoAllCopyKey(candidate.entry));
    }
    return keys as ReadonlySet<string>;
  }, [skippedKeys, canContinue, pendingHeldCopies, pendingDropped]);

  const announceBatchBusy = React.useCallback(() => {
    const message = batchBusyMessage();
    setUndoAllMessage(message);
    toastContext?.toast({
      title: "Another tab is running a batch",
      description: message,
      tone: "default",
      announce: false,
    });
  }, [setUndoAllMessage, toastContext]);

  // Two clear paths for a held batch claim: Undo all and Continue clear the
  // dropped-copy list, while Clear all keeps it on screen.
  const reportBatchBusy = React.useCallback(() => {
    setBatchDropped([]);
    announceBatchBusy();
  }, [announceBatchBusy, setBatchDropped]);

  const applyUndoAllResult = React.useCallback(
    (
      result: KeptUndoAllResult,
      candidates: UndoAllCandidate[],
      skipped: readonly SkippedUndoAllCopy[],
      dropped: readonly PreviewDroppedCopy[] = [],
    ) => {
      const skippedLabels = skipped.map((copy) => copy.label);
      if (result.stopped) {
        const stoppedIndex = candidates.findIndex(
          (candidate) =>
            candidate.entry.id === result.stopped!.id &&
            candidate.entry.savedAt === result.stopped!.savedAt,
        );
        const stoppedCandidate =
          stoppedIndex >= 0
            ? candidates[stoppedIndex]
            : candidates.find((candidate) => candidate.entry.id === result.stopped!.id);
        const stoppedEntry = stoppedCandidate?.entry;
        const label = stoppedEntry?.label ?? result.stopped.id;
        const description = keptUndoFailureDescription(
          result.stopped.outcome.reason,
          stoppedEntry?.copy ?? { failureChanged: "This kept copy could not restore." },
        );
        const remaining = stoppedIndex >= 0 ? candidates.slice(stoppedIndex + 1) : [];
        if (remaining.length > 0) {
          const stoppedCopy: SkippedUndoAllCopy = {
            id: result.stopped.id,
            savedAt: result.stopped.savedAt,
            fingerprint: stoppedEntry?.fingerprint ?? "",
            label,
          };
          // Save the stopped copy right away so its Skipped badge and Unskip
          // action stay true after a reload while Continue is pending.
          updateSkipped(addSkippedUndoAllCopy(skippedCopies, stoppedCopy));
          stopPendingAt(stoppedCopy, remaining, [...skipped]);
        } else {
          endPendingRun();
        }
        const message = withDroppedMessage(
          undoAllStoppedMessage(result.undone, result.total, label, description, skippedLabels),
          dropped,
        );
        setUndoAllMessage(message);
        toastContext?.toast({
          title: "Could not undo all copies",
          description: withDroppedMessage(`${label}: ${description}`, dropped),
          tone: "danger",
          announce: false,
        });
        return;
      }
      endPendingRun();
      const message = withDroppedMessage(
        undoAllFinishedMessage(result.undone, skippedLabels),
        dropped,
      );
      setUndoAllMessage(message);
      if (result.undone > 0) {
        toastContext?.toast({
          title: "Kept copies undone",
          description: message,
          tone: "success",
          announce: false,
        });
      } else if (skippedLabels.length > 0 || dropped.length > 0) {
        toastContext?.toast({
          title: skippedLabels.length === 0 ? "No copies restored" : "No more copies to undo",
          description: message,
          tone: "default",
          announce: false,
        });
      }
    },
    [
      endPendingRun,
      setUndoAllMessage,
      skippedCopies,
      stopPendingAt,
      toastContext,
      updateSkipped,
    ],
  );

  const runUndoAllCandidates = React.useCallback(
    (candidates: UndoAllCandidate[], skipped: readonly SkippedUndoAllCopy[]) => {
      if (!app) return null;
      const skippedSet = new Set(skipped.map(skippedUndoAllCopyKey));
      const list = candidates.filter(
        (candidate) => !skippedSet.has(skippedUndoAllCopyKey(candidate.entry)),
      );
      let result: KeptUndoAllResult = { undone: 0, total: 0 };
      if (list.length > 0) {
        const commands = list.map(({ entry, token }) => ({
          id: entry.id,
          savedAt: entry.savedAt,
          token,
        }));
        undoingAllRef.current = true;
        try {
          result = app.undoAllKeptCopies(commands);
        } finally {
          undoingAllRef.current = false;
        }
      }
      // Remote skip changes that arrived during the run are read once now.
      flushRemote();
      refresh();
      return { result, candidates: list };
    },
    [app, flushRemote, refresh, undoingAllRef],
  );

  const runPreflightedBatch = React.useCallback(
    (entriesToCheck: readonly KeptUndoRecoveryEntry[], continueMode: boolean) => {
      if (!app) return;
      if (continueMode && !pendingUndoAll) return;
      // Only one tab runs a batch at a time. The claim lasts a few seconds and
      // is released as soon as this synchronous run finishes.
      const claimStorage = getBrowserUndoStorage();
      const outcome = runWithUndoAllClaim(claimStorage, batchOwner, Date.now(), () => {
        clearRemoteNotice();
        const check = (preflightBatch ?? defaultBatchCheck)(entriesToCheck);
        const readyKeys = new Set(check.ready.map(copyKey));
        const readyEntries = entriesToCheck.filter((entry) => readyKeys.has(copyKey(entry)));
        const dropped = check.dropped.map((copy) => ({
          label: copy.label,
          description: copy.description,
        }));
        setBatchDropped(dropped);

        if (readyEntries.length === 0) {
          if (continueMode) endPendingRun();
          const message = noCopiesRestoredMessage(dropped);
          setUndoAllMessage(message);
          toastContext?.toast({
            title: "No copies restored",
            description: message,
            tone: "default",
            announce: false,
          });
          refresh();
          return;
        }

        if (continueMode && pendingUndoAll) {
          const skipPlan = continueSkipPlan(skippedCopies);
          if (skipPlan.stoppedCopy) updateSkipped(skipPlan.savedSkips);
          const candidates = readyEntries.map((entry) => ({ entry, token: tokenFor(entry.id) }));
          const batch = runUndoAllCandidates(candidates, skipPlan.batchSkipped);
          if (!batch) return;
          applyUndoAllResult(batch.result, batch.candidates, skipPlan.batchSkipped, dropped);
          return;
        }

        const candidates = readyEntries.map((entry) => ({ entry, token: tokenFor(entry.id) }));
        const batch = runUndoAllCandidates(candidates, skippedCopies);
        if (!batch) return;
        applyUndoAllResult(batch.result, batch.candidates, skippedCopies, dropped);
      });
      if (!outcome.ran) reportBatchBusy();
    },
    [
      app,
      preflightBatch,
      toastContext,
      pendingUndoAll,
      skippedCopies,
      updateSkipped,
      tokenFor,
      refresh,
      runUndoAllCandidates,
      applyUndoAllResult,
      batchOwner,
      clearRemoteNotice,
      continueSkipPlan,
      endPendingRun,
      reportBatchBusy,
      setBatchDropped,
      setUndoAllMessage,
    ],
  );

  const handleUndoAll = React.useCallback(() => {
    if (!app || eligibleEntries.length === 0) return;
    runPreflightedBatch(eligibleEntries, false);
  }, [app, eligibleEntries, runPreflightedBatch]);

  const handleContinue = React.useCallback(() => {
    if (!app || !pendingUndoAll || pendingCandidates.length === 0) return;
    runPreflightedBatch(
      pendingCandidates.map((candidate) => candidate.entry),
      true,
    );
  }, [app, pendingUndoAll, pendingCandidates, runPreflightedBatch]);

  return {
    batchEntries,
    batchSkippedLabels,
    batchSkippedCopyKeys,
    announceBatchBusy,
    handleUndoAll,
    handleContinue,
  };
}
