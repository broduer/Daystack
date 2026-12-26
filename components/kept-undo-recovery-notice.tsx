"use client";

import * as React from "react";
import Link from "next/link";
import { X } from "lucide-react";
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
    <>
      <p
        data-kept-undo-recovery-notice-live
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {notice?.message ?? ""}
      </p>
      {notice ? (
        <div
          data-kept-undo-recovery-notice
          className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warn/30 bg-warn/[0.07] px-3 py-2"
        >
          <p className="min-w-0 flex-1 text-[11px] font-semibold leading-relaxed text-ink">
            {notice.message}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href="/settings#settings-recovery"
              data-kept-undo-recovery-notice-link
              className="inline-flex min-h-11 items-center rounded-full border border-line bg-canvas/60 px-3 text-xs font-bold text-accent transition hover:border-accent/40 hover:bg-accent/10"
            >
              Open Recovery
            </Link>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss Recovery notice"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-faint transition hover:bg-white/[0.06] hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
