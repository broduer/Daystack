"use client";

import * as React from "react";
import { KeptUndoNotice } from "@/components/kept-undo-notice";
import { useApp } from "@/components/app-provider";
import { useOptionalKeptUndoPreviewDialog } from "@/components/kept-undo-preview-context";
import { Button } from "@/components/ui/button";
import { useOptionalToast } from "@/components/ui/toast";
import { formatKeptUndoTimeLeft } from "@/lib/kept-undo-catalog";
import {
  keptUndoCopyToken,
  keptUndoOutcomeToast,
  type KeptUndoActiveCopy,
} from "@/lib/kept-undo";
import { keptUndoPreviewTarget } from "@/lib/kept-undo-preview";

/**
 * Shared kept notices for every slot copy, plus one command for the newest
 * kept copy. It sits above page content so a copy stays visible and undoable
 * after the card or log changes, another screen opens, or the page reloads.
 */
export function KeptUndoNotices() {
  const { keptUndoActiveCopies, undoKeptCopy, undoNewestKeptCopy } = useApp();
  const toastContext = useOptionalToast();
  const previewDialog = useOptionalKeptUndoPreviewDialog();
  const newest = keptUndoActiveCopies[0] ?? null;
  const newestToken = newest ? keptUndoCopyToken(newest) : null;
  const [nowMs, setNowMs] = React.useState(() => Date.now());

  React.useEffect(() => {
    if (!newestToken) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [newestToken]);

  if (!newest) return null;

  const handleCopyUndo = (copy: KeptUndoActiveCopy) => {
    const outcome = undoKeptCopy(copy.id, copy.token);
    toastContext?.toast(keptUndoOutcomeToast(outcome, copy.copy));
  };

  const handleNewestUndo = () => {
    const outcome = undoNewestKeptCopy(keptUndoCopyToken(newest));
    toastContext?.toast(
      keptUndoOutcomeToast(outcome, newest.copy, "Could not undo newest copy"),
    );
  };

  return (
    <div data-kept-undo-notices className="mb-5 space-y-2">
      <div
        data-kept-newest-undo
        className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-line/70 bg-surface/40 px-3 py-2"
      >
        <p className="min-w-0 flex-1 text-[11px] font-semibold leading-relaxed text-muted">
          Newest kept copy:{" "}
          <span className="text-ink">{newest.copy.command}</span>
        </p>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {previewDialog ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={(event) =>
                previewDialog.openPreview(keptUndoPreviewTarget(newest), event.currentTarget)
              }
              aria-label={`Preview newest copy: ${newest.copy.command}`}
              data-kept-newest-preview
              className="h-11 shrink-0 px-3 text-xs"
            >
              Preview
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleNewestUndo}
            aria-label={`Undo newest copy: ${newest.copy.command}`}
            className="h-11 shrink-0 px-3 text-xs"
          >
            Undo newest copy
          </Button>
        </div>
      </div>
      {keptUndoActiveCopies.map((copy) => (
        <KeptUndoNotice
          key={copy.id}
          message={copy.copy.notice.message}
          onUndo={() => handleCopyUndo(copy)}
          onPreview={
            previewDialog
              ? (trigger) => previewDialog.openPreview(keptUndoPreviewTarget(copy), trigger)
              : undefined
          }
          previewLabel={`Preview kept Undo: ${copy.copy.command}`}
          actionLabel={copy.copy.notice.actionLabel}
          timeLeft={formatKeptUndoTimeLeft(
            copy.expiresAt,
            Math.max(nowMs, Date.parse(copy.savedAt) || 0),
          )}
        />
      ))}
    </div>
  );
}
