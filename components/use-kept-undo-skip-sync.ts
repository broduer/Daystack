"use client";

import * as React from "react";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import {
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  describeSkippedUndoAllChange,
  persistStoredSkippedUndoAllCopies,
  readStoredSkippedUndoAllCopies,
  reconcileSkippedUndoAllCopies,
  sameSkippedUndoAllCopies,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";

type SkippedActiveEntry = Pick<SkippedUndoAllCopy, "id" | "savedAt" | "fingerprint">;

export interface KeptUndoSkipSyncOptions {
  /** Defers remote storage events while a batch write runs. */
  isDeferred?: () => boolean;
  /** Plain words for a remote skip change, or null when nothing changed. */
  onRemoteChange?: (message: string) => void;
}

/**
 * One shared owner for skipped Undo-all storage sync. Recovery and the global
 * skip notice both use this hook: it reads and saves skips, follows the skip
 * storage key, reconciles remote skips with active copies, and reports remote
 * changes with one plain message. Recovery calls syncEntries after each list
 * refresh; the notice stays a raw cross-tab watcher. Storage events stay
 * deferred during a batch run until the caller calls flushRemote.
 */
export function useKeptUndoSkipSync(options: KeptUndoSkipSyncOptions = {}) {
  const { isDeferred, onRemoteChange } = options;
  const [skippedCopies, setSkippedCopies] = React.useState<SkippedUndoAllCopy[]>([]);
  const skippedRef = React.useRef<SkippedUndoAllCopy[]>([]);
  const entriesRef = React.useRef<readonly SkippedActiveEntry[] | undefined>(undefined);
  const isDeferredRef = React.useRef(isDeferred);
  isDeferredRef.current = isDeferred;
  const onRemoteChangeRef = React.useRef(onRemoteChange);
  onRemoteChangeRef.current = onRemoteChange;
  const pendingRemoteRef = React.useRef(false);

  const applyStored = React.useCallback((announce: boolean) => {
    const storage = getBrowserUndoStorage();
    const stored = readStoredSkippedUndoAllCopies(storage);
    const previous = skippedRef.current;
    const active = entriesRef.current;
    const next =
      active === undefined ? stored : reconcileSkippedUndoAllCopies(stored, active);
    if (!sameSkippedUndoAllCopies(next, skippedRef.current)) {
      skippedRef.current = next;
      setSkippedCopies(next);
    }
    if (!sameSkippedUndoAllCopies(next, stored)) {
      persistStoredSkippedUndoAllCopies(storage, next);
    }
    if (announce) {
      const message = describeSkippedUndoAllChange(previous, next);
      if (message) onRemoteChangeRef.current?.(message);
    }
  }, []);

  // Load saved skips once, then follow every storage event for the skip key.
  React.useEffect(() => {
    const storage = getBrowserUndoStorage();
    const loaded = readStoredSkippedUndoAllCopies(storage);
    skippedRef.current = loaded;
    setSkippedCopies(loaded);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SKIPPED_UNDO_ALL_STORAGE_KEY) return;
      if (isDeferredRef.current?.()) {
        pendingRemoteRef.current = true;
        return;
      }
      applyStored(true);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [applyStored]);

  /**
   * Reconciles skips with a fresh active-copy list right away and saves the
   * result. Callers use this during a refresh so another tab sees the removed
   * skip before this tab can win the same race through its own state update.
   */
  const syncEntries = React.useCallback(
    (activeEntries: readonly SkippedActiveEntry[]) => {
      entriesRef.current = activeEntries;
      const storage = getBrowserUndoStorage();
      const next = reconcileSkippedUndoAllCopies(skippedRef.current, activeEntries);
      if (!sameSkippedUndoAllCopies(next, skippedRef.current)) {
        skippedRef.current = next;
        setSkippedCopies(next);
      }
      const stored = readStoredSkippedUndoAllCopies(storage);
      if (!sameSkippedUndoAllCopies(next, stored)) {
        persistStoredSkippedUndoAllCopies(storage, next);
      }
    },
    [],
  );

  const updateSkipped = React.useCallback((next: readonly SkippedUndoAllCopy[]) => {
    const list = [...next];
    skippedRef.current = list;
    setSkippedCopies(list);
    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), list);
  }, []);

  const flushRemote = React.useCallback(() => {
    if (!pendingRemoteRef.current) return;
    pendingRemoteRef.current = false;
    applyStored(false);
  }, [applyStored]);

  return { skippedCopies, updateSkipped, flushRemote, syncEntries };
}
