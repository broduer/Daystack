"use client";

import * as React from "react";
import { readBrowserStorageValue } from "@/lib/browser-storage";

/** One small saved value, kept up to date with other tabs. Null before the page is ready. */
export function useStoredValue<T>(key: string, parse: (raw: string | null) => T): T | null {
  const subscribe = React.useCallback((onChange: () => void) => {
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === key) onChange(); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);
  const raw = React.useSyncExternalStore<string | null | undefined>(subscribe, () => readBrowserStorageValue(key), () => undefined);
  return React.useMemo(() => (raw === undefined ? null : parse(raw)), [raw, parse]);
}
