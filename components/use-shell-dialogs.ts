"use client";

import * as React from "react";
import type { ToastOptions } from "@/lib/toast-state";

export type ShellDialogName = "demo" | "clear" | "replaceSafety";

export interface ShellDialogState {
  open: ShellDialogName | null;
}

export type ShellDialogAction =
  | { type: "open"; dialog: ShellDialogName }
  | { type: "close" };

export function shellDialogReducer(state: ShellDialogState, action: ShellDialogAction): ShellDialogState {
  if (action.type === "open") return state.open === action.dialog ? state : { open: action.dialog };
  return state.open === null ? state : { open: null };
}

/** Chooses what a click on Demo does: ignore, ask first, or load immediately. */
export function demoClickIntent(hydrated: boolean, hasData: boolean): "ignore" | "confirm" | "load" {
  if (!hydrated) return "ignore";
  return hasData ? "confirm" : "load";
}

interface UseShellDialogsOptions {
  hydrated: boolean;
  hasData: boolean;
  pathname: string;
  push: (href: string) => void;
  loadDemo: (options?: { replaceSafety?: boolean }) => number;
  resetAll: (options?: { replaceSafety?: boolean }) => boolean | void;
  toast: (options: ToastOptions) => number;
  /** An active older safety copy that needs confirmation before replacement. */
  safetyUndo?: { savedAt: string; kind: "reset" | "demo" } | null;
}

/**
 * Open state and actions for the demo and clear confirmation dialogs in
 * AppShell. The dialogs, toasts, and navigation leave AppShell focused on layout.
 */
export function useShellDialogs({
  hydrated,
  hasData,
  pathname,
  push,
  loadDemo,
  resetAll,
  toast,
  safetyUndo = null,
}: UseShellDialogsOptions) {
  const [state, dispatch] = React.useReducer(shellDialogReducer, { open: null });
  const [replaceAction, setReplaceAction] = React.useState<"demo" | "clear" | null>(null);

  const closeDialog = React.useCallback(() => {
    setReplaceAction(null);
    dispatch({ type: "close" });
  }, []);

  const finishDemoLoad = React.useCallback(
    (count: number) => {
      dispatch({ type: "close" });
      setReplaceAction(null);
      toast({
        title: "Demo mode loaded",
        description: `${count} cards are ready across Today, Pantry, Vault, and Week. A safety copy of your previous data is kept for 24 hours.`,
        tone: "success",
      });
      if (pathname !== "/") push("/");
    },
    [pathname, push, toast],
  );

  const loadDemoNow = React.useCallback(() => {
    if (safetyUndo) {
      setReplaceAction("demo");
      dispatch({ type: "open", dialog: "replaceSafety" });
      return;
    }
    const count = loadDemo();
    if (count < 0) {
      toast({
        title: "Could not load demo mode",
        description: "Browser storage blocked the change. Some saved archives may have changed. Check Safety Undo and try again.",
        tone: "danger",
      });
      return;
    }
    finishDemoLoad(count);
  }, [safetyUndo, loadDemo, finishDemoLoad, toast]);

  const handleDemoClick = React.useCallback(() => {
    const intent = demoClickIntent(hydrated, hasData);
    if (intent === "ignore") return;
    if (intent === "confirm") {
      dispatch({ type: "open", dialog: "demo" });
      return;
    }
    loadDemoNow();
  }, [hydrated, hasData, loadDemoNow]);

  const openClearDialog = React.useCallback(() => {
    dispatch({ type: "open", dialog: "clear" });
  }, []);

  const finishClear = React.useCallback(
    (replacedSafety: boolean) => {
      dispatch({ type: "close" });
      setReplaceAction(null);
      toast({
        title: "Local data cleared",
        description: replacedSafety
          ? "Daystack is empty again. A safety copy is kept for 24 hours so you can undo this."
          : "Daystack is empty again. Dump something or load demo mode.",
      });
      if (pathname !== "/") push("/");
    },
    [pathname, push, toast],
  );

  const confirmClear = React.useCallback(() => {
    if (safetyUndo) {
      setReplaceAction("clear");
      dispatch({ type: "open", dialog: "replaceSafety" });
      return;
    }
    const ok = resetAll();
    if (ok === false) {
      dispatch({ type: "close" });
      toast({
        title: "Could not clear local data",
        description: "Browser storage blocked the change. Some saved archives may have changed. Check Safety Undo and try again.",
        tone: "danger",
      });
      return;
    }
    finishClear(false);
  }, [safetyUndo, resetAll, finishClear, toast]);

  const confirmReplaceSafety = React.useCallback(() => {
    if (replaceAction === "demo") {
      const count = loadDemo({ replaceSafety: true });
      if (count >= 0) finishDemoLoad(count);
      else {
        closeDialog();
        toast({
          title: "Could not load demo mode",
          description: "Browser storage blocked the change. Some saved archives may have changed. Check Safety Undo and try again.",
          tone: "danger",
        });
      }
      return;
    }
    if (replaceAction === "clear") {
      const ok = resetAll({ replaceSafety: true });
      if (ok === false) {
        closeDialog();
        toast({
          title: "Could not clear local data",
          description: "Browser storage blocked the change. Some saved archives may have changed. Check Safety Undo and try again.",
          tone: "danger",
        });
        return;
      }
      finishClear(true);
      return;
    }
    closeDialog();
  }, [replaceAction, loadDemo, resetAll, finishDemoLoad, finishClear, closeDialog, toast]);

  return React.useMemo(
    () => ({
      demoDialogOpen: state.open === "demo",
      clearDialogOpen: state.open === "clear",
      replaceSafetyDialogOpen: state.open === "replaceSafety",
      replaceSafetyAction: replaceAction,
      closeDialog,
      loadDemoNow,
      handleDemoClick,
      openClearDialog,
      confirmClear,
      confirmReplaceSafety,
    }),
    [
      state.open,
      replaceAction,
      closeDialog,
      loadDemoNow,
      handleDemoClick,
      openClearDialog,
      confirmClear,
      confirmReplaceSafety,
    ],
  );
}
