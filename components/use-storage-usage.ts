"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { measureStorage, type StorageUsage } from "@/lib/storage-usage";
import { deepEqual } from "@/lib/deep-equal";
import { getStorageFullSnapshot, subscribeStorageFull } from "@/lib/storage-write";

const CHECK_INTERVAL_MS = 30_000;

/** Local storage use, or null before the first check or when the browser blocks it. Read-only. */
export function useStorageUsage(): StorageUsage | null {
  const { hydrated, items } = useApp();
  const [usage, setUsage] = React.useState<StorageUsage | null>(null);

  React.useEffect(() => {
    if (!hydrated) return;
    const refresh = () => {
      let next: StorageUsage | null = null;
      try {
        next = measureStorage(window.localStorage, getStorageFullSnapshot());
      } catch {
        // Blocked storage has nothing to measure.
      }
      setUsage((current) => (deepEqual(current, next) ? current : next));
    };
    // The change that caused this render is saved just after it.
    const first = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, CHECK_INTERVAL_MS);
    const unsubscribe = subscribeStorageFull(refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      unsubscribe();
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [hydrated, items]);

  return usage;
}
