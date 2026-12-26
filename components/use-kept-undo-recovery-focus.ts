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
  markClearAllCancelled: () => void;
  markClearAllConfirmed: () => void;
  markClearOldCancelled: () => void;
  markClearOldConfirmed: () => void;
}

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
  const pendingRowRef = React.useRef<PendingRowFocus | null>(null);
  const returnToClearAllRef = React.useRef(false);
  const focusMessageRef = React.useRef(false);
  const returnToClearOldRef = React.useRef(false);
  const focusOldMessageRef = React.useRef(false);
  const focusAfterMessageRef = React.useRef(false);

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

  React.useEffect(() => {
    if (clearOldOpen) return;
    if (returnToClearOldRef.current) {
      returnToClearOldRef.current = false;
      (clearOldButtonRef.current ?? headingRef.current)?.focus();
    }
    if (focusOldMessageRef.current) {
      focusOldMessageRef.current = false;
      (messageRef.current ?? headingRef.current)?.focus();
    }
  }, [clearOldOpen]);

  React.useEffect(() => {
    if (!focusAfterMessageRef.current) return;
    focusAfterMessageRef.current = false;
    (messageRef.current ?? headingRef.current)?.focus();
  }, [message, entries]);

  const scheduleRowFocus = React.useCallback(
    (id: KeptUndoRecoveryId) => {
      pendingRowRef.current = nextRowFocusTarget(entries, id);
    },
    [entries],
  );

  const scheduleMessageFocus = React.useCallback(() => {
    focusAfterMessageRef.current = true;
  }, []);

  const markClearAllCancelled = React.useCallback(() => {
    returnToClearAllRef.current = true;
  }, []);

  const markClearAllConfirmed = React.useCallback(() => {
    focusMessageRef.current = true;
  }, []);

  const markClearOldCancelled = React.useCallback(() => {
    returnToClearOldRef.current = true;
  }, []);

  const markClearOldConfirmed = React.useCallback(() => {
    focusOldMessageRef.current = true;
  }, []);

  return {
    sectionRef,
    headingRef,
    clearAllButtonRef,
    clearOldButtonRef,
    messageRef,
    scheduleRowFocus,
    scheduleMessageFocus,
    markClearAllCancelled,
    markClearAllConfirmed,
    markClearOldCancelled,
    markClearOldConfirmed,
  };
}
