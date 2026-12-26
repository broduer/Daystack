"use client";

import * as React from "react";
import {
  getBrowserSessionStorage,
  getBrowserUndoStorage,
} from "@/lib/browser-storage";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import {
  PENDING_UNDO_ALL_CHANGED_EVENT,
  readStoredPendingContinueNotice,
} from "@/lib/kept-undo-pending";
import { KeptUndoNoticeBanner } from "@/components/kept-undo-notice-banner";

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
    const read = () =>
      setMessage(
        readStoredPendingContinueNotice(getBrowserSessionStorage(), getBrowserUndoStorage()),
      );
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
    <KeptUndoNoticeBanner
      message={visible}
      tone="accent"
      liveDataAttribute="data-kept-undo-pending-live"
      bannerDataAttribute="data-kept-undo-pending-notice"
      linkDataAttribute="data-kept-undo-pending-notice-link"
      dismissLabel="Dismiss Continue notice"
      onDismiss={() => setDismissed(visible)}
    />
  );
}
