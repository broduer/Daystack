"use client";

import * as React from "react";
import type { KeptUndoRecoveryId } from "@/lib/kept-undo-catalog";
import {
  applyRowFocus,
  nextRowFocusTarget,
  resolveRowFocusTarget,
  type PendingRowFocus,
} from "@/lib/kept-undo-focus";

export type KeptUndoRecoveryFocusButton = "clearAll" | "clearOld";

export interface KeptUndoRecoveryFocusOptions {
  entries: readonly { id: KeptUndoRecoveryId }[];
  clearAllOpen: boolean;
  clearOldOpen?: boolean;
  /** The displayed result line, so focus can move to it after an action. */
  message?: string | null;
}

export interface KeptUndoRecoveryFocus {
  sectionRef: React.RefObject<HTMLElement | null>;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  clearAllButtonRef: React.RefObject<HTMLButtonElement | null>;
  clearOldButtonRef: React.RefObject<HTMLButtonElement | null>;
  messageRef: React.RefObject<HTMLParagraphElement | null>;
  scheduleRowFocus: (id: KeptUndoRecoveryId) => void;
  scheduleMessageFocus: () => void;
  scheduleButtonFocus: (button: KeptUndoRecoveryFocusButton) => void;
}

type PendingRecoveryFocus =
  | { kind: "row"; row: PendingRowFocus }
  | { kind: "message" }
  | { kind: "button"; button: KeptUndoRecoveryFocusButton };

/**
 * Focus moves for the Recovery card: after a row Undo or Clear succeeds, focus
 * goes to the next row button, or to the Recovery heading when no row is left.
 * A refused Undo leaves the row in place, so focus stays on that row. After
 * Clear all or Clear old copies, Cancel returns focus to its button and a
 * confirm moves focus to the result message. Undo clear also moves focus to
 * the result message when the button disappears.
 */
export function useKeptUndoRecoveryFocus({
  entries,
  clearAllOpen,
  clearOldOpen = false,
  message = null,
}: KeptUndoRecoveryFocusOptions): KeptUndoRecoveryFocus {
  const sectionRef = React.useRef<HTMLElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const clearAllButtonRef = React.useRef<HTMLButtonElement>(null);
  const clearOldButtonRef = React.useRef<HTMLButtonElement>(null);
  const messageRef = React.useRef<HTMLParagraphElement>(null);
  const pendingFocusRef = React.useRef<PendingRecoveryFocus | null>(null);

  React.useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending || pending.kind !== "row") return;
    pendingFocusRef.current = null;
    const target = resolveRowFocusTarget(pending.row, entries);
    if (target === null) return;
    applyRowFocus(target, sectionRef.current, headingRef.current);
  }, [entries]);

  React.useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending || pending.kind === "row") return;
    if (pending.kind === "button") {
      const dialogOpen = pending.button === "clearAll" ? clearAllOpen : clearOldOpen;
      if (dialogOpen) return;
      pendingFocusRef.current = null;
      const button =
        pending.button === "clearAll" ? clearAllButtonRef.current : clearOldButtonRef.current;
      (button ?? headingRef.current)?.focus();
      return;
    }
    if (clearAllOpen || clearOldOpen) return;
    pendingFocusRef.current = null;
    (messageRef.current ?? headingRef.current)?.focus();
  }, [clearAllOpen, clearOldOpen, message, entries]);

  const scheduleRowFocus = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      const row = nextRowFocusTarget(entries, id);
      pendingFocusRef.current = row ? { kind: "row", row } : null;
    },
    [entries],
  );

  const scheduleMessageFocus = React.useCallback(() => {
    pendingFocusRef.current = { kind: "message" };
  }, []);

  const scheduleButtonFocus = React.useCallback((button: KeptUndoRecoveryFocusButton) => {
    pendingFocusRef.current = { kind: "button", button };
  }, []);

  return {
    sectionRef,
    headingRef,
    clearAllButtonRef,
    clearOldButtonRef,
    messageRef,
    scheduleRowFocus,
    scheduleMessageFocus,
    scheduleButtonFocus,
  };
}
