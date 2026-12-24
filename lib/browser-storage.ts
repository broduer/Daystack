import type { KeptUndoStorage } from "./kept-undo";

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

// Writes a restored section and notifies this same tab's providers, since
// browsers only send storage events to other tabs.
export function restoreBrowserStorageValue(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
    notifyBrowserStorageKey(key, value);
  } catch (error) {
    console.warn("[daystack] Could not restore saved data.", error);
  }
}
