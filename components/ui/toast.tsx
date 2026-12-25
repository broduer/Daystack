"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { useToastState } from "@/components/use-toast-state";
import { cn } from "@/lib/utils";
import type { ToastOptions, ToastRecord } from "@/lib/toast-state";

export type { ToastAction, ToastOptions, ToastTone } from "@/lib/toast-state";

interface ToastContextValue {
  toast: (options: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const context = React.useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside ToastProvider");
  return context;
}

/** For shared UI that can render without the toast provider in tests. */
export function useOptionalToast(): ToastContextValue | null {
  return React.useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { toasts, toast, dismiss } = useToastState();
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const value = React.useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {mounted
        ? createPortal(
            <div
              className="pointer-events-none fixed inset-x-0 bottom-[calc(5.75rem+env(safe-area-inset-bottom))] z-[100] flex flex-col items-center gap-2 px-4 lg:bottom-6"
            >
              {toasts.map((entry) => (
                <ToastCard key={entry.id} entry={entry} onDismiss={() => dismiss(entry.id)} />
              ))}
            </div>,
            document.body,
          )
        : null}
    </ToastContext.Provider>
  );
}

function ToastCard({ entry, onDismiss }: { entry: ToastRecord; onDismiss: () => void }) {
  const tone = entry.tone ?? "default";
  const announce = entry.announce !== false;
  const Icon = tone === "success" ? CheckCircle2 : tone === "danger" ? AlertTriangle : Info;
  return (
    <div
      role={announce ? "status" : undefined}
      data-toast-announce={announce ? "true" : "false"}
      className="pointer-events-auto flex w-full max-w-md animate-toast-in items-start gap-3 rounded-2xl border border-line-strong bg-surface-2/95 p-3.5 pr-2.5 text-ink shadow-[0_24px_60px_-18px_rgba(0,0,0,0.95)] backdrop-blur-xl"
    >
      <span
        className={cn(
          "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
          tone === "success" && "bg-accent/15 text-accent",
          tone === "danger" && "bg-danger/15 text-danger",
          tone === "default" && "bg-white/[0.06] text-ink",
        )}
      >
        <Icon className="h-4 w-4" strokeWidth={2} />
      </span>
      <div className="min-w-0 flex-1 py-0.5">
        <p className="text-sm font-semibold leading-snug">{entry.title}</p>
        {entry.description ? <p className="mt-0.5 text-xs leading-relaxed text-muted">{entry.description}</p> : null}
        {entry.actions && entry.actions.length > 0 ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {entry.actions.map((action, index) => (
              <button
                key={`${action.label}-${index}`}
                type="button"
                onClick={(event) => {
                  action.onClick(event.currentTarget);
                  onDismiss();
                }}
                className="inline-flex min-h-11 items-center rounded-full border border-line bg-canvas/60 px-3 text-xs font-bold text-accent transition hover:border-accent/40 hover:bg-accent/10"
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {(entry.preview || entry.action) && !(entry.actions && entry.actions.length > 0) ? (
        <div className="flex shrink-0 items-center gap-0.5">
          {entry.preview ? (
            <button
              type="button"
              data-kept-undo-toast-preview
              onClick={(event) => entry.preview?.onClick(event.currentTarget)}
              className="inline-flex min-h-11 items-center justify-center rounded-full px-3 text-xs font-bold text-muted transition hover:bg-white/[0.06] hover:text-ink"
            >
              {entry.preview.label}
            </button>
          ) : null}
          {entry.action ? (
            <button
              type="button"
              onClick={(event) => {
                entry.action?.onClick(event.currentTarget);
                onDismiss();
              }}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-3 text-xs font-bold text-accent transition hover:bg-accent/10"
            >
              {entry.action.label}
            </button>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-faint transition hover:bg-white/[0.06] hover:text-ink"
      >
        <X className="h-4 w-4" strokeWidth={1.8} />
      </button>
    </div>
  );
}
