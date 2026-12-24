"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";

/** The shared kept notice shown next to cleared logs and kept action copies. */
export function KeptUndoNotice({
  message,
  onUndo,
  actionLabel = "Undo clear",
}: {
  message: React.ReactNode;
  onUndo: () => void;
  actionLabel?: string;
}) {
  return (
    <div
      data-kept-undo-notice
      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2"
    >
      <p className="text-[11px] font-semibold leading-relaxed text-muted">{message}</p>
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
  );
}
