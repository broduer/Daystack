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
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  addSkippedUndoAllCopy,
  persistStoredSkippedUndoAllCopies,
  readStoredSkippedUndoAllCopies,
  reconcileSkippedUndoAllCopies,
  sameSkippedUndoAllCopies,
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";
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

interface PendingUndoAll {
  stopped: SkippedUndoAllCopy;
  remaining: UndoAllCandidate[];
  /** Skipped copies in this Continue run, kept for batch messages. */
  skipped: SkippedUndoAllCopy[];
}

export interface UseKeptUndoRecoveryOptions {
  app: KeptUndoRecoveryApp | null;
  toastContext: KeptUndoRecoveryToast | null;
  /** Test seam: counts every Recovery list refresh. */
  loadEntries?: (
    storage: Parameters<typeof loadKeptUndoRecoveryEntries>[0],
    now: Date,
  ) => KeptUndoRecoveryEntry[];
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
 * One hook for the Recovery list, Undo all, and Continue. It owns skipped-copy
 * persistence, syncs skips with other tabs, defers list refreshes while a
 * batch runs, and refreshes the Recovery list exactly once at the end of each
 * batch.
 */
export function useKeptUndoRecovery({
  app,
  toastContext,
  loadEntries = loadKeptUndoRecoveryEntries,
}: UseKeptUndoRecoveryOptions) {
  const [entries, setEntries] = React.useState<KeptUndoRecoveryEntry[]>([]);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.now());
  const [undoAllMessage, setUndoAllMessage] = React.useState<string | null>(null);
  const [skippedCopies, setSkippedCopies] = React.useState<SkippedUndoAllCopy[]>([]);
  const [pendingUndoAll, setPendingUndoAll] = React.useState<PendingUndoAll | null>(null);
  const undoingAllRef = React.useRef(false);
  const pendingSkippedSyncRef = React.useRef(false);
  const skippedRef = React.useRef<SkippedUndoAllCopy[]>([]);
  const entriesRef = React.useRef<KeptUndoRecoveryEntry[]>([]);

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
    const reconciled = reconcileSkippedUndoAllCopies(skippedRef.current, next);
    if (!sameSkippedUndoAllCopies(reconciled, skippedRef.current)) {
      skippedRef.current = reconciled;
      setSkippedCopies(reconciled);
      persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), reconciled);
    }
  }, [loadEntries]);

  // Reads the skipped list written by another tab and reconciles it with the
  // active copies this tab already shows.
  const syncSkippedFromStorage = React.useCallback(() => {
    const stored = readStoredSkippedUndoAllCopies(getBrowserUndoStorage());
    const reconciled = reconcileSkippedUndoAllCopies(stored, entriesRef.current);
    if (!sameSkippedUndoAllCopies(reconciled, skippedRef.current)) {
      skippedRef.current = reconciled;
      setSkippedCopies(reconciled);
    }
    if (!sameSkippedUndoAllCopies(reconciled, stored)) {
      persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), reconciled);
    }
  }, []);

  React.useEffect(() => {
    const loaded = readStoredSkippedUndoAllCopies(getBrowserUndoStorage());
    skippedRef.current = loaded;
    setSkippedCopies(loaded);
    refresh();
    const onCopiesChanged = () => {
      setUndoAllMessage(null);
      if (undoingAllRef.current) return;
      refresh();
    };
    const onStorage = (event: StorageEvent) => {
      const key = event.key;
      if (key === SKIPPED_UNDO_ALL_STORAGE_KEY) {
        if (undoingAllRef.current) {
          pendingSkippedSyncRef.current = true;
          return;
        }
        syncSkippedFromStorage();
        return;
      }
      if (key === null || Object.values(KEPT_UNDO_KEYS).includes(key as never)) {
        onCopiesChanged();
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onCopiesChanged);
    const timer = window.setInterval(refresh, 15_000);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onCopiesChanged);
      window.clearInterval(timer);
    };
  }, [refresh, syncSkippedFromStorage]);

  // Remove expired entries at their exact 24-hour boundary, not on the next tick.
  React.useEffect(() => {
    if (entries.length === 0) return;
    const soonestExpiry = Math.min(...entries.map((entry) => entry.expiresAt));
    const delay = Math.max(0, Math.min(soonestExpiry - Date.now() + 25, 2_147_483_647));
    const timer = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timer);
  }, [entries, refresh]);

  const updateSkipped = React.useCallback((next: SkippedUndoAllCopy[]) => {
    skippedRef.current = next;
    setSkippedCopies(next);
    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), next);
  }, []);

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

  const handleClear = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      clearBrowserStorageValue(keptUndoStorageKey(id));
      setUndoAllMessage(null);
      setPendingUndoAll(null);
      refresh();
    },
    [refresh],
  );

  const handleUndoDone = React.useCallback(() => {
    setUndoAllMessage(null);
    setPendingUndoAll(null);
    refresh();
  }, [refresh]);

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
        });
      } else if (skippedLabels.length > 0 || dropped.length > 0) {
        toastContext?.toast({
          title: skippedLabels.length === 0 ? "No copies restored" : "No more copies to undo",
          description: message,
          tone: "default",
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
      // Storage events from the run were deferred; read a remote skip change
      // and refresh the list once at the end.
      if (pendingSkippedSyncRef.current) {
        pendingSkippedSyncRef.current = false;
        syncSkippedFromStorage();
      }
      refresh();
      return { result, candidates: list };
    },
    [app, refresh, syncSkippedFromStorage],
  );

  const handleUndoAll = React.useCallback(() => {
    if (!app || eligibleEntries.length === 0) return;
    const candidates = eligibleEntries.map((entry) => ({
      entry,
      token: tokenFor(entry.id),
    }));
    const batch = runUndoAllCandidates(candidates, skippedCopies);
    if (!batch) return;
    applyUndoAllResult(batch.result, batch.candidates, skippedCopies);
  }, [app, eligibleEntries, skippedCopies, tokenFor, runUndoAllCandidates, applyUndoAllResult]);

  const handleContinue = React.useCallback(() => {
    if (!app || !pendingUndoAll || pendingCandidates.length === 0) return;
    const skippedForBatch = addSkippedUndoAllCopy(
      pendingUndoAll.skipped,
      pendingUndoAll.stopped,
    );
    updateSkipped(
      addSkippedUndoAllCopy(skippedCopies, pendingUndoAll.stopped),
    );
    const batch = runUndoAllCandidates(pendingCandidates, skippedForBatch);
    if (!batch) return;
    applyUndoAllResult(batch.result, batch.candidates, skippedForBatch);
  }, [
    app,
    pendingUndoAll,
    pendingCandidates,
    skippedCopies,
    updateSkipped,
    runUndoAllCandidates,
    applyUndoAllResult,
  ]);

  const handlePreviewUndoAll = React.useCallback(
    (readyEntries: readonly KeptUndoRecoveryEntry[], dropped: readonly PreviewDroppedCopy[]) => {
      if (!app) return;
      if (readyEntries.length === 0) {
        const message = noCopiesRestoredMessage(dropped);
        setUndoAllMessage(message);
        toastContext?.toast({
          title: "No copies restored",
          description: message,
          tone: "default",
        });
        refresh();
        return;
      }
      const candidates = readyEntries.map((entry) => ({ entry, token: tokenFor(entry.id) }));
      const batch = runUndoAllCandidates(candidates, skippedCopies);
      if (!batch) return;
      applyUndoAllResult(batch.result, batch.candidates, skippedCopies, dropped);
    },
    [
      app,
      toastContext,
      skippedCopies,
      tokenFor,
      refresh,
      runUndoAllCandidates,
      applyUndoAllResult,
    ],
  );

  const handlePreviewContinue = React.useCallback(
    (readyEntries: readonly KeptUndoRecoveryEntry[], dropped: readonly PreviewDroppedCopy[]) => {
      if (!app || !pendingUndoAll) return;
      if (readyEntries.length === 0) {
        setPendingUndoAll(null);
        const message = noCopiesRestoredMessage(dropped);
        setUndoAllMessage(message);
        toastContext?.toast({
          title: "No copies restored",
          description: message,
          tone: "default",
        });
        refresh();
        return;
      }
      const skippedForBatch = addSkippedUndoAllCopy(
        pendingUndoAll.skipped,
        pendingUndoAll.stopped,
      );
      updateSkipped(addSkippedUndoAllCopy(skippedCopies, pendingUndoAll.stopped));
      const candidates = readyEntries.map((entry) => ({ entry, token: tokenFor(entry.id) }));
      const batch = runUndoAllCandidates(candidates, skippedForBatch);
      if (!batch) return;
      applyUndoAllResult(batch.result, batch.candidates, skippedForBatch, dropped);
    },
    [
      app,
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

  return {
    entries,
    nowMs,
    undoAllMessage,
    eligibleEntries,
    canContinue,
    batchEntries,
    batchSkippedLabels,
    skippedCopyKeys: skippedKeys as ReadonlySet<string>,
    handleClear,
    handleUndoDone,
    handleUndoAll,
    handleContinue,
    handlePreviewUndoAll,
    handlePreviewContinue,
  };
}
