import { toDateInputValue } from "./dates";
import type { SingleRecordStorage } from "./single-record-db";

type FolderPermission = "granted" | "denied" | "prompt";

/** The parts of the File System Access API that this feature uses. */
export interface BackupFileHandle {
  createWritable(): Promise<{ write(text: string): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
  getFile(): Promise<{ size: number }>;
}

export interface BackupFolderHandle {
  name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<BackupFileHandle>;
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

export interface BackupFolderStore {
  read(): Promise<BackupFolderRecord | null>;
  /** Opens the folder picker and saves the first file. Call it from a click. */
  choose(picker: BackupFolderPicker, build: () => BackupFolderFile | null): Promise<BackupFolderResult>;
  /** Saves today's file when none was saved today, and never asks for anything. */
  saveIfDue(now: Date, build: () => BackupFolderFile | null): Promise<BackupFolderResult>;
  /** Asks for access again when needed, then saves. Call it from a click. */
  saveNow(build: () => BackupFolderFile | null): Promise<BackupFolderResult>;
  disconnect(): Promise<boolean>;
}

type RunExclusive = <T>(work: () => Promise<T>) => Promise<T>;

export function createBackupFolderStore(
  getStorage: () => SingleRecordStorage<BackupFolderRecord> | null,
  onChange: () => void = () => {},
  runExclusive: RunExclusive = (work) => work(),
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
  const write = async (record: BackupFolderRecord, build: () => BackupFolderFile | null): Promise<BackupFolderResult> => {
    try {
      const file = build();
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

  return {
    read: () => read().catch(() => null),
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
