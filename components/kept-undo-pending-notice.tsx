"use client";

import * as React from "react";
import Link from "next/link";
import { X } from "lucide-react";
import {
  getBrowserSessionStorage,
  getBrowserUndoStorage,
} from "@/lib/browser-storage";
import { loadKeptUndoRecoveryEntries } from "@/lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import {
  PENDING_UNDO_ALL_CHANGED_EVENT,
  matchStoredPendingUndoAll,
  pendingContinueNoticeMessage,
  readStoredPendingUndoAll,
} from "@/lib/kept-undo-pending";

/** Message for the saved run, but only while its copies are still active. */
function readPendingNotice(): string | null {
  const stored = readStoredPendingUndoAll(getBrowserSessionStorage());
  if (!stored) return null;
  try {
    const active = loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), new Date());
    return pendingContinueNoticeMessage(matchStoredPendingUndoAll(stored, active));
  } catch {
    // If the list cannot be read, still show the saved run on this tab.
    return pendingContinueNoticeMessage(stored);
  }
}

/**
 * Shows a short notice outside Settings when this tab has a pending Continue
 * run saved and its copies are still active. Another tab that clears or
 * replaces the waiting copies also hides the notice. The link opens the
 * Recovery card to finish or clear the run.
 */
export function KeptUndoPendingNotice() {
  const [message, setMessage] = React.useState<string | null>(null);
  const [dismissed, setDismissed] = React.useState<string | null>(null);

  React.useEffect(() => {
    const read = () => setMessage(readPendingNotice());
    read();
    const onStorage = (event: StorageEvent) => {
      const key = event.key;
      if (key === null || Object.values(KEPT_UNDO_KEYS).includes(key as never)) read();
    };
    window.addEventListener(PENDING_UNDO_ALL_CHANGED_EVENT, read);
    window.addEventListener("focus", read);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(PENDING_UNDO_ALL_CHANGED_EVENT, read);
      window.removeEventListener("focus", read);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const visible = message !== null && message !== dismissed ? message : null;

  return (
    <>
      <p
        data-kept-undo-pending-live
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {visible ?? ""}
      </p>
      {visible ? (
        <div
          data-kept-undo-pending-notice
          className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/30 bg-accent/[0.07] px-3 py-2"
        >
          <p className="min-w-0 flex-1 text-[11px] font-semibold leading-relaxed text-ink">
            {visible}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href="/settings#settings-recovery"
              data-kept-undo-pending-notice-link
              className="inline-flex min-h-11 items-center rounded-full border border-line bg-canvas/60 px-3 text-xs font-bold text-accent transition hover:border-accent/40 hover:bg-accent/10"
            >
              Open Recovery
            </Link>
            <button
              type="button"
              onClick={() => setDismissed(visible)}
              aria-label="Dismiss Continue notice"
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
