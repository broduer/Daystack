"use client";

import * as React from "react";
import {
  getBrowserUndoStorage,
  isLocalStorageNotification,
} from "@/lib/browser-storage";
import { REMOTE_CHANGE_SETTLE_MS } from "@/lib/kept-undo-batch";
import type { KeptUndoRecoveryEntry } from "@/lib/kept-undo-catalog";
import {
  CLEARED_UNDO_ALL_STORAGE_KEY,
  CLEARED_UNDO_ALL_TTL_MS,
  readClearedUndoSnapshot,
  type ClearedUndoSnapshot,
} from "@/lib/kept-undo-cleared";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import {
  noteRemoteBurstEvent,
  remoteBurstOutcome,
  startRemoteBurst,
  type RemoteBurstState,
} from "@/lib/kept-undo-remote";

export interface UseKeptUndoCrossTabOptions {
  entriesRef: { current: KeptUndoRecoveryEntry[] };
  refresh: () => void;
  /** True while this tab runs a batch; storage events wait until it ends. */
  isDeferred: () => boolean;
  /** A copy was added (this tab or another): clear the last batch result. */
  onCopyAdded: () => void;
  /** Another tab showed a plain message: clear the dropped-copy list. */
  onRemoteMessage: () => void;
}

export interface KeptUndoCrossTabState {
  remoteMessage: string | null;
  clearedSnapshot: ClearedUndoSnapshot | null;
  setClearedSnapshot: React.Dispatch<React.SetStateAction<ClearedUndoSnapshot | null>>;
  /** Clears the remote message and cancels a burst that has not settled. */
  clearRemoteNotice: () => void;
}

/**
 * One focused owner for cross-tab Recovery state: the storage listener for
 * kept copies and the cleared safety copy, the settled remote message for
 * changes made in another tab, and the five-minute safety-copy timer.
 */
export function useKeptUndoCrossTab({
  entriesRef,
  refresh,
  isDeferred,
  onCopyAdded,
  onRemoteMessage,
}: UseKeptUndoCrossTabOptions): KeptUndoCrossTabState {
  const [remoteMessage, setRemoteMessage] = React.useState<string | null>(null);
  const [clearedSnapshot, setClearedSnapshot] = React.useState<ClearedUndoSnapshot | null>(null);
  const burstRef = React.useRef<{
    state: RemoteBurstState<KeptUndoRecoveryEntry>;
    timer: number;
  } | null>(null);
  const callbacksRef = React.useRef({ refresh, isDeferred, onCopyAdded, onRemoteMessage });
  callbacksRef.current = { refresh, isDeferred, onCopyAdded, onRemoteMessage };

  const cancelRemoteCheck = React.useCallback(() => {
    if (burstRef.current === null) return;
    window.clearTimeout(burstRef.current.timer);
    burstRef.current = null;
  }, []);

  const clearRemoteNotice = React.useCallback(() => {
    cancelRemoteCheck();
    setRemoteMessage(null);
  }, [cancelRemoteCheck]);

  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      const key = event.key;
      if (key === CLEARED_UNDO_ALL_STORAGE_KEY || key === null) {
        // Another tab cleared, restored, or wiped the safety copy.
        setClearedSnapshot(readClearedUndoSnapshot(getBrowserUndoStorage(), Date.now()));
        if (key === CLEARED_UNDO_ALL_STORAGE_KEY) return;
      }
      if (key !== null && !Object.values(KEPT_UNDO_KEYS).includes(key as never)) return;
      if (callbacksRef.current.isDeferred()) return;
      if (isLocalStorageNotification(event)) {
        // Same-tab notice: keep the old clear-on-add rule and never call it
        // another tab's change. A change here also makes a pending remote
        // burst stale, so cancel it.
        cancelRemoteCheck();
        if (event.newValue !== null) {
          setRemoteMessage(null);
          callbacksRef.current.onCopyAdded();
        }
        callbacksRef.current.refresh();
        return;
      }
      // Clear all removes many keys in one burst. Keep the list before the
      // burst, refresh right away, and name the change once the burst settles.
      const active = burstRef.current;
      if (active === null) {
        const holder = {
          state: startRemoteBurst(entriesRef.current, event.newValue !== null),
          timer: 0,
        };
        holder.timer = window.setTimeout(() => {
          if (burstRef.current !== holder) return;
          burstRef.current = null;
          const outcome = remoteBurstOutcome(holder.state, entriesRef.current);
          if (outcome.message) {
            setRemoteMessage(outcome.message);
            callbacksRef.current.onRemoteMessage();
          } else if (outcome.clearResults) {
            setRemoteMessage(null);
            callbacksRef.current.onCopyAdded();
          }
        }, REMOTE_CHANGE_SETTLE_MS);
        burstRef.current = holder;
      } else if (event.newValue !== null) {
        active.state = noteRemoteBurstEvent(active.state, true);
      }
      callbacksRef.current.refresh();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      cancelRemoteCheck();
    };
  }, [entriesRef, cancelRemoteCheck]);

  // Load a cleared safety copy after a reload, and drop it when its five
  // minutes run out so the Undo clear button never stays past its window.
  React.useEffect(() => {
    setClearedSnapshot(readClearedUndoSnapshot(getBrowserUndoStorage(), Date.now()));
  }, []);

  React.useEffect(() => {
    if (!clearedSnapshot) return;
    const remaining = clearedSnapshot.clearedAt + CLEARED_UNDO_ALL_TTL_MS - Date.now();
    const timer = window.setTimeout(() => {
      setClearedSnapshot(readClearedUndoSnapshot(getBrowserUndoStorage(), Date.now()));
    }, Math.max(0, remaining));
    return () => window.clearTimeout(timer);
  }, [clearedSnapshot]);

  return { remoteMessage, clearedSnapshot, setClearedSnapshot, clearRemoteNotice };
}
