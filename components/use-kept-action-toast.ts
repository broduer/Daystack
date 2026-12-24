"use client";

import * as React from "react";
import { useToast, type ToastAction, type ToastTone } from "@/components/ui/toast";

export interface KeptUndoToastMessages {
  success: { title: string; description?: string; tone?: ToastTone };
  failure: { title: string; description: string };
}

/**
 * Shared toast helper for kept Undo actions. One call runs the undo function
 * and shows either the success toast or the danger toast with the given copy.
 */
export function useKeptActionToast() {
  const { toast } = useToast();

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

  return { runUndo, undoAction };
}
