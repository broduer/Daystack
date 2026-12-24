"use client";

import * as React from "react";
import type { ToastOptions } from "@/lib/toast-state";

export type ShellDialogName = "demo" | "clear";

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
  loadDemo: () => number;
  resetAll: () => void;
  toast: (options: ToastOptions) => number;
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
}: UseShellDialogsOptions) {
  const [state, dispatch] = React.useReducer(shellDialogReducer, { open: null });

  const closeDialog = React.useCallback(() => {
    dispatch({ type: "close" });
  }, []);

  const loadDemoNow = React.useCallback(() => {
    const count = loadDemo();
    dispatch({ type: "close" });
    toast({
      title: "Demo mode loaded",
      description: `${count} cards are ready across Today, Pantry, Vault, and Week.`,
      tone: "success",
    });
    if (pathname !== "/") push("/");
  }, [loadDemo, pathname, push, toast]);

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

  const confirmClear = React.useCallback(() => {
    resetAll();
    dispatch({ type: "close" });
    toast({
      title: "Local data cleared",
      description: "Daystack is empty again. Dump something or load demo mode.",
    });
    if (pathname !== "/") push("/");
  }, [resetAll, pathname, push, toast]);

  return React.useMemo(
    () => ({
      demoDialogOpen: state.open === "demo",
      clearDialogOpen: state.open === "clear",
      closeDialog,
      loadDemoNow,
      handleDemoClick,
      openClearDialog,
      confirmClear,
    }),
    [state.open, closeDialog, loadDemoNow, handleDemoClick, openClearDialog, confirmClear],
  );
}
