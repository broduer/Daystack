"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";

/** The shared kept notice shown next to cleared logs and kept action copies. */
export function KeptUndoNotice({
  message,
  onUndo,
  onPreview,
  actionLabel = "Undo clear",
  previewLabel = "Preview kept Undo",
  timeLeft,
}: {
  message: React.ReactNode;
  onUndo: () => void;
  onPreview?: (trigger?: HTMLElement | null) => void;
  actionLabel?: string;
  previewLabel?: string;
  timeLeft?: string;
}) {
  return (
    <div
      data-kept-undo-notice
      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2"
    >
      <div className="min-w-0 flex-1">
        <p className="text-[11px] font-semibold leading-relaxed text-muted">{message}</p>
        {timeLeft ? (
          <p
            data-kept-undo-time-left
            className="mt-0.5 text-[10.5px] font-bold text-faint"
          >
            {timeLeft}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
        {onPreview ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={(event) => onPreview(event.currentTarget)}
            aria-label={previewLabel}
            data-kept-undo-notice-preview
            className="h-11 px-3 text-xs"
          >
            Preview
          </Button>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onUndo()}
          className="h-11 px-3 text-xs"
        >
          {actionLabel}
        </Button>
      </div>
    </div>
  );
}
