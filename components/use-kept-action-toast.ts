"use client";

import * as React from "react";
import { useOptionalApp } from "@/components/app-provider";
import { useOptionalKeptUndoPreviewDialog } from "@/components/kept-undo-preview-context";
import { useToast, type ToastAction, type ToastOptions, type ToastTone } from "@/components/ui/toast";
import { getBrowserUndoStorage } from "@/lib/browser-storage";
import type { PantryKeptActionId } from "@/lib/kept-action-undo";
import {
  keptUndoOutcomeToast,
  type KeptUndoCopyMeta,
} from "@/lib/kept-undo";
import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { keptUndoPreviewTarget } from "@/lib/kept-undo-preview";

export interface KeptUndoToastMessages {
  success: { title: string; description?: string; tone?: ToastTone };
  failure: { title: string; description: string };
}

export interface KeptCopyRunResult<T> {
  result: T;
  /** Token for the copy this action saved; null when no fresh copy was kept. */
  keptToken: string | null;
}

/**
 * Shared toast helper for kept Undo actions. One call runs the undo function
 * and shows either the success toast or the danger toast with the given copy.
 * It also builds the read-only Preview action for kept copies.
 */
export function useKeptActionToast() {
  const { toast } = useToast();
  const app = useOptionalApp();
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

  /**
   * Runs one action and reports whether that action saved a fresh kept copy.
   * A failed save leaves the old token in place, so ``keptToken`` stays null
   * and callers must not claim or offer Undo for it.
   */
  const runWithKeptCopy = React.useCallback(
    <T,>(
      id: KeptUndoRecoveryId,
      action: () => T,
      readToken?: () => string | null,
    ): KeptCopyRunResult<T> => {
      const read = readToken ?? (() => app?.getKeptUndoCopyToken(id) ?? null);
      const before = read();
      const result = action();
      const after = read();
      return {
        result,
        keptToken: after !== null && after !== before ? after : null,
      };
    },
    [app],
  );

  /**
   * Toast preview and Undo buttons only when this action saved a fresh copy.
   * No token means no stale Undo button and no preview for an older copy.
   */
  const keptCopyActions = React.useCallback(
    (
      id: KeptUndoRecoveryId,
      keptToken: string | null,
      onUndo: (expectedToken: string) => void,
    ): Pick<ToastOptions, "preview" | "action"> => {
      if (!keptToken) return {};
      return {
        preview: previewAction(id),
        action: {
          label: "Undo",
          onClick: () => onUndo(keptToken),
        },
      };
    },
    [previewAction],
  );

  /**
   * Undoes one captured copy and shows the exact outcome: the slot's success
   * words or the reason why the copy could not restore.
   */
  const runCapturedUndo = React.useCallback(
    (
      id: KeptUndoRecoveryId,
      keptToken: string,
      keptCopy: KeptUndoCopyMeta,
      successDescription?: string,
    ): boolean => {
      const outcome = app
        ? app.undoKeptCopy(id, keptToken)
        : { undone: false, reason: "unavailable" as const };
      if (outcome.undone) {
        toast({
          title: keptCopy.success.title,
          description: successDescription ?? keptCopy.success.description,
          tone: keptCopy.success.tone ?? "default",
        });
        return true;
      }
      toast(keptUndoOutcomeToast(outcome, keptCopy));
      return false;
    },
    [app, toast],
  );

  /**
   * Runs one action slot action and returns toast actions whose Undo uses the
   * copy wording captured at save time. A refused Undo says why it refused.
   */
  const runKeptAction = React.useCallback(
    <T,>(
      id: PantryKeptActionId,
      action: () => T,
      options?: { successDescription?: string },
    ): KeptCopyRunResult<T> & { keptActions: Pick<ToastOptions, "preview" | "action"> } => {
      const run = runWithKeptCopy(id, action);
      if (!run.keptToken) return { ...run, keptActions: {} };
      const keptCopy = app?.getKeptUndoCopyMeta(id) ?? null;
      if (!keptCopy) return { ...run, keptActions: {} };
      const keptToken = run.keptToken;
      return {
        ...run,
        keptActions: keptCopyActions(id, keptToken, (token) => {
          runCapturedUndo(id, token, keptCopy, options?.successDescription);
        }),
      };
    },
    [app, runWithKeptCopy, keptCopyActions, runCapturedUndo],
  );

  return {
    runUndo,
    undoAction,
    previewAction,
    runWithKeptCopy,
    keptCopyActions,
    runKeptAction,
  };
}
