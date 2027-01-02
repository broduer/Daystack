"use client";

import * as React from "react";
import { BACKUP_PASSWORD_STORAGE_KEY, createBackupPasswordStore, type BackupPasswordState } from "@/lib/backup-password";
import { clearBrowserStorageValue, notifyBrowserStorageKey, readBrowserStorageValue } from "@/lib/browser-storage";
import type { BackupKey } from "@/lib/protected-backup";
import { browserSingleRecordStorage } from "@/lib/single-record-db";
import { writeLocalStorageValue } from "@/lib/storage-write";

export const backupPasswordStore = createBackupPasswordStore(
  () => browserSingleRecordStorage<BackupKey>("daystack-backup-password", "keys"),
  {
    read: () => readBrowserStorageValue(BACKUP_PASSWORD_STORAGE_KEY) !== null,
    write: (on) => {
      if (on) return writeLocalStorageValue(BACKUP_PASSWORD_STORAGE_KEY, "on", { warnLabel: "[daystack] Could not save the backup password." });
      clearBrowserStorageValue(BACKUP_PASSWORD_STORAGE_KEY);
      return readBrowserStorageValue(BACKUP_PASSWORD_STORAGE_KEY) === null;
    },
  },
  // Sent after the key is saved or removed, so every open tab looks at the final state.
  () => notifyBrowserStorageKey(BACKUP_PASSWORD_STORAGE_KEY, readBrowserStorageValue(BACKUP_PASSWORD_STORAGE_KEY)),
);

/** Undefined until it is known. */
export function useBackupPassword(): BackupPasswordState | undefined {
  const [state, setState] = React.useState<BackupPasswordState>();
  React.useEffect(() => {
    let active = true;
    const refresh = () => void backupPasswordStore.state().then((next) => { if (active) setState(next); });
    const onStorage = (event: StorageEvent) => { if (event.key === null || event.key === BACKUP_PASSWORD_STORAGE_KEY) refresh(); };
    refresh();
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", refresh);
    };
  }, []);
  return state;
}
