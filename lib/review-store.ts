import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  parseReviewMoveLog,
  serializeReviewMoveLog,
  type ReviewMoveLogEntry,
} from "./review-log";

export { REVIEW_MOVE_LOG_STORAGE_KEY };

export interface ReviewStoreSnapshot {
  entries: ReviewMoveLogEntry[];
  hydrated: boolean;
}

export interface ReviewStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CreateReviewStoreOptions {
  storage?: ReviewStorage | null;
  warn?: (message: string, error: unknown) => void;
}

export interface ReviewStore {
  getSnapshot(): ReviewStoreSnapshot;
  subscribe(listener: () => void): () => void;
  hydrate(): ReviewStoreSnapshot;
  getEntries(): ReviewMoveLogEntry[];
  setEntries(next: ReviewMoveLogEntry[]): boolean;
  clearLocal(): void;
  syncFromStorageEvent(key: string | null, newValue: string | null): boolean;
}

export const REVIEW_LOG_SAVE_MESSAGE = "[daystack] Could not save the review move log.";

/**
 * Small external store for the Week review move log. It loads the saved log,
 * saves every change, and follows cross-tab storage events. AppProvider binds
 * it with useReviewStore.
 */
export function createReviewStore(options: CreateReviewStoreOptions = {}): ReviewStore {
  const storage = options.storage ?? null;
  const warn =
    options.warn ??
    ((message: string, error: unknown) => {
      console.warn(message, error);
    });
  let snapshot: ReviewStoreSnapshot = { entries: [], hydrated: false };
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  const write = (entries: ReviewMoveLogEntry[]) => {
    if (!snapshot.hydrated || !storage) return;
    try {
      storage.setItem(REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog(entries));
    } catch (error) {
      warn(REVIEW_LOG_SAVE_MESSAGE, error);
    }
  };

  const getEntries = (): ReviewMoveLogEntry[] => snapshot.entries;

  const setEntries = (next: ReviewMoveLogEntry[]): boolean => {
    if (next === snapshot.entries) return false;
    snapshot = { entries: next, hydrated: snapshot.hydrated };
    write(next);
    notify();
    return true;
  };

  const hydrate = (): ReviewStoreSnapshot => {
    if (snapshot.hydrated) return snapshot;
    let loaded: ReviewMoveLogEntry[] = [];
    try {
      loaded = parseReviewMoveLog(storage?.getItem(REVIEW_MOVE_LOG_STORAGE_KEY) ?? null);
    } catch {
      loaded = [];
    }
    snapshot = { entries: loaded, hydrated: true };
    notify();
    return snapshot;
  };

  const clearLocal = () => {
    setEntries([]);
  };

  const syncFromStorageEvent = (key: string | null, newValue: string | null): boolean => {
    if (key !== REVIEW_MOVE_LOG_STORAGE_KEY) return false;
    setEntries(parseReviewMoveLog(newValue));
    return true;
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hydrate,
    getEntries,
    setEntries,
    clearLocal,
    syncFromStorageEvent,
  };
}
