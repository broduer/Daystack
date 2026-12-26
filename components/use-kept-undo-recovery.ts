"use client";

import * as React from "react";
import {
  clearBrowserStorageValue,
  getBrowserSessionStorage,
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
} from "@/lib/browser-storage";
import {
  keptUndoFailureDescription,
  type KeptUndoAllCommand,
  type KeptUndoAllResult,
} from "@/lib/kept-undo";
import {
  clearAllStoredKeptUndos,
  keptUndoStorageKey,
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { clearAllResultMessage } from "@/lib/kept-undo-clear-all";
import {
  batchBusyMessage,
  copyKey,
  filterPendingCandidates,
  nextKeptUndoExpiryDelay,
  noCopiesRestoredMessage,
  pendingContinueRestoredMessage,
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
  captureClearedUndoSnapshot,
  persistClearedUndoSnapshot,
  readClearedUndoSnapshot,
  restoreClearedUndoResultMessage,
  restoreClearedUndoSnapshot,
} from "@/lib/kept-undo-cleared";
import {
  addSkippedUndoAllCopy,
  readStoredSkippedUndoAllCopies,
  skippedUndoAllCopyFrom,
  skippedUndoAllCopyKey,
  toggleSkippedUndoAllCopy,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";
import {
  matchStoredPendingUndoAll,
  persistStoredPendingUndoAll,
  readStoredPendingUndoAll,
} from "@/lib/kept-undo-pending";
import { useKeptUndoCrossTab } from "@/components/use-kept-undo-cross-tab";
import { useKeptUndoSkipSync } from "@/components/use-kept-undo-skip-sync";
import { SHOPPING_TRIP_SUMMARY_CHANGED_EVENT } from "@/lib/shopping-trip";
import type { ToastOptions } from "@/lib/toast-state";

export type { PreviewDroppedCopy } from "@/lib/kept-undo-batch";

export interface KeptUndoRecoveryApp {
  getKeptUndoCopyToken: (id: KeptUndoRecoveryId) => string | null;
  undoAllKeptCopies: (command: readonly KeptUndoAllCommand[]) => KeptUndoAllResult;
}

export interface KeptUndoRecoveryToast {
  toast: (options: ToastOptions) => unknown;
}

export interface UndoAllCandidate {
  entry: KeptUndoRecoveryEntry;
  token: string | null;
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

interface PendingUndoAll {
  /** Null after the user brings the stopped copy back into the batch. */
  stopped: SkippedUndoAllCopy | null;
  remaining: UndoAllCandidate[];
  /** Skipped copies in this Continue run, kept for batch messages. */
  skipped: SkippedUndoAllCopy[];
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
 * `lib/kept-undo-batch-claim.ts`, and cross-tab storage notices and the
 * safety-copy timer live in `components/use-kept-undo-cross-tab.ts`.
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
  const [pendingUndoAll, setPendingUndoAll] = React.useState<PendingUndoAll | null>(null);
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

  const pendingReadyRef = React.useRef(false);

  // Save the pending run in this tab whenever it changes so a reload can rebuild it.
  React.useEffect(() => {
    if (!pendingReadyRef.current) return;
    persistStoredPendingUndoAll(
      getBrowserSessionStorage(),
      pendingUndoAll === null
        ? null
        : {
            stopped: pendingUndoAll.stopped,
            remaining: pendingUndoAll.remaining.map((candidate) =>
              skippedUndoAllCopyFrom(candidate.entry),
            ),
            skipped: pendingUndoAll.skipped,
          },
    );
  }, [pendingUndoAll]);

  // Rebuild a saved Continue run once, by exact copy identity, with fresh
  // tokens for this page load. Copies that changed or expired are left out.
  React.useEffect(() => {
    if (!app || pendingReadyRef.current) return;
    pendingReadyRef.current = true;
    const pendingStorage = getBrowserSessionStorage();
    const stored = readStoredPendingUndoAll(pendingStorage);
    if (!stored) return;
    const active = entriesRef.current;
    const matched = matchStoredPendingUndoAll(stored, active);
    if (!matched) {
      persistStoredPendingUndoAll(pendingStorage, null);
      return;
    }
    const activeByKey = new Map(
      active.map((entry) => [skippedUndoAllCopyKey(entry), entry]),
    );
    const remaining: UndoAllCandidate[] = [];
    for (const copy of matched.remaining) {
      const entry = activeByKey.get(skippedUndoAllCopyKey(copy));
      if (entry) remaining.push({ entry, token: tokenFor(entry.id) });
    }
    const { stopped, skipped } = matched;
    const storedSkipped = readStoredSkippedUndoAllCopies(getBrowserUndoStorage());
    const waiting = filterPendingCandidates(remaining, {
      entries: active,
      skippedKeys: new Set(storedSkipped.map(skippedUndoAllCopyKey)),
      pendingSkipped: skipped,
      tokenFor,
    });
    if (waiting.length === 0) {
      persistStoredPendingUndoAll(pendingStorage, null);
      return;
    }
    const skippedLabels: string[] = [];
    for (const copy of [...storedSkipped, ...skipped]) skippedLabels.push(copy.label);
    if (stopped) skippedLabels.push(stopped.label);
    setPendingUndoAll({ stopped, remaining, skipped });
    setUndoAllMessage(pendingContinueRestoredMessage(waiting, skippedLabels));
  }, [app, tokenFor]);

  const skippedKeys = React.useMemo(
    () => new Set(skippedCopies.map(skippedUndoAllCopyKey)),
    [skippedCopies],
  );
  const eligibleEntries = React.useMemo(
    () =>
      entries.filter((entry) => !skippedKeys.has(skippedUndoAllCopyKey(entry))),
    [entries, skippedKeys],
  );
  const pendingCandidates = React.useMemo(() => {
    if (!pendingUndoAll) return [];
    return filterPendingCandidates(pendingUndoAll.remaining, {
      entries,
      skippedKeys,
      pendingSkipped: pendingUndoAll.skipped,
      tokenFor,
    });
  }, [pendingUndoAll, entries, skippedKeys, tokenFor]);

  // A fresh page can rebuild the pending run before the app loads copy tokens.
  // Fill a missing token only while the exact saved copy is still active. End
  // the pending run when no usable copy remains, so no stale key stays saved.
  React.useEffect(() => {
    if (!pendingUndoAll) return;
    let changed = false;
    const remaining = pendingUndoAll.remaining.map((candidate) => {
      if (candidate.token !== null) return candidate;
      const key = skippedUndoAllCopyKey(candidate.entry);
      const active = entries.find(
        (entry) => entry.id === candidate.entry.id && skippedUndoAllCopyKey(entry) === key,
      );
      if (!active) return candidate;
      const token = tokenFor(candidate.entry.id);
      if (token === null) return candidate;
      changed = true;
      return { ...candidate, token };
    });
    if (changed) {
      setPendingUndoAll({ ...pendingUndoAll, remaining });
      return;
    }
    if (pendingCandidates.length === 0) {
      setPendingUndoAll(null);
      setUndoAllMessage(null);
    }
  }, [pendingUndoAll, entries, tokenFor, pendingCandidates]);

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

  const handleClear = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      const storage = getBrowserUndoStorage();
      const key = keptUndoStorageKey(id);
      const snapshot = captureClearedUndoSnapshot(storage, "one", Date.now(), key);
      if (snapshot.copies.length > 0) persistClearedUndoSnapshot(storage, snapshot);
      setClearedSnapshot(snapshot.copies.length > 0 ? snapshot : null);
      clearRemoteNotice();
      clearBrowserStorageValue(key);
      setUndoAllMessage(
        snapshot.copies.length > 0
          ? "Cleared 1 copy. Undo clear is ready for 5 minutes."
          : "Cleared 1 copy.",
      );
      setPendingUndoAll(null);
      setBatchDropped([]);
      refresh();
    },
    [refresh, clearRemoteNotice],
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
      if (snapshot.copies.length > 0) persistClearedUndoSnapshot(storage, snapshot);
      setClearedSnapshot(snapshot.copies.length > 0 ? snapshot : null);
      clearRemoteNotice();
      clearAllStoredKeptUndos(storage, (key) =>
        notifyBrowserStorageKey(key, null),
      );
      updateSkipped([]);
      setPendingUndoAll(null);
      setBatchDropped([]);
      setUndoAllMessage(clearAllResultMessage(active.length, skippedCount));
      refresh();
    });
    if (!outcome.ran) reportBatchBusy(false);
  }, [
    batchSkippedCopyKeys,
    refresh,
    updateSkipped,
    clearRemoteNotice,
    batchOwner,
    reportBatchBusy,
  ]);

  const handleUndoClear = React.useCallback(() => {
    const storage = getBrowserUndoStorage();
    const snapshot = readClearedUndoSnapshot(storage, Date.now());
    clearRemoteNotice();
    if (!snapshot) {
      setClearedSnapshot(null);
      setUndoAllMessage("No cleared copies are left to restore.");
      return;
    }
    const result = restoreClearedUndoSnapshot(storage, snapshot);
    persistClearedUndoSnapshot(storage, null);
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
  }, [refresh, updateSkipped, clearRemoteNotice]);

  const handleUndoDone = React.useCallback(
    (undoneId?: KeptUndoRecoveryId) => {
      setUndoAllMessage(null);
      clearRemoteNotice();
      setBatchDropped([]);
      // One row undo removes only that copy from a pending Continue run; other
      // remaining copies stay ready for Continue.
      setPendingUndoAll((current) => {
        if (!current || !undoneId) return current;
        const remaining = current.remaining.filter(
          (candidate) => candidate.entry.id !== undoneId,
        );
        const stopped =
          current.stopped && current.stopped.id === undoneId ? null : current.stopped;
        return remaining.length > 0 ? { stopped, remaining, skipped: current.skipped } : null;
      });
      refresh();
    },
    [refresh, clearRemoteNotice],
  );

  const clearBatchDropped = React.useCallback(() => setBatchDropped([]), []);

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
            setPendingUndoAll(null);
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
      setPendingUndoAll((current) => {
        if (!current) return current;
        const stoppedKey = current.stopped ? skippedUndoAllCopyKey(current.stopped) : null;
        const stopped = stoppedKey === key ? null : current.stopped;
        const skipped = current.skipped.filter((copy) => skippedUndoAllCopyKey(copy) !== key);
        const order = new Map(entries.map((item, index) => [item.id, index]));
        const candidate: UndoAllCandidate = { entry, token: tokenFor(entry.id) };
        const remaining = [
          ...current.remaining.filter((item) => item.entry.id !== entry.id),
          candidate,
        ].sort((left, right) => {
          const leftIndex = order.get(left.entry.id) ?? Number.MAX_SAFE_INTEGER;
          const rightIndex = order.get(right.entry.id) ?? Number.MAX_SAFE_INTEGER;
          return leftIndex - rightIndex;
        });
        return { stopped, remaining, skipped };
      });
    },
    [
      batchSkippedCopyKeys,
      entries,
      pendingUndoAll,
      skippedCopies,
      skippedKeys,
      tokenFor,
      updateSkipped,
      clearRemoteNotice,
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
      setPendingUndoAll(null);
    }
    updateSkipped(nextStored);
  }, [entries, pendingUndoAll, skippedCopies, updateSkipped, clearRemoteNotice]);

  const handleUnskipAll = React.useCallback(() => {
    clearRemoteNotice();
    const activeKeys = new Set(entries.map(skippedUndoAllCopyKey));
    const nextStored = skippedCopies.filter(
      (copy) => !activeKeys.has(skippedUndoAllCopyKey(copy)),
    );
    if (nextStored.length !== skippedCopies.length || pendingUndoAll) {
      updateSkipped(nextStored);
    }
    if (pendingUndoAll) {
      // Every active copy goes back into the pending Continue run, including
      // a stopped copy, with a fresh token for this page load.
      const remaining: UndoAllCandidate[] = entries.map((entry) => ({
        entry,
        token: tokenFor(entry.id),
      }));
      setPendingUndoAll({ stopped: null, remaining, skipped: [] });
    }
  }, [entries, pendingUndoAll, skippedCopies, tokenFor, updateSkipped, clearRemoteNotice]);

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
          setPendingUndoAll({ stopped: stoppedCopy, remaining, skipped });
        } else {
          setPendingUndoAll(null);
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
      setPendingUndoAll(null);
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
    [skippedCopies, toastContext, updateSkipped],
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
          if (continueMode) setPendingUndoAll(null);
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
    undoAllMessage,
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
