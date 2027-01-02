import { toDateInputValue } from "./dates";
import type { Item } from "./types";

/** One rolling copy of all data on this device, kept apart from local storage. */
export interface DailyCopy {
  savedAt: string;
  cards: number;
  /** The same text that Export backup writes. */
  text: string;
  /** Set when the main data was gone on load, so a new copy must not replace this one. */
  held?: boolean;
}

export interface DailyCopyStorage {
  get(): Promise<unknown>;
  put(copy: DailyCopy): Promise<void>;
  remove(): Promise<void>;
}

export type DailyCopyInfo = Omit<DailyCopy, "text">;

const DB_NAME = "daystack-daily-copy";
const STORE = "copies";
const ROW_KEY = "latest";

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("The daily copy is in use by another tab."));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      // Wait for the commit: a full disk can fail after the request succeeds.
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

/** IndexedDB has its own space, so a full or damaged local storage does not affect it. */
export function browserDailyCopyStorage(): DailyCopyStorage | null {
  if (typeof window === "undefined" || !window.indexedDB) return null;
  return {
    get: () => run("readonly", (store) => store.get(ROW_KEY)),
    put: async (copy) => { await run("readwrite", (store) => store.put(copy, ROW_KEY)); },
    remove: async () => { await run("readwrite", (store) => store.delete(ROW_KEY)); },
  };
}

export function parseDailyCopy(value: unknown): DailyCopy | null {
  if (typeof value !== "object" || value === null) return null;
  const { savedAt, cards, text, held } = value as Record<string, unknown>;
  if (typeof savedAt !== "string" || Number.isNaN(Date.parse(savedAt))) return null;
  if (typeof cards !== "number" || typeof text !== "string" || !text) return null;
  return { savedAt, cards, text, ...(held === true ? { held: true } : {}) };
}

/**
 * True when a new copy may replace the saved one: once a day, never while the
 * old copy may be the better one, and never with an empty or demo-only list.
 */
export function shouldSaveDailyCopy(copy: DailyCopyInfo | null, items: Pick<Item, "source">[], damaged: boolean, now: Date): boolean {
  if (damaged || copy?.held) return false;
  if (items.every((item) => item.source === "demo")) return false;
  return !copy || toDateInputValue(new Date(copy.savedAt)) !== toDateInputValue(now);
}

export interface DailyCopyStore {
  read(): Promise<DailyCopy | null>;
  /** Saves today's copy when it is due. `build` returns null to skip it. */
  saveIfDue(input: { items: Pick<Item, "source">[]; damaged: boolean; now: Date; build: () => string | null }): Promise<boolean>;
  /** Keeps the copy from being replaced until `release`. */
  hold(): Promise<boolean>;
  release(): Promise<void>;
  clear(): Promise<void>;
}

/** Runs one change at a time, so a clear can never lose to a save that started before it. */
export function createDailyCopyStore(getStorage: () => DailyCopyStorage | null, onChange: () => void = () => {}): DailyCopyStore {
  let queue: Promise<unknown> = Promise.resolve();
  const next = <T>(work: (storage: DailyCopyStorage) => Promise<T>, fallback: T): Promise<T> => {
    const result = queue.then(async () => {
      try {
        const storage = getStorage();
        return storage ? await work(storage) : fallback;
      } catch (error) {
        console.warn("[daystack] The daily copy is not available.", error);
        return fallback;
      }
    });
    queue = result;
    return result;
  };
  const read = (storage: DailyCopyStorage) => storage.get().then(parseDailyCopy);
  return {
    read: () => next(read, null),
    saveIfDue: ({ items, damaged, now, build }) => next(async (storage) => {
      if (!shouldSaveDailyCopy(await read(storage), items, damaged, now)) return false;
      const text = build();
      if (text === null) return false;
      await storage.put({ savedAt: now.toISOString(), cards: items.length, text });
      onChange();
      return true;
    }, false),
    hold: () => next(async (storage) => {
      const copy = await read(storage);
      if (!copy) return false;
      if (!copy.held) {
        await storage.put({ ...copy, held: true });
        onChange();
      }
      return true;
    }, false),
    release: () => next(async (storage) => {
      const copy = await read(storage);
      if (!copy?.held) return;
      await storage.put({ savedAt: copy.savedAt, cards: copy.cards, text: copy.text });
      onChange();
    }, undefined),
    clear: () => next(async (storage) => {
      await storage.remove();
      onChange();
    }, undefined),
  };
}
