"use client";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatKeptUndoMadeAt } from "@/lib/kept-undo-catalog";

/** Asks before Reset All or Load Demo replaces an older 24-hour safety copy. */
export function SafetyReplaceDialog({
  open,
  kind,
  savedAt,
  onClose,
  onConfirm,
}: {
  open: boolean;
  kind: "reset" | "demo";
  savedAt: string | null;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const older = savedAt ? formatKeptUndoMadeAt(savedAt) : "an earlier reset or demo";
  const action = kind === "demo" ? "Loading demo" : "Clearing everything";
  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      title="Replace older safety copy?"
      description={`A safety copy from ${older} is still kept. ${action} now replaces it with a new copy that lasts 24 hours.`}
      cancelLabel="Keep older copy"
      confirmLabel={kind === "demo" ? "Replace and load demo" : "Replace and clear"}
      onConfirm={onConfirm}
    />
  );
}
