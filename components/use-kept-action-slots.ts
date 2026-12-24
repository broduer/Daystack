"use client";

import * as React from "react";
import {
  clearBrowserStorageValue,
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
} from "@/lib/browser-storage";
import {
  keptActionUndoInfo,
  type KeptActionRecord,
  type KeptActionUndoInfo,
  type PantryKeptActionId,
  type PantryKeptActionInputMap,
} from "@/lib/kept-action-undo";
import {
  KEPT_ACTION_SLOTS,
  keptActionSlot,
  type KeptActionSlotSpec,
} from "@/lib/kept-action-slots";
import { isKeptActionPayloadUsable } from "@/lib/kept-action-validity";
import type { PantryDataState } from "@/lib/pantry-actions";

type RecordsMap = Partial<Record<PantryKeptActionId, KeptActionRecord<unknown> | null>>;

export interface KeptActionSlotsApi {
  /** Changes when any slot loads, saves, clears, or follows a storage event. */
  info: (id: PantryKeptActionId) => KeptActionUndoInfo | null;
  undo: (id: PantryKeptActionId, expectedToken?: string) => boolean;
  token: (id: PantryKeptActionId) => string | null;
  clear: (id: PantryKeptActionId) => void;
  clearAll: () => void;
  getRecord: (id: PantryKeptActionId) => KeptActionRecord<unknown> | null;
  record: <K extends PantryKeptActionId>(
    id: K,
    payload: PantryKeptActionInputMap[K],
    title?: string,
  ) => boolean;
  pruneStale: (data: PantryDataState) => void;
}

/**
 * Generic kept Undo slot manager. Every action comes from KEPT_ACTION_SLOTS,
 * so a new undoable action needs no new load, storage, timer, or prune code.
 */
export function useKeptActionSlots({
  readPantryData,
  applyPantryData,
}: {
  readPantryData: () => PantryDataState;
  applyPantryData: (data: PantryDataState) => void;
}): KeptActionSlotsApi {
  const [records, setRecords] = React.useState<RecordsMap>({});
  const recordsRef = React.useRef<RecordsMap>({});
  const versionRef = React.useRef<Partial<Record<PantryKeptActionId, number>>>({});

  const bumpVersion = (id: PantryKeptActionId) => {
    versionRef.current[id] = (versionRef.current[id] ?? 0) + 1;
  };

  const setSlotRecord = React.useCallback(
    (id: PantryKeptActionId, next: KeptActionRecord<unknown> | null) => {
      recordsRef.current = { ...recordsRef.current, [id]: next };
      bumpVersion(id);
      setRecords(recordsRef.current);
    },
    [],
  );

  // Load every slot once after mount, clean expired or bad values, and follow other tabs.
  React.useEffect(() => {
    const loaded: RecordsMap = {};
    for (const slot of KEPT_ACTION_SLOTS) {
      let record: KeptActionRecord<unknown> | null = null;
      try {
        record = slot.store.load(getBrowserUndoStorage(), new Date());
      } catch {
        record = null;
      }
      loaded[slot.id] = record;
      bumpVersion(slot.id);
    }
    recordsRef.current = loaded;
    setRecords(loaded);

    const onStorage = (event: StorageEvent) => {
      if (!event.key) return;
      const slot = KEPT_ACTION_SLOTS.find((entry) => entry.key === event.key);
      if (!slot) return;
      if (!event.newValue) {
        setSlotRecord(slot.id, null);
        return;
      }
      let parsed: KeptActionRecord<unknown> | null = null;
      try {
        parsed = slot.store.parse(event.newValue, new Date());
      } catch {
        parsed = null;
      }
      setSlotRecord(slot.id, parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [setSlotRecord]);

  // Clear each kept copy at its exact 24-hour end.
  React.useEffect(() => {
    const expiries: Array<{ slot: KeptActionSlotSpec; expiresAt: number }> = [];
    for (const slot of KEPT_ACTION_SLOTS) {
      const record = records[slot.id];
      if (record) expiries.push({ slot, expiresAt: slot.store.expiresAt(record) });
    }
    if (expiries.length === 0) return;
    const soonest = Math.min(...expiries.map((entry) => entry.expiresAt));
    const delay = Math.max(0, Math.min(soonest - Date.now(), 2_147_483_647));
    const timer = window.setTimeout(() => {
      const now = new Date();
      let changed = false;
      for (const slot of KEPT_ACTION_SLOTS) {
        const current = recordsRef.current[slot.id];
        if (!current || slot.store.isActive(current, now)) continue;
        clearBrowserStorageValue(slot.key);
        recordsRef.current = { ...recordsRef.current, [slot.id]: null };
        bumpVersion(slot.id);
        changed = true;
      }
      if (changed) setRecords(recordsRef.current);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [records]);

  const clear = React.useCallback(
    (id: PantryKeptActionId) => {
      const slot = keptActionSlot(id);
      clearBrowserStorageValue(slot.key);
      setSlotRecord(id, null);
    },
    [setSlotRecord],
  );

  const clearAll = React.useCallback(() => {
    const next: RecordsMap = {};
    for (const slot of KEPT_ACTION_SLOTS) {
      clearBrowserStorageValue(slot.key);
      next[slot.id] = null;
      bumpVersion(slot.id);
    }
    recordsRef.current = next;
    setRecords(next);
  }, []);

  const getRecord = React.useCallback(
    (id: PantryKeptActionId): KeptActionRecord<unknown> | null =>
      recordsRef.current[id] ?? null,
    [],
  );

  const token = React.useCallback((id: PantryKeptActionId): string | null => {
    const current = recordsRef.current[id];
    if (!current) return null;
    const slot = keptActionSlot(id);
    return `${slot.store.savedAt(current)}#${versionRef.current[id] ?? 0}`;
  }, []);

  const undo = React.useCallback(
    (id: PantryKeptActionId, expectedToken?: string): boolean => {
      const current = recordsRef.current[id];
      if (!current) return false;
      if (expectedToken !== undefined && token(id) !== expectedToken) return false;
      const slot = keptActionSlot(id);
      const now = new Date();
      if (!slot.store.isActive(current, now)) {
        clearBrowserStorageValue(slot.key);
        setSlotRecord(id, null);
        return false;
      }
      let applied = false;
      try {
        const next = slot.apply(readPantryData(), current.payload, now);
        if (next) {
          applyPantryData(next);
          applied = true;
        }
      } catch (error) {
        console.warn("[daystack] Could not undo the kept change.", error);
        applied = false;
      }
      clearBrowserStorageValue(slot.key);
      setSlotRecord(id, null);
      return applied;
    },
    [token, setSlotRecord, readPantryData, applyPantryData],
  );

  const record = React.useCallback(
    <K extends PantryKeptActionId>(
      id: K,
      payload: PantryKeptActionInputMap[K],
      title?: string,
    ): boolean => {
      const slot = keptActionSlot(id);
      const now = new Date();
      let next: KeptActionRecord<unknown>;
      try {
        next = slot.buildRecord(payload, title, now, readPantryData());
      } catch (error) {
        console.warn("[daystack] Could not build the kept Undo snapshot.", error);
        return false;
      }
      const storage = getBrowserUndoStorage();
      if (storage) {
        try {
          slot.store.persist(storage, next);
          notifyBrowserStorageKey(slot.key, slot.store.serialize(next));
        } catch (error) {
          console.warn("[daystack] Could not save the kept Undo snapshot.", error);
          try {
            slot.store.clear(storage);
          } catch {
            // Storage is already failing; the old copy is gone.
          }
          clearBrowserStorageValue(slot.key);
          setSlotRecord(id, null);
          return false;
        }
      }
      setSlotRecord(id, next);
      slot.afterRecord?.(payload, getRecord, clear);
      return true;
    },
    [readPantryData, setSlotRecord, getRecord, clear],
  );

  const pruneStale = React.useCallback((data: PantryDataState) => {
    const now = new Date();
    let changed = false;
    for (const slot of KEPT_ACTION_SLOTS) {
      const current = recordsRef.current[slot.id];
      if (!current) continue;
      if (isKeptActionPayloadUsable(slot.id, current.payload, data, now)) {
        if (slot.pruneRecord) {
          const pruned = slot.pruneRecord(current, data);
          if (pruned !== current) {
            // Keep savedAt and the toast token; only the usable entries remain.
            const storage = getBrowserUndoStorage();
            if (storage) {
              try {
                slot.store.persist(storage, pruned);
              } catch {
                // Storage may be blocked; the live copy still shrinks.
              }
            }
            recordsRef.current = { ...recordsRef.current, [slot.id]: pruned };
            changed = true;
          }
        }
        continue;
      }
      clearBrowserStorageValue(slot.key);
      recordsRef.current = { ...recordsRef.current, [slot.id]: null };
      bumpVersion(slot.id);
      changed = true;
    }
    if (changed) setRecords(recordsRef.current);
  }, []);

  const info = React.useCallback(
    (id: PantryKeptActionId): KeptActionUndoInfo | null => {
      const current = records[id] ?? null;
      return current ? keptActionUndoInfo(current) : null;
    },
    [records],
  );

  return React.useMemo(
    () => ({ info, undo, token, clear, clearAll, getRecord, record, pruneStale }),
    [info, undo, token, clear, clearAll, getRecord, record, pruneStale],
  );
}
