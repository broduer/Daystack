export type ToastTone = "default" | "success" | "danger";

export interface ToastAction {
  label: string;
  /** Receives the button that started the action, so a dialog can return focus to it. */
  onClick: (trigger?: HTMLElement | null) => void;
}

export interface ToastOptions {
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: ToastAction;
  /** Read-only Preview button shown beside the action, such as Undo. */
  preview?: ToastAction;
  /** Several buttons shown under the message, such as snooze choices. */
  actions?: ToastAction[];
  /** Set false when another live region already announces this result. */
  announce?: boolean;
  duration?: number;
}

export interface ToastRecord extends ToastOptions {
  id: number;
}

export const TOAST_MAX_VISIBLE = 3;
export const TOAST_DEFAULT_DURATION_MS = 4200;
export const TOAST_ACTION_DURATION_MS = 6500;

/** Adds one toast and keeps at most the newest three visible. */
export function addToastRecord(previous: ToastRecord[], next: ToastRecord): ToastRecord[] {
  return [...previous.slice(-(TOAST_MAX_VISIBLE - 1)), next];
}

export function removeToastRecord(previous: ToastRecord[], id: number): ToastRecord[] {
  return previous.filter((entry) => entry.id !== id);
}

/** Actions keep a toast open longer. A duration of 0 stays until dismissed. */
export function toastDuration(
  options: Pick<ToastOptions, "action" | "preview" | "actions" | "duration">,
): number {
  if (options.duration !== undefined) return options.duration;
  const hasActions =
    Boolean(options.action) ||
    Boolean(options.preview) ||
    (options.actions?.length ?? 0) > 0;
  return hasActions ? TOAST_ACTION_DURATION_MS : TOAST_DEFAULT_DURATION_MS;
}
