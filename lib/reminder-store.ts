import {
  REMINDER_HISTORY_STORAGE_KEY,
  parseReminderHistory,
  serializeReminderHistory,
  type ReminderHistoryEntry,
} from "./reminder-history";

export { REMINDER_HISTORY_STORAGE_KEY };

export interface ReminderStoreSnapshot {
  entries: ReminderHistoryEntry[];
  hydrated: boolean;
}

export interface ReminderStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CreateReminderStoreOptions {
  storage?: ReminderStorage | null;
  warn?: (message: string, error: unknown) => void;
}

export interface ReminderStore {
  getSnapshot(): ReminderStoreSnapshot;
  subscribe(listener: () => void): () => void;
  hydrate(): ReminderStoreSnapshot;
  getEntries(): ReminderHistoryEntry[];
  setEntries(next: ReminderHistoryEntry[]): boolean;
  clearLocal(): void;
  syncFromStorageEvent(key: string | null, newValue: string | null): boolean;
}

export const REMINDER_STORE_SAVE_MESSAGE = "[daystack] Could not save reminder history.";

/**
 * Small external store for reminder history. It loads the saved history, saves
 * every change, and follows cross-tab storage events. AppProvider binds it with
 * useReminderStore.
 */
export function createReminderStore(options: CreateReminderStoreOptions = {}): ReminderStore {
  const storage = options.storage ?? null;
  const warn =
    options.warn ??
    ((message: string, error: unknown) => {
      console.warn(message, error);
    });
  let snapshot: ReminderStoreSnapshot = { entries: [], hydrated: false };
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  const write = (entries: ReminderHistoryEntry[]) => {
    if (!snapshot.hydrated || !storage) return;
    try {
      storage.setItem(REMINDER_HISTORY_STORAGE_KEY, serializeReminderHistory(entries));
    } catch (error) {
      warn(REMINDER_STORE_SAVE_MESSAGE, error);
    }
  };

  const getEntries = (): ReminderHistoryEntry[] => snapshot.entries;

  const setEntries = (next: ReminderHistoryEntry[]): boolean => {
    if (next === snapshot.entries) return false;
    snapshot = { entries: next, hydrated: snapshot.hydrated };
    write(next);
    notify();
    return true;
  };

  const hydrate = (): ReminderStoreSnapshot => {
    if (snapshot.hydrated) return snapshot;
    let loaded: ReminderHistoryEntry[] = [];
    try {
      loaded = parseReminderHistory(storage?.getItem(REMINDER_HISTORY_STORAGE_KEY) ?? null);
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
    if (key !== REMINDER_HISTORY_STORAGE_KEY) return false;
    setEntries(parseReminderHistory(newValue));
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
