"use client";

import * as React from "react";
import {
  clearBrowserStorageValue,
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
} from "@/lib/browser-storage";
import type { KeptUndoStore } from "@/lib/kept-undo-store";

export interface KeptUndoRecordApi<T> {
  record: T | null;
  save: (next: T) => boolean;
  clear: () => void;
  /**
   * Undoes the current copy. With expectedToken, Undo refuses when a newer
   * copy has replaced the one an older toast or notice belongs to.
   */
  undo: (expectedToken?: string) => boolean;
  /** The saved copy right now, without waiting for the next render. */
  getRecord: () => T | null;
  /** A token for the current copy; each save gets a new token, even in the same millisecond. */
  getToken: () => string | null;
}

/**
 * One hook for every kept Undo copy. It loads the saved copy after mount,
 * follows storage events, clears the copy at its 24-hour end, and clears it
 * after one Undo.
 */
export function useKeptUndoRecord<T>(
  store: KeptUndoStore<T>,
  apply: (record: T, now: Date) => boolean,
): KeptUndoRecordApi<T> {
  const [record, setRecordState] = React.useState<T | null>(null);
  const recordRef = React.useRef<T | null>(null);
  const versionRef = React.useRef(0);
  const applyRef = React.useRef(apply);
  applyRef.current = apply;

  const setRecord = React.useCallback((next: T | null) => {
    recordRef.current = next;
    versionRef.current += 1;
    setRecordState(next);
  }, []);

  // Load the kept copy once after mount, clean expired or bad values, and follow other tabs.
  React.useEffect(() => {
    let loaded: T | null = null;
    try {
      loaded = store.load(getBrowserUndoStorage(), new Date());
    } catch {
      loaded = null;
    }
    setRecord(loaded);

    const onStorage = (event: StorageEvent) => {
      if (event.key !== store.key) return;
      if (!event.newValue) {
        setRecord(null);
        return;
      }
      let parsed: T | null = null;
      try {
        parsed = store.parse(event.newValue, new Date());
      } catch {
        parsed = null;
      }
      setRecord(parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store, setRecord]);

  // Remove the kept copy at its 24-hour end.
  React.useEffect(() => {
    if (!record) return;
    const delay = Math.max(0, store.expiresAt(record) - Date.now());
    const timer = window.setTimeout(() => {
      clearBrowserStorageValue(store.key);
      setRecord(null);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [record, store, setRecord]);

  const save = React.useCallback(
    (next: T): boolean => {
      const storage = getBrowserUndoStorage();
      if (storage) {
        try {
          store.persist(storage, next);
          notifyBrowserStorageKey(store.key, store.serialize(next));
        } catch (error) {
          console.warn("[daystack] Could not save the kept Undo snapshot.", error);
          try {
            store.clear(storage);
          } catch {
            // Storage is already failing; the old copy is gone.
          }
          clearBrowserStorageValue(store.key);
          setRecord(null);
          return false;
        }
      }
      setRecord(next);
      return true;
    },
    [store, setRecord],
  );

  const clear = React.useCallback(() => {
    clearBrowserStorageValue(store.key);
    setRecord(null);
  }, [store, setRecord]);

  const getRecord = React.useCallback(() => recordRef.current, []);
  const getToken = React.useCallback(() => {
    const current = recordRef.current;
    return current ? `${store.savedAt(current)}#${versionRef.current}` : null;
  }, [store]);

  const undo = React.useCallback(
    (expectedToken?: string): boolean => {
    const current = recordRef.current;
    if (!current) return false;
    if (expectedToken !== undefined && getToken() !== expectedToken) {
      return false;
    }
    const now = new Date();
    if (!store.isActive(current, now)) {
      clearBrowserStorageValue(store.key);
      setRecord(null);
      return false;
    }
    let applied = false;
    try {
      applied = applyRef.current(current, now);
    } catch (error) {
      console.warn("[daystack] Could not undo the kept change.", error);
      applied = false;
    }
    clearBrowserStorageValue(store.key);
    setRecord(null);
    return applied;
  }, [store, setRecord, getToken]);

  return React.useMemo(
    () => ({ record, save, clear, undo, getRecord, getToken }),
    [record, save, clear, undo, getRecord, getToken],
  );
}
