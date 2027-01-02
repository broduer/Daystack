"use client";

import * as React from "react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import type { BackupExport } from "@/components/use-backup-tools";
import {
  createBackupFolderStore,
  type BackupFileAnswer,
  type BackupFolderBuild,
  type BackupFolderFile,
  type BackupFolderPicker,
  type BackupFolderRecord,
  type BackupFolderResult,
} from "@/lib/backup-folder";
import type { SavedBackupFile } from "@/lib/backup-folder-files";
import { backupPasswordStore } from "@/components/use-backup-password";
import { BACKUP_HEALTH_STORAGE_KEY, backupHealthRecord, serializeBackupHealth } from "@/lib/backup-health";
import { notifyBrowserStorageKey } from "@/lib/browser-storage";
import { getDeviceId } from "@/lib/device-id";
import { browserSingleRecordStorage } from "@/lib/single-record-db";
import { writeLocalStorageValue } from "@/lib/storage-write";
import type { PersistedState } from "@/lib/storage";
import type { Item } from "@/lib/types";

const CHANGE_EVENT = "daystack:backup-folder";
const CHECK_INTERVAL_MS = 60 * 60_000;

/** Two open tabs take turns, so they cannot both save today's file. */
function runInOneTab<T>(work: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request("daystack-backup-folder", work) as Promise<T> : work();
}

const backupFolderStore = createBackupFolderStore(
  () => browserSingleRecordStorage<BackupFolderRecord>("daystack-backup-folder", "folders"),
  () => window.dispatchEvent(new Event(CHANGE_EVENT)),
  runInOneTab,
  backupPasswordStore,
);

function getPicker(): BackupFolderPicker | null {
  const { showDirectoryPicker } = window as Window & { showDirectoryPicker?: (options: object) => ReturnType<BackupFolderPicker> };
  if (typeof showDirectoryPicker !== "function" || !window.indexedDB) return null;
  return () => showDirectoryPicker.call(window, { id: "daystack-backup", mode: "readwrite", startIn: "documents" });
}

/** Builds the file, and after a save marks the backup as done when nothing is missing from it. */
function folderExport(getItems: () => readonly Pick<Item, "source">[], exportBackup: (device?: string | null) => BackupExport) {
  let complete: Date | null = null;
  return {
    build: async (): Promise<BackupFolderFile | null> => {
      if (getItems().every((item) => item.source === "demo")) return null;
      const now = new Date();
      const { text, problems } = exportBackup(getDeviceId());
      complete = problems.length === 0 ? now : null;
      return { text: (await backupPasswordStore.lock(text)).text, now };
    },
    finish: (result: BackupFolderResult): BackupFolderResult => {
      if (result === "saved" && complete) {
        const value = serializeBackupHealth(backupHealthRecord(complete));
        if (writeLocalStorageValue(BACKUP_HEALTH_STORAGE_KEY, value, { warnLabel: "[daystack] Could not save backup status." })) {
          notifyBrowserStorageKey(BACKUP_HEALTH_STORAGE_KEY, value);
        }
      }
      return result;
    },
  };
}

interface BackupFolderRunnerOptions {
  hydrated: boolean;
  stateRef: { current: PersistedState };
  exportBackup: (device?: string | null) => BackupExport;
}

/** Saves today's file when the app opens, comes back into view, or stays open overnight. */
export function useBackupFolderRunner({ hydrated, stateRef, exportBackup }: BackupFolderRunnerOptions): void {
  React.useEffect(() => {
    if (!hydrated || !getPicker()) return;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      const { build, finish } = folderExport(() => stateRef.current.items, exportBackup);
      void backupFolderStore.saveIfDue(new Date(), build).then(finish);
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

export interface BackupFolderState {
  /** Undefined until it is known. */
  supported: boolean | undefined;
  folder: BackupFolderRecord | null;
}

export function useBackupFolder(): BackupFolderState {
  const [state, setState] = React.useState<BackupFolderState>({ supported: undefined, folder: null });
  React.useEffect(() => {
    if (!getPicker()) {
      setState({ supported: false, folder: null });
      return;
    }
    let active = true;
    const refresh = () => {
      void backupFolderStore.read().then((folder) => { if (active) setState({ supported: true, folder }); });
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
  return state;
}

const READ_PROBLEMS: Record<Extract<BackupFileAnswer, { ok: false }>["reason"], { title: string; description: string }> = {
  "not-connected": { title: "No backup folder is connected", description: "Choose a folder first." },
  permission: { title: "Daystack may not open the folder", description: "Press Allow access, then try again." },
  refused: { title: "Access was refused", description: "The folder was not opened and nothing changed." },
  missing: { title: "The folder could not be found", description: "It may have been moved or deleted. Choose a folder again." },
  failed: { title: "Could not read the folder", description: "Check that the folder is available on this device, then try again. Nothing changed." },
  gone: { title: "That file is no longer in the folder", description: "It was moved or deleted. Nothing changed. Choose another file." },
  "too-large": { title: "That backup is too large", description: "Daystack opens files up to 5 MB." },
};

/** Lists, opens, and tidies the saved files. Each one returns null after saying what went wrong. */
export function useBackupFolderFiles() {
  const { items, exportBackup } = useApp();
  const { toast } = useToast();

  return React.useMemo(() => {
    const unwrap = <T,>(answer: { ok: true; value: T } | Extract<BackupFileAnswer, { ok: false }>): T | null => {
      if (answer.ok) return answer.value;
      toast({ ...READ_PROBLEMS[answer.reason], tone: "danger" });
      return null;
    };
    return {
      /** Call it from a click: the browser may have to ask for access first. */
      show: async (): Promise<SavedBackupFile[] | null> => {
        if (!unwrap(await backupFolderStore.allow())) return null;
        // Access may have been missing when today's file was due.
        const { build, finish } = folderExport(() => items, exportBackup);
        finish(await backupFolderStore.saveIfDue(new Date(), build));
        return unwrap(await backupFolderStore.list(getDeviceId()));
      },
      /** Lists again after another action, which already said what went wrong. */
      list: async (): Promise<SavedBackupFile[] | null> => {
        const answer = await backupFolderStore.list(getDeviceId());
        return answer.ok ? answer.value : null;
      },
      /** The newest file in the folder, for the monthly check. Call it from a click. */
      newest: async (): Promise<{ file: SavedBackupFile; text: string } | null> => {
        if (!unwrap(await backupFolderStore.allow())) return null;
        const files = unwrap(await backupFolderStore.list(getDeviceId()));
        if (!files) return null;
        const file = files[0];
        if (!file) {
          toast({ title: "There is no backup to check", description: "Press Save now to make the first one." });
          return null;
        }
        const text = unwrap(await backupFolderStore.open(file.name));
        return text === null ? null : { file, text };
      },
      open: async (name: string) => unwrap(await backupFolderStore.open(name)),
      planTidy: async () => unwrap(await backupFolderStore.planTidy(getDeviceId(), new Date())),
      tidy: async (shown: SavedBackupFile[]): Promise<void> => {
        const result = unwrap(await backupFolderStore.tidy(shown, getDeviceId(), new Date()));
        if (!result) return;
        const files = (count: number) => `${count} ${count === 1 ? "file" : "files"}`;
        toast(
          result.kept.length === 0
            ? { title: `Deleted ${files(result.deleted.length)}`, description: "The last 30 days and one file for each month are still in the folder.", tone: "success" }
            : { title: `Deleted ${files(result.deleted.length)}, kept ${files(result.kept.length)}`, description: "The kept files changed since the list was shown, or could not be deleted.", tone: "danger" },
        );
      },
    };
  }, [items, exportBackup, toast]);
}

/** Choose, save, and stop actions with their messages. Choose and save must run from a click. */
export function useBackupFolderActions() {
  const { items, exportBackup } = useApp();
  const { toast } = useToast();

  return React.useMemo(() => {
    const tell = (result: BackupFolderResult) => {
      if (result === "saved") toast({ title: "Backup saved to your folder", description: "Daystack saves one file there each day you open it.", tone: "success" });
      else if (result === "nothing-to-save") toast({ title: "Folder connected", description: "The first file is saved once you have your own cards." });
      else if (result === "refused") toast({ title: "Access was refused", description: "Nothing was saved to the folder. Your data in Daystack did not change.", tone: "danger" });
      else if (result === "missing") toast({ title: "The folder could not be found", description: "It may have been moved or deleted. Choose a folder again.", tone: "danger" });
      else if (result === "permission" || result === "failed") toast({ title: "Could not save to the folder", description: "Check that the folder still exists and has space, then try again.", tone: "danger" });
    };
    const run = async (work: (build: BackupFolderBuild) => Promise<BackupFolderResult>) => {
      const { build, finish } = folderExport(() => items, exportBackup);
      tell(finish(await work(build)));
    };
    return {
      choose: () => {
        const picker = getPicker();
        return picker ? run((build) => backupFolderStore.choose(picker, build)) : Promise.resolve();
      },
      /** Writes today's file again after the password changed. True when a folder has the new file. */
      replaceToday: async (): Promise<boolean> => {
        if (!(await backupFolderStore.read())) return false;
        const { build, finish } = folderExport(() => items, exportBackup);
        return finish(await backupFolderStore.saveNow(build)) === "saved";
      },
      saveNow: () => run((build) => backupFolderStore.saveNow(build)),
      disconnect: async () => {
        const stopped = await backupFolderStore.disconnect();
        toast(
          stopped
            ? { title: "Folder backups stopped", description: "The files already in the folder stay there.", tone: "success" }
            : { title: "Could not stop folder backups", description: "Browser storage blocked the change. Try again.", tone: "danger" },
        );
      },
    };
  }, [items, exportBackup, toast]);
}
