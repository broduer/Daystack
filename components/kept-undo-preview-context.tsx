"use client";

import * as React from "react";
import type { KeptUndoPreviewTarget } from "@/lib/kept-undo-preview";

export interface KeptUndoPreviewDialogApi {
  openPreview: (target: KeptUndoPreviewTarget) => void;
}

const KeptUndoPreviewContext = React.createContext<KeptUndoPreviewDialogApi | null>(null);

/** Lets notices and toasts open the one read-only preview dialog. */
export function useOptionalKeptUndoPreviewDialog(): KeptUndoPreviewDialogApi | null {
  return React.useContext(KeptUndoPreviewContext);
}

export function KeptUndoPreviewDialogContextProvider({
  value,
  children,
}: {
  value: KeptUndoPreviewDialogApi;
  children: React.ReactNode;
}) {
  return (
    <KeptUndoPreviewContext.Provider value={value}>{children}</KeptUndoPreviewContext.Provider>
  );
}
