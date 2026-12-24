import type { KeptUndoStorage } from "./kept-undo";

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
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
  } catch (error) {
    console.warn("[daystack] Could not restore saved data.", error);
  }
}
