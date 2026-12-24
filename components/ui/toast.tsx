"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ToastTone = "default" | "success" | "danger";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: ToastAction;
  /** Several buttons shown under the message, such as snooze choices. */
  actions?: ToastAction[];
  duration?: number;
}

interface ToastRecord extends ToastOptions {
  id: number;
}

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

const MAX_VISIBLE = 3;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastRecord[]>([]);
  const [mounted, setMounted] = React.useState(false);
  const timers = React.useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const counter = React.useRef(0);

  React.useEffect(() => {
    setMounted(true);
    const map = timers.current;
    return () => {
      for (const timer of map.values()) clearTimeout(timer);
      map.clear();
    };
  }, []);

  const dismiss = React.useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
    setToasts((previous) => previous.filter((entry) => entry.id !== id));
  }, []);

  const toast = React.useCallback(
    (options: ToastOptions) => {
      counter.current += 1;
      const id = counter.current;
      setToasts((previous) => [...previous.slice(-(MAX_VISIBLE - 1)), { ...options, id }]);
      const hasActions = Boolean(options.action) || (options.actions?.length ?? 0) > 0;
      const duration = options.duration ?? (hasActions ? 6500 : 4200);
      if (duration > 0) {
        const timer = setTimeout(() => dismiss(id), duration);
        timers.current.set(id, timer);
      }
      return id;
    },
    [dismiss],
  );

  const value = React.useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {mounted
        ? createPortal(
            <div
              aria-live="polite"
              aria-atomic="false"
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
  const Icon = tone === "success" ? CheckCircle2 : tone === "danger" ? AlertTriangle : Info;
  return (
    <div
      role="status"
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
                onClick={() => {
                  action.onClick();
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
      {entry.action && !(entry.actions && entry.actions.length > 0) ? (
        <button
          type="button"
          onClick={() => {
            entry.action?.onClick();
            onDismiss();
          }}
          className="shrink-0 rounded-full px-3 py-2 text-xs font-bold text-accent transition hover:bg-accent/10"
        >
          {entry.action.label}
        </button>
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
