import {
  BACKUP_HEADER_BYTES,
  isSameSavedFile,
  parseBackupFilename,
  parseBackupHeader,
  planFolderTidy,
  sortNewestFirst,
  type SavedBackupFile,
} from "./backup-folder-files";
import { toDateInputValue } from "./dates";
import { isProtectedBackup } from "./protected-backup";
import type { SingleRecordStorage } from "./single-record-db";
import { readWithSavedKey, type BackupPasswordStore } from "./backup-password";
import { BACKUP_FILE_MAX_BYTES, BACKUP_MAX_BYTES, parseBackup } from "./storage";

type FolderPermission = "granted" | "denied" | "prompt";

/** The parts of the File System Access API that this feature uses. */
export interface BackupFileHandle {
  createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
  getFile(): Promise<{ size: number; lastModified: number; text(): Promise<string>; slice(start: number, end: number): { text(): Promise<string> } }>;
}

export interface BackupFolderHandle {
  name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<BackupFileHandle>;
  values(): AsyncIterable<{ kind: "file" | "directory"; name: string }>;
  removeEntry(name: string): Promise<void>;
  queryPermission?(options: { mode: "readwrite" }): Promise<FolderPermission>;
  requestPermission?(options: { mode: "readwrite" }): Promise<FolderPermission>;
}

/** Why the last try saved nothing. */
export type BackupFolderProblem = "permission" | "refused" | "missing" | "failed";

export interface BackupFolderRecord {
  handle: BackupFolderHandle;
  lastSavedAt: string | null;
  lastFile: string | null;
  problem: BackupFolderProblem | null;
}

export type BackupFolderResult = "saved" | "not-due" | "not-connected" | "cancelled" | "nothing-to-save" | BackupFolderProblem;

/** Makes today's file. Null when there is nothing to save. */
export type BackupFolderBuild = () => BackupFolderFile | null | Promise<BackupFolderFile | null>;

export type BackupFolderPicker = () => Promise<BackupFolderHandle>;

export interface BackupFolderFile {
  text: string;
  now: Date;
}

export function parseBackupFolderRecord(value: unknown): BackupFolderRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const { handle, lastSavedAt, lastFile, problem } = value as Partial<BackupFolderRecord>;
  if (!handle || typeof handle.getFileHandle !== "function") return null;
  return {
    handle,
    lastSavedAt: typeof lastSavedAt === "string" && !Number.isNaN(Date.parse(lastSavedAt)) ? lastSavedAt : null,
    lastFile: typeof lastFile === "string" ? lastFile : null,
    problem: problem === "permission" || problem === "refused" || problem === "missing" || problem === "failed" ? problem : null,
  };
}

/** One file for each local calendar day. */
export function isFolderBackupDue(lastSavedAt: string | null, now: Date): boolean {
  return lastSavedAt === null || toDateInputValue(new Date(lastSavedAt)) !== toDateInputValue(now);
}

export function folderBackupFilename(now: Date, copy = 1): string {
  return `daystack-auto-${toDateInputValue(now)}${copy > 1 ? `-${copy}` : ""}.json`;
}

function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error ? String((error as { name: unknown }).name) : "";
}

function problemFromError(error: unknown): BackupFolderProblem {
  const name = errorName(error);
  if (name === "NotAllowedError" || name === "SecurityError") return "permission";
  return name === "NotFoundError" ? "missing" : "failed";
}

async function fileExists(folder: BackupFolderHandle, name: string): Promise<boolean> {
  try {
    await folder.getFileHandle(name);
    return true;
  } catch (error) {
    // A folder takes the name too, and it must not be touched either.
    if (errorName(error) === "TypeMismatchError") return true;
    if (errorName(error) === "NotFoundError") return false;
    throw error;
  }
}

/** Today's file. A file this device did not write, such as one from a synced folder, is never replaced. */
async function chooseFilename(record: BackupFolderRecord, now: Date): Promise<string> {
  for (let copy = 1; copy <= 50; copy += 1) {
    const name = folderBackupFilename(now, copy);
    if (name === record.lastFile || !(await fileExists(record.handle, name))) return name;
  }
  throw new Error("Too many backups for one day.");
}

async function writeBackup(folder: BackupFolderHandle, name: string, text: string): Promise<void> {
  const file = await folder.getFileHandle(name, { create: true });
  const writer = await file.createWritable();
  try {
    await writer.write(text);
    // The browser replaces the file only here, so a failed write keeps the old one.
    await writer.close();
  } catch (error) {
    await writer.abort?.().catch(() => undefined);
    throw error;
  }
  if ((await file.getFile()).size !== new TextEncoder().encode(text).length) throw new Error("The backup file is not complete.");
}

export type BackupFolderAnswer<T> = { ok: true; value: T } | { ok: false; reason: BackupFolderProblem | "not-connected" };
export type BackupFileAnswer = BackupFolderAnswer<string> | { ok: false; reason: "gone" | "too-large" };

/** Every Daystack backup in the folder, newest first. Other files and folders are not looked at. */
async function listBackups(record: BackupFolderRecord, device: string | null): Promise<SavedBackupFile[]> {
  const names: string[] = [];
  for await (const entry of record.handle.values()) if (entry.kind === "file" && parseBackupFilename(entry.name)) names.push(entry.name);
  const readOne = async (name: string): Promise<SavedBackupFile | null> => {
    const base = { name, ...parseBackupFilename(name)!, savedAt: null, size: 0, lastModified: 0, device: null, mine: name === record.lastFile || null, recognized: false };
    try {
      const file = await (await record.handle.getFileHandle(name)).getFile();
      const header = parseBackupHeader(await file.slice(0, BACKUP_HEADER_BYTES).text());
      const mine = base.mine ?? (header?.device && device ? header.device === device : null);
      return { ...base, ...header, mine, size: file.size, lastModified: file.lastModified, recognized: header !== null };
    } catch (error) {
      const problem = problemFromError(error);
      if (problem === "permission") throw error;
      // It went away while the list was being made. Other trouble still shows the file.
      return problem === "missing" ? null : base;
    }
  };
  const files: SavedBackupFile[] = [];
  for (let index = 0; index < names.length; index += 8) {
    for (const file of await Promise.all(names.slice(index, index + 8).map(readOne))) if (file) files.push(file);
  }
  return sortNewestFirst(files);
}

type Passwords = Pick<BackupPasswordStore, "openWithSavedKey" | "openAgain"> | null;

async function planTidy(record: BackupFolderRecord, device: string | null, now: Date, passwords: Passwords): Promise<SavedBackupFile[]> {
  const plan = await planFolderTidy(await listBackups(record, device), now, async ({ name, size }) => {
    if (size > BACKUP_FILE_MAX_BYTES) return false;
    try {
      const read = await readWithSavedKey(await (await (await record.handle.getFileHandle(name)).getFile()).text(), passwords);
      if (read === "locked") return "locked";
      return read !== "damaged" && parseBackup(read.text, now) !== null;
    } catch (error) {
      if (problemFromError(error) === "permission") throw error;
      return false;
    }
  });
  return plan.filter((file) => file.name !== record.lastFile);
}

export interface BackupFolderStore {
  read(): Promise<BackupFolderRecord | null>;
  /** Asks for access when the browser took it back. Call it from a click, before anything else. */
  allow(): Promise<BackupFolderAnswer<true>>;
  list(device: string | null): Promise<BackupFolderAnswer<SavedBackupFile[]>>;
  open(name: string): Promise<BackupFileAnswer>;
  /** The files a tidy would delete. Deletes nothing. */
  planTidy(device: string | null, now: Date): Promise<BackupFolderAnswer<SavedBackupFile[]>>;
  /** Deletes only files that were shown, did not change since, and can still go. */
  tidy(shown: readonly SavedBackupFile[], device: string | null, now: Date): Promise<BackupFolderAnswer<{ deleted: string[]; kept: string[] }>>;
  /** Opens the folder picker and saves the first file. Call it from a click. */
  choose(picker: BackupFolderPicker, build: BackupFolderBuild): Promise<BackupFolderResult>;
  /** Saves today's file when none was saved today, and never asks for anything. */
  saveIfDue(now: Date, build: BackupFolderBuild): Promise<BackupFolderResult>;
  /** Asks for access again when needed, then saves. Call it from a click. */
  saveNow(build: BackupFolderBuild): Promise<BackupFolderResult>;
  disconnect(): Promise<boolean>;
}

type RunExclusive = <T>(work: () => Promise<T>) => Promise<T>;

export function createBackupFolderStore(
  getStorage: () => SingleRecordStorage<BackupFolderRecord> | null,
  onChange: () => void = () => {},
  runExclusive: RunExclusive = (work) => work(),
  passwords: Passwords = null,
): BackupFolderStore {
  let queue: Promise<unknown> = Promise.resolve();
  const next = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(() => runExclusive(work));
    queue = result.catch(() => undefined);
    return result;
  };
  const read = async () => parseBackupFolderRecord(await getStorage()?.get());
  const save = async (record: BackupFolderRecord) => {
    const storage = getStorage();
    if (!storage) throw new Error("This browser cannot remember a folder.");
    await storage.put(record);
    onChange();
  };
  const fail = async (record: BackupFolderRecord, problem: BackupFolderProblem): Promise<BackupFolderResult> => {
    if (record.problem !== problem) await save({ ...record, problem });
    return problem;
  };
  const write = async (record: BackupFolderRecord, build: BackupFolderBuild): Promise<BackupFolderResult> => {
    try {
      const file = await build();
      if (!file) {
        if (record.problem) await save({ ...record, problem: null });
        return "nothing-to-save";
      }
      const name = await chooseFilename(record, file.now);
      await writeBackup(record.handle, name, file.text);
      await save({ handle: record.handle, lastSavedAt: file.now.toISOString(), lastFile: name, problem: null });
      return "saved";
    } catch (error) {
      console.warn("[daystack] Could not save to the backup folder.", error);
      return fail(record, problemFromError(error));
    }
  };
  const guard = async (work: () => Promise<BackupFolderResult>): Promise<BackupFolderResult> => {
    try {
      return await work();
    } catch (error) {
      console.warn("[daystack] The backup folder is not available.", error);
      return "failed";
    }
  };
  /** Browsers only show the question right after a click, so ask before waiting on anything else. */
  const ask = async (handle: BackupFolderHandle): Promise<boolean> => {
    if (!handle.queryPermission || (await handle.queryPermission({ mode: "readwrite" })) === "granted") return true;
    return (await handle.requestPermission?.({ mode: "readwrite" })) === "granted";
  };

  const answer = async <T>(work: (record: BackupFolderRecord) => Promise<T>): Promise<BackupFolderAnswer<T>> => {
    let record: BackupFolderRecord | null = null;
    try {
      record = await read();
      return record ? { ok: true, value: await work(record) } : { ok: false, reason: "not-connected" };
    } catch (error) {
      console.warn("[daystack] Could not read the backup folder.", error);
      const reason = problemFromError(error);
      // "failed" says a save did not work, so a failed read must not set it.
      if (record && reason !== "failed") await fail(record, reason).catch(() => undefined);
      return { ok: false, reason };
    }
  };

  return {
    read: () => read().catch(() => null),
    allow: async () => {
      try {
        const current = await read();
        if (!current) return { ok: false, reason: "not-connected" };
        const allowed = await ask(current.handle);
        return await next(async (): Promise<BackupFolderAnswer<true>> => {
          const record = (await read()) ?? current;
          if (!allowed) {
            await fail(record, "refused");
            return { ok: false, reason: "refused" };
          }
          if (record.problem === "permission" || record.problem === "refused") await save({ ...record, problem: null });
          return { ok: true, value: true };
        });
      } catch (error) {
        console.warn("[daystack] The backup folder is not available.", error);
        return { ok: false, reason: problemFromError(error) };
      }
    },
    list: (device) => answer((record) => listBackups(record, device)),
    open: async (name) => {
      const result = await answer(async (record): Promise<BackupFileAnswer> => {
        try {
          // Only files that the list can show may be opened.
          if (!parseBackupFilename(name)) return { ok: false, reason: "gone" };
          const file = await (await record.handle.getFileHandle(name)).getFile();
          if (file.size > BACKUP_FILE_MAX_BYTES) return { ok: false, reason: "too-large" };
          const text = await file.text();
          if (file.size > BACKUP_MAX_BYTES && !isProtectedBackup(text)) return { ok: false, reason: "too-large" };
          return { ok: true, value: text };
        } catch (error) {
          if (problemFromError(error) === "missing") return { ok: false, reason: "gone" };
          throw error;
        }
      });
      return result.ok ? result.value : result;
    },
    planTidy: (device, now) => answer((record) => planTidy(record, device, now, passwords)),
    tidy: (shown, device, now) => next(() => answer(async (record) => {
      // Look again: another device may have changed the folder since the list was shown.
      const plan = (await planTidy(record, device, now, passwords)).filter((file) => shown.some((entry) => isSameSavedFile(entry, file)));
      const deleted: string[] = [];
      for (const { name } of plan) {
        try {
          await record.handle.removeEntry(name);
          deleted.push(name);
        } catch (error) {
          console.warn(`[daystack] Could not delete ${name}.`, error);
        }
      }
      return { deleted, kept: shown.map((file) => file.name).filter((name) => !deleted.includes(name)) };
    })),
    choose: (picker, build) => guard(async () => {
      let handle: BackupFolderHandle;
      try {
        handle = await picker();
      } catch (error) {
        if (errorName(error) === "AbortError") return "cancelled";
        if (problemFromError(error) === "permission") return "refused";
        throw error;
      }
      // A refused folder is not remembered, and an earlier folder stays connected.
      if (!(await ask(handle))) return "refused";
      return next(async () => {
        const record = { handle, lastSavedAt: null, lastFile: null, problem: null };
        await save(record);
        return write(record, build);
      });
    }),
    saveIfDue: (now, build) => guard(() => next(async () => {
      const record = await read();
      if (!record) return "not-connected";
      if (!isFolderBackupDue(record.lastSavedAt, now)) return "not-due";
      const permission = (await record.handle.queryPermission?.({ mode: "readwrite" })) ?? "granted";
      // Keep "refused" on screen: the person already answered, so only a click asks again.
      if (permission !== "granted") return record.problem === "refused" ? "refused" : fail(record, "permission");
      return write(record, build);
    })),
    saveNow: (build) => guard(async () => {
      const current = await read();
      if (!current) return "not-connected";
      const allowed = await ask(current.handle);
      return next(async () => {
        const record = (await read()) ?? current;
        return allowed ? write(record, build) : fail(record, "refused");
      });
    }),
    disconnect: () => next(async () => {
      await getStorage()?.remove();
      onChange();
      return true;
    }).catch(() => false),
  };
}
