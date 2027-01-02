import { BACKUP_HEADER_BYTES, parseBackupHeader } from "./backup-folder-files";
import {
  createBackupKey,
  isProtectedBackup,
  keyForFile,
  openProtectedBackup,
  protectBackup,
  readProtectedBackup,
  type BackupKey,
  type OpenedBackup,
  type ProtectedBackup,
} from "./protected-backup";
import type { SingleRecordStorage } from "./single-record-db";

/** Says that new files must be locked, even when the key itself went missing. */
export const BACKUP_PASSWORD_STORAGE_KEY = "daystack:backup-password:v1";

export type BackupPasswordState = "off" | "on" | "lost" | "unavailable";

interface Flag {
  read(): boolean;
  write(on: boolean): boolean;
}

function parseKey(value: unknown): BackupKey | null {
  const { key, salt, rounds } = (value ?? {}) as Partial<BackupKey>;
  return key && typeof key === "object" && typeof salt === "string" && typeof rounds === "number" ? { key, salt, rounds } : null;
}

/** The key that locks new files. It stays in this browser and cannot be read out of it. */
export function createBackupPasswordStore(getStorage: () => SingleRecordStorage<BackupKey> | null, flag: Flag, onChange: () => void = () => {}) {
  const readKey = async () => parseKey(await getStorage()?.get());
  // Keys for files opened with a typed password, until the page closes.
  const opened = new Map<string, BackupKey>();
  const cacheName = (file: Pick<BackupKey, "salt" | "rounds">) => `${file.salt} ${file.rounds}`;

  return {
    async state(): Promise<BackupPasswordState> {
      if (!getStorage() || !globalThis.crypto?.subtle) return "unavailable";
      const key = await readKey().catch(() => null);
      return key ? "on" : flag.read() ? "lost" : "off";
    },
    async set(password: string): Promise<boolean> {
      const storage = getStorage();
      if (!storage) return false;
      try {
        const key = await createBackupKey(password);
        // The flag goes first: without the key, saving stops and never writes an open file.
        if (!flag.write(true)) return false;
        await storage.put(key);
        return true;
      } catch (error) {
        console.warn("[daystack] Could not save the backup password.", error);
        return false;
      } finally {
        onChange();
      }
    },
    async remove(): Promise<boolean> {
      try {
        await getStorage()?.remove();
        return flag.write(false);
      } catch (error) {
        console.warn("[daystack] Could not remove the backup password.", error);
        return false;
      } finally {
        onChange();
      }
    },
    /** Locks the text when a password is set. Throws rather than hand back an open file by mistake. */
    async lock(text: string): Promise<{ text: string; locked: boolean }> {
      // A browser that blocks the database can still export when no password was ever set.
      const key = await readKey().catch((error: unknown) => {
        if (flag.read()) throw error;
        return null;
      });
      if (!key) {
        if (flag.read()) throw new Error("The backup password is missing in this browser.");
        return { text, locked: false };
      }
      const header = parseBackupHeader(text.slice(0, BACKUP_HEADER_BYTES));
      if (!header) throw new Error("This is not a backup.");
      return { text: await protectBackup(text, key, { exportedAt: header.savedAt, device: header.device }), locked: true };
    },
    /** Opens a file with the key kept here, without a question. Null when that key does not fit. */
    async openWithSavedKey(file: ProtectedBackup): Promise<OpenedBackup | null> {
      const key = await readKey().catch(() => null);
      if (!key || key.salt !== file.salt || key.rounds !== file.rounds) return null;
      const result = await openProtectedBackup(file, key);
      return !result.ok && result.reason === "password" ? null : result;
    },
    /** Opens a file whose password was already typed since the page opened. */
    async openAgain(file: ProtectedBackup): Promise<OpenedBackup | null> {
      const key = opened.get(cacheName(file));
      return key ? openProtectedBackup(file, key) : null;
    },
    async openWithPassword(file: ProtectedBackup, password: string): Promise<OpenedBackup> {
      const key = await keyForFile(password, file);
      const result = await openProtectedBackup(file, key);
      if (result.ok) opened.set(cacheName(file), key);
      return result;
    },
  };
}

export type BackupPasswordStore = ReturnType<typeof createBackupPasswordStore>;

/** The text of a file in the folder, opened with the saved key when it is locked. "locked" needs a typed password. */
export async function readWithSavedKey(
  raw: string,
  store: (Pick<BackupPasswordStore, "openWithSavedKey"> & Partial<Pick<BackupPasswordStore, "openAgain">>) | null,
): Promise<{ text: string } | "locked" | "damaged"> {
  if (!isProtectedBackup(raw)) return { text: raw };
  const file = readProtectedBackup(raw);
  if (file === "newer") return "locked";
  if (file === "damaged") return "damaged";
  // A file made before a password change uses the old password, if it was typed since this page opened.
  const result = (await store?.openWithSavedKey(file)) ?? (await store?.openAgain?.(file)) ?? null;
  if (!result) return "locked";
  return result.ok ? { text: result.text } : "damaged";
}
