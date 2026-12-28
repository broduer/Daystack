import {
  KEPT_UNDO_STORAGE_FULL_MESSAGE,
  KEPT_UNDO_STORAGE_FULL_TITLE,
} from "./kept-undo-storage";

/** Title for a normal save that browser storage refused. */
export const STORAGE_SAVE_FAILED_TITLE = "Could not save changes";

/** Tab-scoped key that keeps Recovery's full-storage note across a reload. */
export const STORAGE_FULL_SESSION_KEY = "daystack:storage-full:v1";

export interface StorageFullNotice {
  title: string;
  description: string;
}

export interface StorageWriteOptions {
  /** Danger toast title. Defaults to the shared "Could not save changes". */
  title?: string;
  /** Console warning label for the failed write. */
  warnLabel?: string;
}

type StorageFullListener = (notice: StorageFullNotice) => void;

let listener: StorageFullListener | null = null;
let lastNoticeAt = 0;
let pendingNotice: StorageFullNotice | null = null;
let flushScheduled = false;
let storageFull = false;
const storageFullListeners = new Set<() => void>();
const NOTICE_DEDUPE_MS = 1200;

function setStorageFull(next: boolean): void {
  if (storageFull === next) return;
  storageFull = next;
  for (const notify of [...storageFullListeners]) notify();
}

function readStoredStorageFull(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(STORAGE_FULL_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

function writeStoredStorageFull(next: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (next) window.sessionStorage.setItem(STORAGE_FULL_SESSION_KEY, "1");
    else window.sessionStorage.removeItem(STORAGE_FULL_SESSION_KEY);
  } catch {
    // Session storage may be blocked; the note still works on this page.
  }
}

function loadStoredStorageFull(): void {
  if (storageFull || !readStoredStorageFull()) return;
  storageFull = true;
  for (const notify of [...storageFullListeners]) notify();
}

/** True after a write failed until a write works; the saved note survives a reload. */
export function getStorageFullSnapshot(): boolean {
  return storageFull;
}

/** Subscribes to storage-full changes for inline Recovery guidance. */
export function subscribeStorageFull(onChange: () => void): () => void {
  loadStoredStorageFull();
  storageFullListeners.add(onChange);
  return () => {
    storageFullListeners.delete(onChange);
  };
}

function flushPendingNotice(): void {
  flushScheduled = false;
  const notice = pendingNotice;
  pendingNotice = null;
  if (!notice) return;
  const at = Date.now();
  if (at - lastNoticeAt < NOTICE_DEDUPE_MS) return;
  lastNoticeAt = at;
  listener?.(notice);
}

/** One UI listener shows every storage-full notice with the same words. */
export function setStorageFullListener(next: StorageFullListener | null): void {
  listener = next;
  lastNoticeAt = 0;
  pendingNotice = null;
  if (next) loadStoredStorageFull();
  else setStorageFull(false);
}

/** Marks storage full without a toast, for Recovery's own inline messages. */
export function markStorageFull(): void {
  writeStoredStorageFull(true);
  setStorageFull(true);
}

/** Clears duplicate suppression, the saved note, and guidance after a write works again. */
export function resetStorageFullNotice(): void {
  lastNoticeAt = 0;
  writeStoredStorageFull(false);
  setStorageFull(false);
}

/**
 * Sends the one storage-full message to the mounted listener. Notices from the
 * same action coalesce in one microtask, and a kept Undo failure wins the title
 * over the plain state save failure that happened beside it.
 */
export function notifyStorageFull(title: string = STORAGE_SAVE_FAILED_TITLE): void {
  writeStoredStorageFull(true);
  setStorageFull(true);
  if (Date.now() - lastNoticeAt < NOTICE_DEDUPE_MS) return;
  const notice = { title, description: KEPT_UNDO_STORAGE_FULL_MESSAGE };
  if (!pendingNotice || title === KEPT_UNDO_STORAGE_FULL_TITLE) {
    pendingNotice = notice;
  }
  if (flushScheduled) return;
  flushScheduled = true;
  queueMicrotask(flushPendingNotice);
}

/**
 * The one failure handler for localStorage writers. It logs the failed write
 * and sends the shared storage-full notice so every screen uses the same words.
 */
export function handleStorageWriteFailure(
  error: unknown,
  options: StorageWriteOptions = {},
): void {
  console.warn(options.warnLabel ?? "[daystack] Could not save browser data.", error);
  notifyStorageFull(options.title ?? STORAGE_SAVE_FAILED_TITLE);
}

/**
 * The one shared localStorage write handler. It returns true when the write
 * works. When storage is full or blocked, the handler shows the shared message
 * and returns false so the caller can skip its success claim.
 */
export function writeStoredValue(
  storage: Pick<Storage, "setItem"> | null | undefined,
  key: string,
  value: string,
  options: StorageWriteOptions = {},
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    resetStorageFullNotice();
    return true;
  } catch (error) {
    handleStorageWriteFailure(error, options);
    return false;
  }
}

/** Writes one non-kept localStorage value with the shared handler. */
export function writeLocalStorageValue(
  key: string,
  value: string,
  options: StorageWriteOptions = {},
): boolean {
  if (typeof window === "undefined") return false;
  return writeStoredValue(window.localStorage, key, value, options);
}
