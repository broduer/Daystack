"use client";

import * as React from "react";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import { keptUndoFailureDescription, type KeptUndoAllResult } from "@/lib/kept-undo";
import {
  copyKey,
  selectBatchBusyResult,
  selectFinishedUndoAllResult,
  selectNoReadyBatchResult,
  selectStoppedUndoAllResult,
  type KeptUndoBatchCheck,
  type PreviewDroppedCopy,
} from "@/lib/kept-undo-batch";
import type { KeptUndoBatchController } from "@/lib/kept-undo-batch-controller";
import { runWithUndoAllClaim } from "@/lib/kept-undo-batch-claim";
import type { KeptUndoRecoveryEntry } from "@/lib/kept-undo-catalog";
import {
  KEPT_UNDO_STORAGE_FULL_MESSAGE,
  withKeptUndoStorageFullMessage,
} from "@/lib/kept-undo-storage";
import type { UndoAllCandidate } from "@/lib/kept-undo-pending-rules";
import {
  addSkippedUndoAllCopy,
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";

export type {
  KeptUndoBatchCheck,
  KeptUndoRecoveryApp,
  KeptUndoRecoveryToast,
} from "@/lib/kept-undo-batch";
export type { KeptUndoBatchController } from "@/lib/kept-undo-batch-controller";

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
export function useKeptUndoBatch(controller: KeptUndoBatchController): KeptUndoBatch {
  const {
    services: { app, toastContext, preflightBatch },
    copies: {
      eligible: eligibleEntries,
      skipped: skippedCopies,
      skippedKeys,
      pending: pendingUndoAll,
      candidates: pendingCandidates,
      droppedCandidates: pendingDropped,
      held: pendingHeldCopies,
      canContinue,
    },
    actions: {
      tokenFor,
      saveSkips: updateSkipped,
      stopAt: stopPendingAt,
      endPending: endPendingRun,
      skipPlan: continueSkipPlan,
      flushRemote,
      clearRemoteNotice,
      refresh,
    },
    result: {
      undoingAllRef,
      owner: batchOwner,
      setMessage: setUndoAllMessage,
      setDropped: setBatchDropped,
    },
  } = controller;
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
    const notice = selectBatchBusyResult();
    setUndoAllMessage(notice.message);
    if (notice.toast) toastContext?.toast(notice.toast);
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
      skipSaveFailed = false,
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
        let savedSkips = true;
        if (remaining.length > 0) {
          const stoppedCopy: SkippedUndoAllCopy = {
            id: result.stopped.id,
            savedAt: result.stopped.savedAt,
            fingerprint: stoppedEntry?.fingerprint ?? "",
            label,
          };
          // Save the stopped copy right away so its Skipped badge and Unskip
          // action stay true after a reload while Continue is pending.
          savedSkips = updateSkipped(addSkippedUndoAllCopy(skippedCopies, stoppedCopy));
          stopPendingAt(stoppedCopy, remaining, [...skipped]);
        } else {
          endPendingRun();
        }
        const notice = selectStoppedUndoAllResult({
          undone: result.undone,
          total: result.total,
          label,
          description,
          skippedLabels,
          dropped,
        });
        const full = skipSaveFailed || !savedSkips;
        setUndoAllMessage(
          full ? withKeptUndoStorageFullMessage(notice.message) : notice.message,
        );
        if (notice.toast) {
          toastContext?.toast(
            full
              ? {
                  ...notice.toast,
                  description: notice.toast.description
                    ? withKeptUndoStorageFullMessage(notice.toast.description)
                    : KEPT_UNDO_STORAGE_FULL_MESSAGE,
                }
              : notice.toast,
          );
        }
        return;
      }
      endPendingRun();
      const notice = selectFinishedUndoAllResult(result.undone, skippedLabels, dropped);
      setUndoAllMessage(
        skipSaveFailed ? withKeptUndoStorageFullMessage(notice.message) : notice.message,
      );
      if (notice.toast) {
        toastContext?.toast(
          skipSaveFailed
            ? {
                ...notice.toast,
                description: notice.toast.description
                  ? withKeptUndoStorageFullMessage(notice.toast.description)
                  : KEPT_UNDO_STORAGE_FULL_MESSAGE,
              }
            : notice.toast,
        );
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
          const notice = selectNoReadyBatchResult(dropped);
          setUndoAllMessage(notice.message);
          if (notice.toast) toastContext?.toast(notice.toast);
          refresh();
          return;
        }

        if (continueMode && pendingUndoAll) {
          const skipPlan = continueSkipPlan(skippedCopies);
          const skipSaveFailed = skipPlan.stoppedCopy
            ? !updateSkipped(skipPlan.savedSkips)
            : false;
          const candidates = readyEntries.map((entry) => ({ entry, token: tokenFor(entry.id) }));
          const batch = runUndoAllCandidates(candidates, skipPlan.batchSkipped);
          if (!batch) return;
          applyUndoAllResult(
            batch.result,
            batch.candidates,
            skipPlan.batchSkipped,
            dropped,
            skipSaveFailed,
          );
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
