"use client";

import * as React from "react";
import {
  getBrowserSessionStorage,
  getBrowserUndoStorage,
} from "@/lib/browser-storage";
import {
  filterPendingCandidates,
  pendingContinueRestoredMessage,
} from "@/lib/kept-undo-batch";
import type {
  KeptUndoRecoveryEntry,
  KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import {
  matchStoredPendingUndoAll,
  persistStoredPendingUndoAll,
  readStoredPendingUndoAll,
  toStoredPendingUndoAll,
} from "@/lib/kept-undo-pending";
import {
  readStoredSkippedUndoAllCopies,
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";

export interface UndoAllCandidate {
  entry: KeptUndoRecoveryEntry;
  token: string | null;
}

export interface PendingUndoAll {
  /** Null after the user brings the stopped copy back into the batch. */
  stopped: SkippedUndoAllCopy | null;
  remaining: UndoAllCandidate[];
  /** Skipped copies in this Continue run, kept for batch messages. */
  skipped: SkippedUndoAllCopy[];
}

export interface UseKeptUndoPendingRunOptions {
  /** False until the Recovery app is ready to give copy tokens. */
  appReady: boolean;
  entries: KeptUndoRecoveryEntry[];
  entriesRef: { current: KeptUndoRecoveryEntry[] };
  skippedKeys: ReadonlySet<string>;
  tokenFor: (id: KeptUndoRecoveryId) => string | null;
  /** Called when the last usable copy disappears, so other result text can clear. */
  onRunDropped?: () => void;
}

export interface KeptUndoPendingRun {
  pendingUndoAll: PendingUndoAll | null;
  pendingCandidates: UndoAllCandidate[];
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
  /** Puts every active copy back into the waiting run with fresh tokens. */
  restartPendingRun: (entries: readonly KeptUndoRecoveryEntry[]) => void;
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
}: UseKeptUndoPendingRunOptions): KeptUndoPendingRun {
  const [pendingUndoAll, setPendingUndoAll] = React.useState<PendingUndoAll | null>(null);
  const [pendingMessage, setPendingMessage] = React.useState<string | null>(null);
  const pendingReadyRef = React.useRef(false);

  const clearPendingMessage = React.useCallback(() => setPendingMessage(null), []);
  const endPendingRun = React.useCallback(() => setPendingUndoAll(null), []);

  const stopPendingAt = React.useCallback(
    (
      stopped: SkippedUndoAllCopy,
      remaining: UndoAllCandidate[],
      skipped: SkippedUndoAllCopy[],
    ) => {
      setPendingUndoAll({ stopped, remaining, skipped });
    },
    [],
  );

  const removePendingCopy = React.useCallback((id?: KeptUndoRecoveryId) => {
    // One row undo removes only that copy from a pending Continue run; other
    // remaining copies stay ready for Continue.
    setPendingUndoAll((current) => {
      if (!current || !id) return current;
      const remaining = current.remaining.filter((candidate) => candidate.entry.id !== id);
      const stopped = current.stopped && current.stopped.id === id ? null : current.stopped;
      return remaining.length > 0 ? { stopped, remaining, skipped: current.skipped } : null;
    });
  }, []);

  const restartPendingRun = React.useCallback(
    (activeEntries: readonly KeptUndoRecoveryEntry[]) => {
      // Every active copy goes back into the pending Continue run, including a
      // stopped copy, with a fresh token for this page load.
      const remaining: UndoAllCandidate[] = activeEntries.map((entry) => ({
        entry,
        token: tokenFor(entry.id),
      }));
      setPendingUndoAll({ stopped: null, remaining, skipped: [] });
    },
    [tokenFor],
  );

  const returnPendingCopy = React.useCallback(
    (entry: KeptUndoRecoveryEntry, key: string, activeEntries: readonly KeptUndoRecoveryEntry[]) => {
      setPendingUndoAll((current) => {
        if (!current) return current;
        const stoppedKey = current.stopped ? skippedUndoAllCopyKey(current.stopped) : null;
        const stopped = stoppedKey === key ? null : current.stopped;
        const skipped = current.skipped.filter((copy) => skippedUndoAllCopyKey(copy) !== key);
        const order = new Map(activeEntries.map((item, index) => [item.id, index]));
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
    [tokenFor],
  );

  // Save the pending run in this tab whenever it changes so a reload can rebuild it.
  React.useEffect(() => {
    if (!pendingReadyRef.current) return;
    persistStoredPendingUndoAll(getBrowserSessionStorage(), toStoredPendingUndoAll(pendingUndoAll));
  }, [pendingUndoAll]);

  // Rebuild a saved Continue run once, by exact copy identity, with fresh
  // tokens for this page load. Copies that changed or expired are left out.
  React.useEffect(() => {
    if (!appReady || pendingReadyRef.current) return;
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
    setPendingMessage(pendingContinueRestoredMessage(waiting, skippedLabels));
  }, [appReady, entriesRef, tokenFor]);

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
      setPendingMessage(null);
      onRunDropped?.();
    }
  }, [pendingUndoAll, entries, tokenFor, pendingCandidates, onRunDropped]);

  return {
    pendingUndoAll,
    pendingCandidates,
    pendingMessage,
    clearPendingMessage,
    endPendingRun,
    stopPendingAt,
    removePendingCopy,
    restartPendingRun,
    returnPendingCopy,
  };
}
