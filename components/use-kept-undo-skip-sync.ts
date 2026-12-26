"use client";

import * as React from "react";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import { resetStorageFullNotice } from "@/lib/storage-write";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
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

export interface KeptUndoSkipSync {
  skippedCopies: SkippedUndoAllCopy[];
  updateSkipped: (next: readonly SkippedUndoAllCopy[]) => boolean;
  flushRemote: () => void;
  syncEntries: (activeEntries: readonly SkippedActiveEntry[]) => void;
}

export interface KeptUndoSkipSyncOptions {
  /** Defers remote storage events while a batch write runs. */
  isDeferred?: () => boolean;
  /** Plain words for a remote skip change, or null when nothing changed. */
  onRemoteChange?: (message: string) => void;
  /**
   * Rechecks saved skips after another tab changes a kept copy. A skip can be
   * removed locally when the copy changes first, so no skip event reaches this
   * tab; the notice still has to report the cleared skip.
   */
  watchCopyChanges?: boolean;
  /** Called when a skip-list save fails. */
  onSaveFailed?: () => void;
}

/**
 * One shared owner for skipped Undo-all storage sync. Recovery and the global
 * skip notice both use this hook: it reads and saves skips, follows the skip
 * storage key, reconciles remote skips with active copies, and reports remote
 * changes with one plain message. Recovery calls syncEntries after each list
 * refresh; the notice stays a raw cross-tab watcher. Storage events stay
 * deferred during a batch run until the caller calls flushRemote.
 */
export function useKeptUndoSkipSync(options: KeptUndoSkipSyncOptions = {}): KeptUndoSkipSync {
  const { isDeferred, onRemoteChange, watchCopyChanges, onSaveFailed } = options;
  const [skippedCopies, setSkippedCopies] = React.useState<SkippedUndoAllCopy[]>([]);
  const skippedRef = React.useRef<SkippedUndoAllCopy[]>([]);
  const entriesRef = React.useRef<readonly SkippedActiveEntry[] | undefined>(undefined);
  const isDeferredRef = React.useRef(isDeferred);
  isDeferredRef.current = isDeferred;
  const onRemoteChangeRef = React.useRef(onRemoteChange);
  onRemoteChangeRef.current = onRemoteChange;
  const watchCopyChangesRef = React.useRef(watchCopyChanges);
  watchCopyChangesRef.current = watchCopyChanges;
  const onSaveFailedRef = React.useRef(onSaveFailed);
  onSaveFailedRef.current = onSaveFailed;
  const pendingRemoteRef = React.useRef(false);
  const copyCheckRef = React.useRef<number | null>(null);

  const saveSkips = React.useCallback(
    (storage: Parameters<typeof persistStoredSkippedUndoAllCopies>[0], copies: readonly SkippedUndoAllCopy[]) => {
      const saved = persistStoredSkippedUndoAllCopies(storage, copies);
      if (!saved) onSaveFailedRef.current?.();
      else resetStorageFullNotice();
      return saved;
    },
    [],
  );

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
      saveSkips(storage, next);
    }
    if (announce) {
      const message = describeSkippedUndoAllChange(previous, next);
      if (message) onRemoteChangeRef.current?.(message);
    }
  }, [saveSkips]);

  // Load saved skips once, then follow every storage event for the skip key.
  React.useEffect(() => {
    const storage = getBrowserUndoStorage();
    const loaded = readStoredSkippedUndoAllCopies(storage);
    skippedRef.current = loaded;
    setSkippedCopies(loaded);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SKIPPED_UNDO_ALL_STORAGE_KEY) {
        if (
          watchCopyChangesRef.current &&
          event.isTrusted &&
          Object.values(KEPT_UNDO_KEYS).includes(event.key as never) &&
          copyCheckRef.current === null
        ) {
          copyCheckRef.current = window.setTimeout(() => {
            copyCheckRef.current = null;
            if (isDeferredRef.current?.()) {
              pendingRemoteRef.current = true;
              return;
            }
            applyStored(true);
          }, 0);
        }
        return;
      }
      if (isDeferredRef.current?.()) {
        pendingRemoteRef.current = true;
        return;
      }
      applyStored(true);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      if (copyCheckRef.current !== null) {
        window.clearTimeout(copyCheckRef.current);
        copyCheckRef.current = null;
      }
    };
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
        saveSkips(storage, next);
      }
    },
    [saveSkips],
  );

  const updateSkipped = React.useCallback(
    (next: readonly SkippedUndoAllCopy[]): boolean => {
      const list = [...next];
      skippedRef.current = list;
      setSkippedCopies(list);
      return saveSkips(getBrowserUndoStorage(), list);
    },
    [saveSkips],
  );

  const flushRemote = React.useCallback(() => {
    if (!pendingRemoteRef.current) return;
    pendingRemoteRef.current = false;
    applyStored(false);
  }, [applyStored]);

  return { skippedCopies, updateSkipped, flushRemote, syncEntries };
}
