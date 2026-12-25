"use client";

import * as React from "react";
import { useOptionalKeptUndoPreviewDialog } from "@/components/kept-undo-preview-context";
import { useToast, type ToastAction, type ToastTone } from "@/components/ui/toast";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { keptUndoPreviewTarget } from "@/lib/kept-undo-preview";

export interface KeptUndoToastMessages {
  success: { title: string; description?: string; tone?: ToastTone };
  failure: { title: string; description: string };
}

/**
 * Shared toast helper for kept Undo actions. One call runs the undo function
 * and shows either the success toast or the danger toast with the given copy.
 * It also builds the read-only Preview action for kept copies.
 */
export function useKeptActionToast() {
  const { toast } = useToast();
  const previewDialog = useOptionalKeptUndoPreviewDialog();

  const runUndo = React.useCallback(
    (undo: () => boolean, messages: KeptUndoToastMessages): boolean => {
      if (!undo()) {
        toast({
          title: messages.failure.title,
          description: messages.failure.description,
          tone: "danger",
        });
        return false;
      }
      toast({
        title: messages.success.title,
        description: messages.success.description,
        tone: messages.success.tone ?? "default",
      });
      return true;
    },
    [toast],
  );

  const undoAction = React.useCallback(
    (undo: () => boolean, messages: KeptUndoToastMessages, label = "Undo"): ToastAction => ({
      label,
      onClick: () => {
        runUndo(undo, messages);
      },
    }),
    [runUndo],
  );

  /** Preview button for a toast whose Undo uses one kept copy slot. */
  const previewAction = React.useCallback(
    (id: KeptUndoRecoveryId, label = "Preview"): ToastAction | undefined => {
      if (!previewDialog) return undefined;
      let target: ReturnType<typeof keptUndoPreviewTarget> | null = null;
      try {
        const entry = loadKeptUndoRecoveryEntries(getBrowserUndoStorage(), new Date()).find(
          (candidate) => candidate.id === id,
        );
        if (entry) target = keptUndoPreviewTarget(entry);
      } catch {
        target = null;
      }
      if (!target) return undefined;
      const previewTarget = target;
      return {
        label,
        onClick: (trigger) => previewDialog.openPreview(previewTarget, trigger),
      };
    },
    [previewDialog],
  );

  return { runUndo, undoAction, previewAction };
}
