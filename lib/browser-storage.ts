import type { KeptUndoStorage } from "./kept-undo";
import { writeStoredValue } from "./storage-write";

const LOCAL_STORAGE_EVENT_FLAG = "daystackLocalNotification";

type LocalStorageEvent = Event & { daystackLocalNotification?: boolean };

/** True for a storage event sent by this tab, not by another tab. */
export function isLocalStorageNotification(event: Event): boolean {
  return Boolean((event as LocalStorageEvent)[LOCAL_STORAGE_EVENT_FLAG]);
}

/** Tells this tab that a storage key changed, as other tabs get natively. */
export function notifyBrowserStorageKey(key: string, value: string | null): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    const hasStorageEvent = typeof StorageEvent === "function";
    const event = hasStorageEvent
      ? new StorageEvent("storage", { key, newValue: value })
      : new Event("storage");
    if (!hasStorageEvent) {
      Object.defineProperty(event, "key", { value });
      Object.defineProperty(event, "newValue", { value });
    }
    Object.defineProperty(event, LOCAL_STORAGE_EVENT_FLAG, { value: true });
    window.dispatchEvent(event);
  } catch {
    // An environment without events has no mounted listener to notify.
  }
}

/** Removes one storage key and notifies listeners in this tab. */
export function clearBrowserStorageValue(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Storage may be blocked; listeners still clear their live copy.
  }
  notifyBrowserStorageKey(key, null);
}

export function readBrowserStorageValueStrict(key: string): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(key);
}

export function removeBrowserStorageValueStrict(key: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.removeItem(key);
    notifyBrowserStorageKey(key, null);
    return true;
  } catch {
    return false;
  }
}

export function readBrowserStorageValue(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function getBrowserUndoStorage(): KeptUndoStorage | null {
  if (typeof window === "undefined") return null;
  return {
    getItem(key) {
      return window.localStorage.getItem(key);
    },
    setItem(key, value) {
      window.localStorage.setItem(key, value);
    },
    removeItem(key) {
      window.localStorage.removeItem(key);
    },
  };
}

/** Tab-scoped storage that survives a reload but does not leak to other tabs. */
export function getBrowserSessionStorage(): KeptUndoStorage | null {
  if (typeof window === "undefined") return null;
  return {
    getItem(key) {
      return window.sessionStorage.getItem(key);
    },
    setItem(key, value) {
      window.sessionStorage.setItem(key, value);
    },
    removeItem(key) {
      window.sessionStorage.removeItem(key);
    },
  };
}

/** Writes a group of archive values before other state changes, rolling back if a write fails. */
export function replaceBrowserStorageValues(
  writes: ReadonlyArray<{ key: string; value: string | null }>,
  onRollbackFailure?: () => void,
  /** Set to false for damaged text, which this tab's stores would tidy and rewrite. */
  notify = true,
): boolean {
  if (typeof window === "undefined") return false;
  const previous: Array<{ key: string; value: string | null }> = [];
  try {
    for (const { key } of writes) previous.push({ key, value: window.localStorage.getItem(key) });
    for (const { key, value } of writes) {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    }
  } catch (error) {
    for (const { key, value } of previous) {
      try {
        if (window.localStorage.getItem(key) === value) continue;
        if (value === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
        notifyBrowserStorageKey(key, value);
      } catch (rollbackError) {
        onRollbackFailure?.();
        try { notifyBrowserStorageKey(key, window.localStorage.getItem(key)); } catch { /* Storage is unavailable. */ }
        console.warn("[daystack] Could not roll back saved data.", rollbackError);
      }
    }
    console.warn("[daystack] Could not update saved data.", error);
    return false;
  }
  if (notify) for (const { key, value } of writes) notifyBrowserStorageKey(key, value);
  return true;
}

/** Saves raw text without telling this tab's stores, which would tidy and rewrite it. */
export function writeBrowserStorageQuietly(key: string, value: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch (error) {
    console.warn("[daystack] Could not put back damaged data.", error);
    return false;
  }
}

// Writes a restored section and notifies this same tab's providers, since
// browsers only send storage events to other tabs.
export function restoreBrowserStorageValue(key: string, value: string): boolean {
  if (typeof window === "undefined") return false;
  const saved = writeStoredValue(window.localStorage, key, value, {
    warnLabel: "[daystack] Could not restore saved data.",
  });
  if (saved) notifyBrowserStorageKey(key, value);
  return saved;
}
