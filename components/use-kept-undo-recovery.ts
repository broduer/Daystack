"use client";

import * as React from "react";
import {
  clearBrowserStorageValue,
  getBrowserUndoStorage,
} from "@/lib/browser-storage";
import {
  keptUndoFailureDescription,
  type KeptUndoAllCommand,
  type KeptUndoAllResult,
} from "@/lib/kept-undo";
import {
  keptUndoStorageKey,
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import {
  addSkippedUndoAllCopy,
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";
import { useKeptUndoSkipSync } from "@/components/use-kept-undo-skip-sync";
import { SHOPPING_TRIP_SUMMARY_CHANGED_EVENT } from "@/lib/shopping-trip";
import type { ToastOptions } from "@/lib/toast-state";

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

/** One copy dropped by the pre-write check, with a plain reason. */
export interface PreviewDroppedCopy {
  label: string;
  description: string;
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
  stopped: SkippedUndoAllCopy;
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

function copyKey(copy: { id: string; savedAt: string; fingerprint?: string }): string {
  return `${copy.id}\u0000${copy.savedAt}\u0000${copy.fingerprint ?? ""}`;
}

function formatSkippedCopyLabels(labels: readonly string[]): string {
  const unique = labels.filter((label, index) => labels.indexOf(label) === index);
  if (unique.length === 0) return "";
  if (unique.length === 1) return unique[0]!;
  return `${unique.slice(0, -1).join(", ")} and ${unique[unique.length - 1]!}`;
}

function undoAllFinishedMessage(undone: number, skippedLabels: readonly string[]): string {
  const skipped = formatSkippedCopyLabels(skippedLabels);
  const base =
    undone === 0
      ? "No more copies to undo."
      : undone === 1
        ? "1 kept copy undone."
        : `${undone} kept copies undone.`;
  return skipped ? `Skipped ${skipped}. ${base}` : base;
}

function undoAllStoppedMessage(
  undone: number,
  total: number,
  label: string,
  description: string,
  skippedLabels: readonly string[],
): string {
  const skipped = formatSkippedCopyLabels(skippedLabels);
  const skippedPart = skipped ? ` Skipped ${skipped}.` : "";
  return `Undid ${undone} of ${total}.${skippedPart} Stopped at ${label}: ${description}`;
}

function formatPreviewDropped(dropped: readonly PreviewDroppedCopy[]): string {
  return dropped
    .map((copy) => `Dropped ${copy.label}: ${copy.description}`)
    .join(" ");
}

function withDroppedMessage(message: string, dropped: readonly PreviewDroppedCopy[]): string {
  const droppedText = formatPreviewDropped(dropped);
  return droppedText ? `${message} ${droppedText}` : message;
}

function noCopiesRestoredMessage(dropped: readonly PreviewDroppedCopy[]): string {
  const droppedText = formatPreviewDropped(dropped);
  return droppedText ? `No copies restored. ${droppedText}` : "No more copies to undo.";
}

/**
 * One hook for the Recovery list, Undo all, and Continue. It owns the batch
 * orchestration, uses the shared skip sync hook, runs the same preflight check
 * before every batch write, defers list refreshes while a batch runs, and
 * refreshes the Recovery list exactly once at the end of each batch.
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

  React.useEffect(() => {
    refresh();
    // A new copy clears the last batch result. Removing an expired or stale
    // copy does not, so dropped-copy reasons stay readable after a timer prunes one.
    const onCopiesChanged = (clearResult = true) => {
      if (undoingAllRef.current) return;
      if (clearResult) {
        setUndoAllMessage(null);
        setBatchDropped([]);
      }
      refresh();
    };
    const onStorage = (event: StorageEvent) => {
      const key = event.key;
      if (key === null || Object.values(KEPT_UNDO_KEYS).includes(key as never)) {
        onCopiesChanged(event.newValue !== null);
      }
    };
    const onShoppingChanged = () => onCopiesChanged(true);
    window.addEventListener("storage", onStorage);
    window.addEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onShoppingChanged);
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onShoppingChanged);
      window.clearInterval(timer);
    };
  }, [refresh]);

  // Remove expired entries at their exact 24-hour boundary, not on the next tick.
  React.useEffect(() => {
    if (entries.length === 0) return;
    const soonestExpiry = Math.min(...entries.map((entry) => entry.expiresAt));
    const delay = Math.max(0, Math.min(soonestExpiry - Date.now() + 25, 2_147_483_648));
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
  const pendingCandidates = React.useMemo(() => {
    if (!pendingUndoAll) return [];
    const pendingSkipped = new Set(
      [...skippedCopies, ...pendingUndoAll.skipped].map(skippedUndoAllCopyKey),
    );
    return pendingUndoAll.remaining.filter((candidate) => {
      if (pendingSkipped.has(skippedUndoAllCopyKey(candidate.entry))) return false;
      if (!entries.some((entry) => entry.id === candidate.entry.id)) return false;
      return tokenFor(candidate.entry.id) === candidate.token;
    });
  }, [pendingUndoAll, skippedCopies, entries, tokenFor]);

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
      for (const copy of [...pendingUndoAll.skipped, pendingUndoAll.stopped]) {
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
      keys.add(skippedUndoAllCopyKey(pendingUndoAll.stopped));
      for (const copy of pendingUndoAll.skipped) keys.add(skippedUndoAllCopyKey(copy));
      for (const candidate of pendingDropped) keys.add(skippedUndoAllCopyKey(candidate.entry));
    }
    return keys as ReadonlySet<string>;
  }, [skippedKeys, canContinue, pendingUndoAll, pendingDropped]);

  const handleClear = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      clearBrowserStorageValue(keptUndoStorageKey(id));
      setUndoAllMessage(null);
      setPendingUndoAll(null);
      setBatchDropped([]);
      refresh();
    },
    [refresh],
  );

  const handleUndoDone = React.useCallback(
    (undoneId?: KeptUndoRecoveryId) => {
      setUndoAllMessage(null);
      setBatchDropped([]);
      // One row undo removes only that copy from a pending Continue run; other
      // remaining copies stay ready for Continue.
      setPendingUndoAll((current) => {
        if (!current || !undoneId) return current;
        const remaining = current.remaining.filter(
          (candidate) => candidate.entry.id !== undoneId,
        );
        return remaining.length > 0 ? { ...current, remaining } : null;
      });
      refresh();
    },
    [refresh],
  );

  const clearBatchDropped = React.useCallback(() => setBatchDropped([]), []);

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
        setPendingUndoAll(
          remaining.length > 0
            ? {
                stopped: {
                  id: result.stopped.id,
                  savedAt: result.stopped.savedAt,
                  fingerprint: stoppedEntry?.fingerprint ?? "",
                  label,
                },
                remaining,
                skipped,
              }
            : null,
        );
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
    [toastContext],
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
        const skippedForBatch = addSkippedUndoAllCopy(
          pendingUndoAll.skipped,
          pendingUndoAll.stopped,
        );
        updateSkipped(addSkippedUndoAllCopy(skippedCopies, pendingUndoAll.stopped));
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
    eligibleEntries,
    canContinue,
    batchEntries,
    batchSkippedLabels,
    skippedCopyKeys: skippedKeys as ReadonlySet<string>,
    batchSkippedCopyKeys,
    batchDropped,
    clearBatchDropped,
    handleClear,
    handleUndoDone,
    handleUndoAll,
    handleContinue,
  };
}
