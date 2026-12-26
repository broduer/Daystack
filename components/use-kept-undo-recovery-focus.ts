"use client";

import * as React from "react";
import type { KeptUndoRecoveryId } from "@/lib/kept-undo-catalog";
import {
  applyRowFocus,
  nextRowFocusTarget,
  resolveRowFocusTarget,
  type PendingRowFocus,
} from "@/lib/kept-undo-focus";

export interface KeptUndoRecoveryFocusOptions {
  entries: readonly { id: KeptUndoRecoveryId }[];
  clearAllOpen: boolean;
}

export interface KeptUndoRecoveryFocus {
  sectionRef: React.RefObject<HTMLElement | null>;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  clearAllButtonRef: React.RefObject<HTMLButtonElement | null>;
  messageRef: React.RefObject<HTMLParagraphElement | null>;
  scheduleRowFocus: (id: KeptUndoRecoveryId) => void;
  markClearAllCancelled: () => void;
  markClearAllConfirmed: () => void;
}

/**
 * Focus moves for the Recovery card: after a row Undo or Clear succeeds, focus
 * goes to the next row button, or to the Recovery heading when no row is left.
 * A refused Undo leaves the row in place, so focus stays on that row. After
 * Clear all, Cancel returns focus to the Clear all button and a confirm moves
 * focus to the result message.
 */
export function useKeptUndoRecoveryFocus({
  entries,
  clearAllOpen,
}: KeptUndoRecoveryFocusOptions): KeptUndoRecoveryFocus {
  const sectionRef = React.useRef<HTMLElement>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const clearAllButtonRef = React.useRef<HTMLButtonElement>(null);
  const messageRef = React.useRef<HTMLParagraphElement>(null);
  const pendingRowRef = React.useRef<PendingRowFocus | null>(null);
  const returnToClearAllRef = React.useRef(false);
  const focusMessageRef = React.useRef(false);

  React.useEffect(() => {
    const pending = pendingRowRef.current;
    if (pending === null) return;
    pendingRowRef.current = null;
    const target = resolveRowFocusTarget(pending, entries);
    if (target === null) return;
    applyRowFocus(target, sectionRef.current, headingRef.current);
  }, [entries]);

  React.useEffect(() => {
    if (clearAllOpen) return;
    if (returnToClearAllRef.current) {
      returnToClearAllRef.current = false;
      (clearAllButtonRef.current ?? headingRef.current)?.focus();
    }
    if (focusMessageRef.current) {
      focusMessageRef.current = false;
      (messageRef.current ?? headingRef.current)?.focus();
    }
  }, [clearAllOpen]);

  const scheduleRowFocus = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      pendingRowRef.current = nextRowFocusTarget(entries, id);
    },
    [entries],
  );

  const markClearAllCancelled = React.useCallback(() => {
    returnToClearAllRef.current = true;
  }, []);

  const markClearAllConfirmed = React.useCallback(() => {
    focusMessageRef.current = true;
  }, []);

  return {
    sectionRef,
    headingRef,
    clearAllButtonRef,
    messageRef,
    scheduleRowFocus,
    markClearAllCancelled,
    markClearAllConfirmed,
  };
}
