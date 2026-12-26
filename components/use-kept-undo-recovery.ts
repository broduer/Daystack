"use client";

import * as React from "react";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import {
  keptUndoFailureDescription,
  type KeptUndoAllCommand,
  type KeptUndoAllResult,
} from "@/lib/kept-undo";
import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import {
  batchBusyMessage,
  copyKey,
  nextKeptUndoExpiryDelay,
  noCopiesRestoredMessage,
  undoAllFinishedMessage,
  undoAllStoppedMessage,
  withDroppedMessage,
  type PreviewDroppedCopy,
} from "@/lib/kept-undo-batch";
import {
  createUndoAllClaimOwner,
  runWithUndoAllClaim,
} from "@/lib/kept-undo-batch-claim";
import {
  addSkippedUndoAllCopy,
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";
import { useKeptUndoClearActions } from "@/components/use-kept-undo-clear-actions";
import { useKeptUndoCrossTab } from "@/components/use-kept-undo-cross-tab";
import {
  useKeptUndoPendingRun,
  type UndoAllCandidate,
} from "@/components/use-kept-undo-pending-run";
import { useKeptUndoSkipActions } from "@/components/use-kept-undo-skip-actions";
import { useKeptUndoSkipSync } from "@/components/use-kept-undo-skip-sync";
import { SHOPPING_TRIP_SUMMARY_CHANGED_EVENT } from "@/lib/shopping-trip";
import type { ToastOptions } from "@/lib/toast-state";

export type { PreviewDroppedCopy } from "@/lib/kept-undo-batch";
export type { UndoAllCandidate } from "@/components/use-kept-undo-pending-run";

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

/**
 * One hook for the Recovery list, Undo all, and Continue. It owns the batch
 * orchestration, uses the shared skip sync hook, runs the same preflight check
 * and one short-lived cross-tab claim before every batch write, defers list
 * refreshes while a batch runs, keeps a short-lived safety copy of cleared
 * records, and refreshes the Recovery list once at the end of each batch.
 * Pure wording and matching helpers live in `lib/kept-undo-batch.ts` and
 * `lib/kept-undo-cleared.ts`; the claim flow lives in
 * `lib/kept-undo-batch-claim.ts`, cross-tab storage notices and the
 * safety-copy timer live in `components/use-kept-undo-cross-tab.ts`, the
 * pending Continue run and its saved copy live in
 * `components/use-kept-undo-pending-run.ts`, skip actions live in
 * `components/use-kept-undo-skip-actions.ts`, and clear and Undo clear
 * actions live in `components/use-kept-undo-clear-actions.ts`.
 */
export function useKeptUndoRecovery({
  app,
  toastContext,
  preflightBatch,
  loadEntries = loadKeptUndoRecoveryEntries,
}: UseKeptUndoRecoveryOptions) {
  const [entries, setEntries] = React.useState<KeptUndoRecoveryEntry[]>([]);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [undoAllMessage, setUndoAllMessage] = React.useState<string | null>(null);
  const [batchDropped, setBatchDropped] = React.useState<PreviewDroppedCopy[]>([]);
  const [batchOwner] = React.useState(createUndoAllClaimOwner);
  const undoingAllRef = React.useRef(false);
  const entriesRef = React.useRef<KeptUndoRecoveryEntry[]>([]);

  const { skippedCopies, updateSkipped, flushRemote, syncEntries } =
    useKeptUndoSkipSync({
      isDeferred: () => undoingAllRef.current,
    });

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

  const clearPendingMessageRef = React.useRef<() => void>(() => {});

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
      setUndoAllMessage(null);
      setBatchDropped([]);
      clearPendingMessageRef.current();
    },
    onRemoteMessage: () => setBatchDropped([]),
  });

  React.useEffect(() => {
    refresh();
    // A new copy clears the last batch result. Removing an expired or stale
    // copy does not, so dropped-copy reasons stay readable after a timer prunes one.
    const onShoppingChanged = () => {
      if (undoingAllRef.current) return;
      setUndoAllMessage(null);
      setBatchDropped([]);
      clearPendingMessageRef.current();
      clearRemoteNotice();
      refresh();
    };
    window.addEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onShoppingChanged);
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      window.removeEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onShoppingChanged);
      window.clearInterval(timer);
    };
  }, [refresh, clearRemoteNotice]);

  // Remove expired entries at their exact 24-hour boundary, not on the next tick.
  React.useEffect(() => {
    const delay = nextKeptUndoExpiryDelay(entries, Date.now());
    if (delay === null) return;
    const timer = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timer);
  }, [entries, refresh]);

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
  const clearResultForDroppedRun = React.useCallback(() => setUndoAllMessage(null), []);
  const {
    pendingUndoAll,
    pendingCandidates,
    pendingMessage,
    clearPendingMessage,
    endPendingRun,
    stopPendingAt,
    removePendingCopy,
    restartPendingRun,
    returnPendingCopy,
  } = useKeptUndoPendingRun({
    appReady: app !== null,
    entries,
    entriesRef,
    skippedKeys,
    tokenFor,
    onRunDropped: clearResultForDroppedRun,
  });
  clearPendingMessageRef.current = clearPendingMessage;

  const pendingDropped = React.useMemo(() => {
    if (!pendingUndoAll) return [];
    return pendingUndoAll.remaining.filter(
      (candidate) => !pendingCandidates.includes(candidate),
    );
  }, [pendingUndoAll, pendingCandidates]);

  const canContinue = pendingUndoAll !== null && pendingCandidates.length > 0;
  const batchEntries = React.useMemo(
    () => (canContinue ? pendingCandidates.map((candidate) => candidate.entry) : eligibleEntries),
    [canContinue, pendingCandidates, eligibleEntries],
  );
  const batchSkippedLabels = React.useMemo(() => {
    let copies: SkippedUndoAllCopy[] = [];
    for (const copy of skippedCopies) copies = addSkippedUndoAllCopy(copies, copy);
    if (canContinue && pendingUndoAll) {
      const pendingCopies = pendingUndoAll.stopped
        ? [...pendingUndoAll.skipped, pendingUndoAll.stopped]
        : pendingUndoAll.skipped;
      for (const copy of pendingCopies) {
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
  }, [canContinue, pendingDropped, pendingUndoAll, skippedCopies]);

  const batchSkippedCopyKeys = React.useMemo(() => {
    const keys = new Set<string>(skippedKeys);
    if (canContinue && pendingUndoAll) {
      if (pendingUndoAll.stopped) keys.add(skippedUndoAllCopyKey(pendingUndoAll.stopped));
      for (const copy of pendingUndoAll.skipped) keys.add(skippedUndoAllCopyKey(copy));
      for (const candidate of pendingDropped) keys.add(skippedUndoAllCopyKey(candidate.entry));
    }
    return keys as ReadonlySet<string>;
  }, [skippedKeys, canContinue, pendingUndoAll, pendingDropped]);

  const reportBatchBusy = React.useCallback(
    (clearDropped: boolean) => {
      if (clearDropped) setBatchDropped([]);
      const message = batchBusyMessage();
      setUndoAllMessage(message);
      toastContext?.toast({
        title: "Another tab is running a batch",
        description: message,
        tone: "default",
        announce: false,
      });
    },
    [toastContext],
  );

  const { handleClear, handleClearAll, handleUndoClear } = useKeptUndoClearActions({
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
    reportBatchBusy,
  });

  const handleUndoDone = React.useCallback(
    (undoneId?: KeptUndoRecoveryId) => {
      setUndoAllMessage(null);
      clearPendingMessage();
      clearRemoteNotice();
      setBatchDropped([]);
      removePendingCopy(undoneId);
      refresh();
    },
    [clearPendingMessage, clearRemoteNotice, refresh, removePendingCopy],
  );

  const clearBatchDropped = React.useCallback(() => setBatchDropped([]), []);

  const { handleToggleSkip, handleSkipAll, handleUnskipAll } = useKeptUndoSkipActions({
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
  });

  const applyUndoAllResult = React.useCallback(
    (
      result: KeptUndoAllResult,
      candidates: UndoAllCandidate[],
      skipped: SkippedUndoAllCopy[],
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
          stopPendingAt(stoppedCopy, remaining, skipped);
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
    [endPendingRun, skippedCopies, stopPendingAt, toastContext, updateSkipped],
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
    [app, flushRemote, refresh],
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
          const stopped = pendingUndoAll.stopped;
          let skippedForBatch: SkippedUndoAllCopy[] = [...skippedCopies];
          for (const copy of pendingUndoAll.skipped) {
            skippedForBatch = addSkippedUndoAllCopy(skippedForBatch, copy);
          }
          if (stopped) {
            skippedForBatch = addSkippedUndoAllCopy(skippedForBatch, stopped);
            updateSkipped(addSkippedUndoAllCopy(skippedCopies, stopped));
          }
          const candidates = readyEntries.map((entry) => ({ entry, token: tokenFor(entry.id) }));
          const batch = runUndoAllCandidates(candidates, skippedForBatch);
          if (!batch) return;
          applyUndoAllResult(batch.result, batch.candidates, skippedForBatch, dropped);
          return;
        }

        const candidates = readyEntries.map((entry) => ({ entry, token: tokenFor(entry.id) }));
        const batch = runUndoAllCandidates(candidates, skippedCopies);
        if (!batch) return;
        applyUndoAllResult(batch.result, batch.candidates, skippedCopies, dropped);
      });
      if (!outcome.ran) reportBatchBusy(true);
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
      endPendingRun,
      reportBatchBusy,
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
    entries,
    nowMs,
    undoAllMessage: undoAllMessage ?? pendingMessage,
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
    handleToggleSkip,
    handleSkipAll,
    handleUnskipAll,
    handleClear,
    handleClearAll,
    handleUndoClear,
    handleUndoDone,
    handleUndoAll,
    handleContinue,
  };
}
