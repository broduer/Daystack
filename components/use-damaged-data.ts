"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { readBrowserStorageValueStrict } from "@/lib/browser-storage";
import { findDamagedData, isDamagedDataKey, type DamagedSection } from "@/lib/damaged-data";
import { deepEqual } from "@/lib/deep-equal";

/** Saved data on this device that cannot be fully read. Read-only. */
export function useDamagedData(): { damaged: DamagedSection[]; refresh: () => void } {
  const { hydrated } = useApp();
  const [damaged, setDamaged] = React.useState<DamagedSection[]>([]);
  const refresh = React.useCallback(() => {
    const next = findDamagedData(readBrowserStorageValueStrict);
    setDamaged((current) => (deepEqual(current, next) ? current : next));
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    refresh();
    const onStorage = (event: StorageEvent) => {
      if (isDamagedDataKey(event.key)) refresh();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", refresh);
    };
  }, [hydrated, refresh]);

  return { damaged, refresh };
}
