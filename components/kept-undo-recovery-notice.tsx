"use client";

import * as React from "react";
import {
  getBrowserUndoStorage,
  isLocalStorageNotification,
} from "@/lib/browser-storage";
import { REMOTE_CHANGE_SETTLE_MS } from "@/lib/kept-undo-batch";
import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
} from "@/lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import { KeptUndoNoticeBanner } from "@/components/kept-undo-notice-banner";
import {
  noteRemoteBurstEvent,
  remoteBurstOutcome,
  startRemoteBurst,
  type RemoteBurstState,
} from "@/lib/kept-undo-remote";

function currentEntries(): KeptUndoRecoveryEntry[] {
  try {
    return loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), new Date());
  } catch {
    return [];
  }
}

/**
 * Shows a short notice outside Settings when another tab clears all Recovery
 * copies or removes or replaces one. Settings shows the same words in the
 * Recovery card, so this notice is not mounted there. A burst of storage
 * events, such as Clear all, settles into one message.
 */
export function KeptUndoRecoveryNotice() {
  const [notice, setNotice] = React.useState<{ id: number; message: string } | null>(null);
  const entriesRef = React.useRef<KeptUndoRecoveryEntry[] | null>(null);
  const pendingRef = React.useRef<{
    state: RemoteBurstState<KeptUndoRecoveryEntry>;
    timer: number;
  } | null>(null);

  React.useEffect(() => {
    entriesRef.current = currentEntries();
    const onStorage = (event: StorageEvent) => {
      const key = event.key;
      if (key !== null && !Object.values(KEPT_UNDO_KEYS).includes(key as never)) return;
      if (isLocalStorageNotification(event)) {
        entriesRef.current = currentEntries();
        return;
      }
      if (pendingRef.current === null) {
        const pending = {
          state: startRemoteBurst(entriesRef.current ?? [], event.newValue !== null),
          timer: 0,
        };
        pending.timer = window.setTimeout(() => {
          if (pendingRef.current !== pending) return;
          pendingRef.current = null;
          const next = currentEntries();
          entriesRef.current = next;
          const { message } = remoteBurstOutcome(pending.state, next);
          if (message) {
            setNotice((current) => ({ id: (current?.id ?? 0) + 1, message }));
          }
        }, REMOTE_CHANGE_SETTLE_MS);
        pendingRef.current = pending;
      } else if (event.newValue !== null) {
        pendingRef.current.state = noteRemoteBurstEvent(pendingRef.current.state, true);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
      if (pendingRef.current !== null) {
        window.clearTimeout(pendingRef.current.timer);
        pendingRef.current = null;
      }
    };
  }, []);

  return (
    <KeptUndoNoticeBanner
      message={notice?.message ?? null}
      tone="warn"
      liveDataAttribute="data-kept-undo-recovery-notice-live"
      bannerDataAttribute="data-kept-undo-recovery-notice"
      linkDataAttribute="data-kept-undo-recovery-notice-link"
      dismissLabel="Dismiss Recovery notice"
      onDismiss={() => setNotice(null)}
    />
  );
}
