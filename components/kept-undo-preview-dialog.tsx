"use client";

import * as React from "react";
import { RestorePreview } from "@/components/restore-preview";
import { useOptionalApp } from "@/components/app-provider";
import { Modal } from "@/components/ui/modal";
import {
  KeptUndoPreviewDialogContextProvider,
  type KeptUndoPreviewDialogApi,
} from "@/components/kept-undo-preview-context";
import { keptUndoFailureDescription } from "@/lib/kept-undo";
import { KEPT_UNDO_KEYS } from "@/lib/kept-undo-keys";
import {
  buildKeptUndoPreview,
  keptUndoPreviewRuntime,
  type KeptUndoPreviewResult,
  type KeptUndoPreviewTarget,
} from "@/lib/kept-undo-preview";

/** The shared refusal panel for any preview that cannot read or apply a copy. */
export function KeptUndoPreviewFailure({
  reason,
  failureChanged,
}: {
  reason: NonNullable<Extract<KeptUndoPreviewResult, { ok: false }>["reason"]>;
  failureChanged: string;
}) {
  return (
    <div
      role="status"
      data-kept-undo-preview-error
      className="rounded-2xl border border-danger/30 bg-danger/[0.06] p-3.5"
    >
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-ink">
        Preview unavailable
      </p>
      <p className="mt-1 text-xs font-semibold text-muted">Cannot preview this copy.</p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">
        {keptUndoFailureDescription(reason, { failureChanged })}
      </p>
    </div>
  );
}

/** Read-only panel shared by Recovery rows, notices, toasts, and the dialog. */
export function KeptUndoPreviewPanel({
  target,
  titleId,
  note = "Nothing is written until you press Undo. Only the changes shown here are restored.",
  emptyText = "No changes. This copy matches what is already here.",
}: {
  target: KeptUndoPreviewTarget;
  titleId?: string;
  note?: string;
  emptyText?: string;
}) {
  const app = useOptionalApp();
  const [, setStorageVersion] = React.useState(0);

  // Recompute while a preview is open when another tab or action changes a
  // kept copy, so the panel never shows an old result beside a changed copy.
  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === null ||
        Object.values(KEPT_UNDO_KEYS).includes(event.key as never)
      ) {
        setStorageVersion((version) => version + 1);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  let result: KeptUndoPreviewResult;
  if (!app) {
    result = { ok: false, reason: "unavailable" };
  } else {
    result = buildKeptUndoPreview({
      id: target.id,
      savedAt: target.savedAt,
      fingerprint: target.fingerprint,
      ...keptUndoPreviewRuntime(app),
    });
  }
  if (result.ok) {
    return (
      <RestorePreview
        preview={result.preview}
        titleId={titleId ?? `kept-undo-preview-${target.id}`}
        note={note}
        emptyText={emptyText}
      />
    );
  }
  return (
    <KeptUndoPreviewFailure
      reason={result.reason}
      failureChanged={target.failureChanged ?? "This kept copy could not restore."}
    />
  );
}

/**
 * One dialog host under AppProvider. It opens the same read-only panel from a
 * shared notice or a kept toast and closes without changing data.
 */
export function KeptUndoPreviewProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = React.useState<KeptUndoPreviewTarget | null>(null);
  const triggerRef = React.useRef<HTMLElement | null>(null);
  const openPreview = React.useCallback(
    (next: KeptUndoPreviewTarget, trigger?: HTMLElement | null) => {
      const active = trigger ?? (
        typeof document !== "undefined" &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body
          ? document.activeElement
          : null
      );
      triggerRef.current = active;
      setTarget(next);
    },
    [],
  );
  const closePreview = React.useCallback(() => setTarget(null), []);

  // Return focus to the button that opened the dialog after the dialog leaves
  // the page, so its modal focus trap cannot take focus back.
  React.useEffect(() => {
    if (target !== null || !triggerRef.current) return;
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger.isConnected) {
      trigger.focus();
      return;
    }
    // A toast can auto-dismiss while its preview stays open. Fall back to the
    // page main region so keyboard focus stays inside the page.
    const main = document.getElementById("main-content");
    if (main instanceof HTMLElement) main.focus();
  }, [target]);

  const value = React.useMemo<KeptUndoPreviewDialogApi>(
    () => ({ openPreview }),
    [openPreview],
  );
  return (
    <KeptUndoPreviewDialogContextProvider value={value}>
      {children}
      {target ? (
        <Modal
          open
          onClose={closePreview}
          title="Preview kept Undo"
          description={
            target.label
              ? `${target.label}. Read-only preview. Undo stays on the notice or toast.`
              : "Read-only preview. Undo stays on the notice or toast."
          }
        >
          <div data-kept-undo-dialog-preview>
            <KeptUndoPreviewPanel
              target={target}
              titleId="kept-undo-dialog-preview-title"
              note="Read-only preview. Close this panel, then press Undo on the notice or toast to restore this copy."
            />
          </div>
        </Modal>
      ) : null}
    </KeptUndoPreviewDialogContextProvider>
  );
}
