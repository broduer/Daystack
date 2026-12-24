"use client";

import * as React from "react";
import { Trash2 } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { KeptUndoNotice } from "@/components/kept-undo-notice";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { formatShortDate, formatTime, fromDateInputValue, parseIso } from "@/lib/dates";
import type { KeptClearUndoInfo } from "@/lib/kept-undo";
import type { ReviewMoveLogEntry } from "@/lib/review-log";

/** Last twenty Week review moves with a clear action that asks first. */
export function ReviewMoveLog({
  entries,
  onClear,
  onUndoClear,
  getUndoToken,
  keptUndo = null,
}: {
  entries: ReviewMoveLogEntry[];
  onClear: (confirmed: boolean) => void;
  onUndoClear: (expectedSavedAt?: string) => boolean;
  /** Cleared time of the copy this clear made, so an older toast cannot undo a newer clear. */
  getUndoToken?: () => string | null;
  /** Last cleared log, kept for Undo for up to 24 hours. */
  keptUndo?: KeptClearUndoInfo | null;
}) {
  const { toast } = useToast();
  const [confirmOpen, setConfirmOpen] = React.useState(false);

  const handleCancel = () => {
    onClear(false);
    setConfirmOpen(false);
  };

  const handleUndoClear = (expectedSavedAt?: string) => {
    const restored = onUndoClear(expectedSavedAt);
    toast(
      restored
        ? {
            title: "Move log restored",
            description: "The cleared moves are back. Newer moves stay too.",
            tone: "success",
          }
        : {
            title: "Could not undo clear",
            description: "The 24-hour Undo copy has expired or a newer clear replaced it. The move log stays as it is.",
            tone: "danger",
          },
    );
  };

  const handleConfirm = () => {
    const count = entries.length;
    onClear(true);
    const undoToken = getUndoToken?.() ?? undefined;
    setConfirmOpen(false);
    toast({
      title: "Move log cleared",
      description: `${count === 1 ? "1 move is" : `${count} moves are`} hidden for now. Undo is kept for 24 hours.`,
      tone: "success",
      duration: 7000,
      action: {
        label: "Undo",
        onClick: () => handleUndoClear(undoToken),
      },
    });
  };

  return (
    <>
      <div aria-labelledby="review-log-heading" className="border-t border-line/70 pt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 id="review-log-heading" className="text-sm font-bold text-ink">
            Move log
          </h3>
          <span className="rounded-full border border-line bg-canvas/45 px-2 py-0.5 text-[11px] font-bold text-muted">
            {entries.length} {entries.length === 1 ? "move" : "moves"}
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-faint">
          The last twenty Week review moves on this device, newest first.
        </p>
        {entries.length === 0 ? (
          <p className="mt-2 rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
            {keptUndo
              ? "Move log cleared. The last clear is kept for Undo below."
              : "No review moves yet. Move an overdue card and it shows here."}
          </p>
        ) : (
          <>
            <ul className="mt-2 space-y-1.5" aria-label="Review move log">
              {entries.map((entry) => {
                const movedAt = parseIso(entry.movedAt);
                const from = fromDateInputValue(entry.fromDate);
                const to = fromDateInputValue(entry.toDate);
                const fromLabel = from ? formatShortDate(from) : entry.fromDate;
                const toLabel = to ? formatShortDate(to) : entry.toDate;
                return (
                  <li
                    key={entry.id}
                    className="flex items-start justify-between gap-3 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-sm font-semibold text-ink/90">{entry.itemTitle}</p>
                      <p className="mt-0.5 text-[11px] font-semibold text-muted">
                        <span>{fromLabel}</span>
                        <span aria-hidden="true"> → </span>
                        <span className="sr-only"> to </span>
                        <span>{toLabel}</span>
                      </p>
                    </div>
                    <time
                      dateTime={entry.movedAt}
                      className="shrink-0 text-right text-[11px] font-semibold leading-relaxed text-faint"
                    >
                      {movedAt ? `${formatShortDate(movedAt)} · ${formatTime(movedAt)}` : entry.movedAt}
                    </time>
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
              Clear move log
            </Button>
          </>
        )}
        {keptUndo ? (
          <div className="mt-2">
            <KeptUndoNotice
              message={
                <>
                  {keptUndo.count === 1
                    ? "1 cleared move is"
                    : `${keptUndo.count} cleared moves are`}{" "}
                  kept for Undo for 24 hours.
                </>
              }
              onUndo={() => handleUndoClear()}
            />
          </div>
        ) : null}
      </div>

      <Modal
        open={confirmOpen}
        onClose={handleCancel}
        title="Clear review move log?"
        description={`This removes ${entries.length === 1 ? "1 move" : `${entries.length} moves`} from the move log on this device. The cards and their dates stay as they are.`}
        footer={
          <>
            <Button variant="ghost" onClick={handleCancel}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleConfirm}>
              Clear log
            </Button>
          </>
        }
      />
    </>
  );
}
