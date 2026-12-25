"use client";

import * as React from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import {
  SKIPPED_UNDO_ALL_STORAGE_KEY,
  describeSkippedUndoAllChange,
  readStoredSkippedUndoAllCopies,
  type SkippedUndoAllCopy,
} from "@/lib/kept-undo-skipped";

/**
 * Shows a short notice when another tab adds or clears a skipped Undo-all
 * copy. The live region announces the change, and the notice links straight
 * to the Recovery card in Settings.
 */
export function KeptUndoSkipNotice({ announce = true }: { announce?: boolean } = {}) {
  const previousRef = React.useRef<SkippedUndoAllCopy[] | null>(null);
  const [notice, setNotice] = React.useState<{ id: number; message: string } | null>(null);

  React.useEffect(() => {
    previousRef.current = readStoredSkippedUndoAllCopies(getBrowserUndoStorage());
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SKIPPED_UNDO_ALL_STORAGE_KEY) return;
      const previous = previousRef.current ?? [];
      const next = readStoredSkippedUndoAllCopies(getBrowserUndoStorage());
      previousRef.current = next;
      const message = describeSkippedUndoAllChange(previous, next);
      if (!message) return;
      setNotice((current) => ({ id: (current?.id ?? 0) + 1, message }));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return (
    <>
      <p
        data-kept-undo-skip-live
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announce ? (notice?.message ?? "") : ""}
      </p>
      {notice ? (
        <div
          data-kept-undo-skip-notice
          className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warn/30 bg-warn/[0.07] px-3 py-2"
        >
          <p className="min-w-0 flex-1 text-[11px] font-semibold leading-relaxed text-ink">
            {notice.message}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <Link
              href="/settings#settings-recovery"
              data-kept-undo-skip-notice-link
              onClick={() => {
                if (window.location.pathname === "/settings") {
                  document.getElementById("settings-recovery")?.scrollIntoView({ block: "start" });
                }
              }}
              className="inline-flex min-h-11 items-center rounded-full border border-line bg-canvas/60 px-3 text-xs font-bold text-accent transition hover:border-accent/40 hover:bg-accent/10"
            >
              Open Recovery
            </Link>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dismiss skip notice"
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
