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
} from "@/lib/kept-undo-pending";
import {
  readStoredSkippedUndoAllCopies,
  skippedUndoAllCopyFrom,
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
  setUndoAllMessage: React.Dispatch<React.SetStateAction<string | null>>;
}

export interface KeptUndoPendingRun {
  pendingUndoAll: PendingUndoAll | null;
  setPendingUndoAll: React.Dispatch<React.SetStateAction<PendingUndoAll | null>>;
  pendingCandidates: UndoAllCandidate[];
}

/**
 * One focused owner for the pending Continue run in this tab. It loads a saved
 * run once by exact copy identity, saves every change to session storage so a
 * reload can rebuild it, fills fresh copy tokens when the app is ready, and
 * ends the run when no usable copy remains.
 */
export function useKeptUndoPendingRun({
  appReady,
  entries,
  entriesRef,
  skippedKeys,
  tokenFor,
  setUndoAllMessage,
}: UseKeptUndoPendingRunOptions): KeptUndoPendingRun {
  const [pendingUndoAll, setPendingUndoAll] = React.useState<PendingUndoAll | null>(null);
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
    setUndoAllMessage(pendingContinueRestoredMessage(waiting, skippedLabels));
  }, [appReady, entriesRef, setUndoAllMessage, tokenFor]);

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
  }, [pendingUndoAll, entries, tokenFor, pendingCandidates, setUndoAllMessage]);

  return { pendingUndoAll, setPendingUndoAll, pendingCandidates };
}
