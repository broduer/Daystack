"use client";

import * as React from "react";
import type { BackupExport } from "@/components/use-backup-tools";
import { readBrowserStorageValueStrict } from "@/lib/browser-storage";
import { browserDailyCopyStorage, createDailyCopyStore, type DailyCopy } from "@/lib/daily-copy";
import { findDamagedData } from "@/lib/damaged-data";
import type { PersistedState } from "@/lib/storage";

const CHANGE_EVENT = "daystack:daily-copy";
const CHECK_INTERVAL_MS = 60 * 60_000;

export const dailyCopyStore = createDailyCopyStore(browserDailyCopyStorage, () => window.dispatchEvent(new Event(CHANGE_EVENT)));

interface DailyCopyRunnerOptions {
  hydrated: boolean;
  stateRef: { current: PersistedState };
  exportBackup: () => BackupExport;
}

/** Saves one copy a day: when the app opens, comes back into view, or stays open overnight. */
export function useDailyCopyRunner({ hydrated, stateRef, exportBackup }: DailyCopyRunnerOptions): void {
  React.useEffect(() => {
    if (!hydrated) return;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      void dailyCopyStore.saveIfDue({
        items: stateRef.current.items,
        damaged: findDamagedData(readBrowserStorageValueStrict).length > 0,
        now: new Date(),
        build: () => {
          const { text, problems } = exportBackup();
          return problems.length > 0 ? null : text;
        },
      });
    };
    check();
    const timer = window.setInterval(check, CHECK_INTERVAL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [hydrated, stateRef, exportBackup]);
}

/** The saved daily copy, or undefined until it has been read. */
export function useDailyCopy(): DailyCopy | null | undefined {
  const [copy, setCopy] = React.useState<DailyCopy | null | undefined>(undefined);
  React.useEffect(() => {
    let active = true;
    const refresh = () => {
      void dailyCopyStore.read().then((next) => { if (active) setCopy(next); });
    };
    refresh();
    window.addEventListener(CHANGE_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener(CHANGE_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return copy;
}
