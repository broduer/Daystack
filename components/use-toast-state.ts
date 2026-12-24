"use client";

import * as React from "react";
import {
  addToastRecord,
  removeToastRecord,
  toastDuration,
  type ToastOptions,
  type ToastRecord,
} from "@/lib/toast-state";

/**
 * Toast queue, ids, and auto-dismiss timers. ToastProvider renders the queue;
 * this hook keeps the state and timer cleanup in one focused place.
 */
export function useToastState() {
  const [toasts, setToasts] = React.useState<ToastRecord[]>([]);
  const timers = React.useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const counter = React.useRef(0);

  React.useEffect(() => {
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
    setToasts((previous) => removeToastRecord(previous, id));
  }, []);

  const toast = React.useCallback(
    (options: ToastOptions) => {
      counter.current += 1;
      const id = counter.current;
      setToasts((previous) => addToastRecord(previous, { ...options, id }));
      const duration = toastDuration(options);
      if (duration > 0) {
        const timer = setTimeout(() => dismiss(id), duration);
        timers.current.set(id, timer);
      }
      return id;
    },
    [dismiss],
  );

  return React.useMemo(() => ({ toasts, toast, dismiss }), [toasts, toast, dismiss]);
}
