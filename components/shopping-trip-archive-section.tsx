"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { formatShortDate, formatTime, parseIso } from "@/lib/dates";
import { clearKeptUndoOutcomeToast } from "@/lib/kept-undo-catalog";
import type { KeptClearUndoInfo, KeptUndoOutcome } from "@/lib/kept-undo";
import { formatTripQuantity } from "@/lib/shopping-trip";
import {
  shoppingTripArchiveEntryLine,
  shoppingTripArchiveRowAmount,
  type ShoppingTripArchiveEntry,
} from "@/lib/shopping-trip-archive";

/** Last five completed trips with a clear action that asks first. */
export function ShoppingTripArchiveSection({
  entries,
  keptUndo = null,
  onClear,
  onUndoClear,
  getUndoToken,
}: {
  entries: ShoppingTripArchiveEntry[];
  keptUndo?: KeptClearUndoInfo | null;
  onClear: (confirmed: boolean) => boolean;
  onUndoClear: (expectedSavedAt?: string) => KeptUndoOutcome;
  /** Token of the copy this clear made, so an older toast cannot undo a newer clear. */
  getUndoToken: () => string | null;
}) {
  const { toast } = useToast();
  const { runWithKeptCopy, keptCopyActions } = useKeptActionToast();
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  if (entries.length === 0 && !keptUndo) return null;

  const handleCancel = () => {
    onClear(false);
    setConfirmOpen(false);
  };

  const handleUndoClear = (count: number, expectedSavedAt?: string) => {
    const outcome = onUndoClear(expectedSavedAt);
    toast(clearKeptUndoOutcomeToast("shoppingTripArchive", count, outcome));
  };

  const handleConfirm = () => {
    const count = entries.length;
    const { result: cleared, keptToken } = runWithKeptCopy(
      "shoppingTripArchive",
      () => onClear(true),
      getUndoToken,
    );
    setConfirmOpen(false);
    if (!cleared) {
      toast({
        title: "Could not clear trip archive",
        description: "Browser storage is full or blocked. Nothing changed.",
        tone: "danger",
      });
      return;
    }
    const hidden = `${count === 1 ? "1 completed trip is" : `${count} completed trips are`} hidden for now.`;
    toast({
      title: "Trip archive cleared",
      description: keptToken ? `${hidden} Undo is kept for 24 hours.` : hidden,
      tone: "success",
      duration: 7000,
      ...keptCopyActions("shoppingTripArchive", keptToken, (token) => handleUndoClear(count, token)),
    });
  };

  return (
    <>
      <section
        aria-labelledby="trip-archive-title"
        data-trip-archive
        className="mt-3 rounded-2xl border border-line bg-canvas/35 px-3.5 py-2.5"
      >
        <details>
          <summary
            id="trip-archive-title"
            className="flex min-h-11 cursor-pointer select-none items-center justify-between gap-2 text-xs font-bold text-ink"
          >
            <span>
              Recent trips <span className="font-bold text-faint">({entries.length})</span>
            </span>
            <span className="text-[11px] font-semibold text-faint">Last 5</span>
          </summary>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            The last five completed shopping trips on this device, newest first, with their edited totals.
          </p>
          {entries.length === 0 ? (
            <p className="mt-2 rounded-2xl border border-dashed border-line-strong bg-surface/40 px-3.5 py-3 text-xs leading-relaxed text-faint">
              Trip archive cleared. The last clear is kept for Undo for 24 hours.
            </p>
          ) : (
            <>
              <ul aria-label="Recent shopping trips" className="mt-2 space-y-2">
                {entries.map((entry) => {
                  const completed = parseIso(entry.completedAt);
                  const dateLabel = completed
                    ? `${formatShortDate(completed)} · ${formatTime(completed)}`
                    : entry.completedAt;
                  return (
                    <li
                      key={entry.id}
                      data-trip-archive-entry={entry.id}
                      className="rounded-2xl border border-line/70 bg-surface/45 px-3 py-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                        <p className="min-w-0 flex-1 break-words text-xs font-bold text-ink">
                          {shoppingTripArchiveEntryLine(entry)}
                        </p>
                        <time
                          dateTime={entry.completedAt}
                          className="shrink-0 text-[11px] font-semibold text-faint"
                        >
                          {dateLabel}
                        </time>
                      </div>
                      <p className="mt-1 text-[11px] font-semibold text-muted">
                        Edited total: {formatTripQuantity(entry.totalQuantity)}{" "}
                        {entry.totalQuantity === 1 ? "item" : "items"}
                      </p>
                      {entry.added.length > 0 ? (
                        <ul aria-label={`Added rows on ${dateLabel}`} className="mt-1.5 space-y-0.5">
                          {entry.added.map((row, index) => (
                            <li
                              key={`${row.itemId}-${index}`}
                              className="flex items-start justify-between gap-2 text-[11px]"
                            >
                              <span className="min-w-0 flex-1 break-words font-semibold text-ink/85">
                                {row.title}
                              </span>
                              <span className="shrink-0 font-bold text-faint">
                                {shoppingTripArchiveRowAmount(row)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {entry.clearedExtras.length > 0 ? (
                        <p className="mt-1 break-words text-[11px] text-muted">
                          Cleared extras: {entry.clearedExtras.join(", ")}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmOpen(true)}
                className="mt-2 h-11 px-3 text-xs text-danger hover:bg-danger/10 hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                Clear trip archive
              </Button>
            </>
          )}
        </details>
      </section>

      <ConfirmDialog
        open={confirmOpen}
        onClose={handleCancel}
        title="Clear trip archive?"
        description={`This removes ${
          entries.length === 1 ? "1 completed trip" : `${entries.length} completed trips`
        } from the archive on this device. Pantry stock and cards stay as they are.`}
        confirmLabel="Clear archive"
        onConfirm={handleConfirm}
      />
    </>
  );
}
