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
  KEPT_UNDO_SLOTS,
  keptUndoSlot,
  type KeptClearSlotId,
  type KeptSlotId,
  type KeptSlotRecord,
  type KeptUndoClearAccess,
  type KeptUndoSlotSpec,
} from "@/lib/kept-action-slots";
import { isKeptActionPayloadUsable } from "@/lib/kept-action-validity";
import type { KeptClearUndoRecord } from "@/lib/kept-clear-undo";
import type { PantryDataState } from "@/lib/pantry-actions";

type RecordsMap = Partial<Record<KeptSlotId, KeptSlotRecord | null>>;

export interface KeptUndoSlotsApi {
  /** Action info for Pantry/card slots, or null when none is active. */
  info: (id: PantryKeptActionId) => KeptActionUndoInfo | null;
  /** Latest record for one slot from rendered state, for cleared-log info. */
  getRecord: (id: KeptSlotId) => KeptSlotRecord | null;
  /** Undoes one slot and clears its copy. */
  undo: (id: KeptSlotId, expectedToken?: string) => boolean;
  /** Token for the current copy; each save gets a new token. */
  token: (id: KeptSlotId) => string | null;
  clear: (id: KeptSlotId) => void;
  /** Writes one Pantry/card slot from its payload. */
  record: <K extends PantryKeptActionId>(
    id: K,
    payload: PantryKeptActionInputMap[K],
    title?: string,
  ) => boolean;
  /** Writes one cleared-log record built from its slot table row. */
  saveRecord: (id: KeptClearSlotId, record: KeptClearUndoRecord<unknown>) => boolean;
  /** Removes Pantry/card copies that can no longer restore against this data. */
  pruneStale: (data: PantryDataState) => void;
}

/**
 * The one kept Undo hook engine. It loads every row of KEPT_UNDO_SLOTS after
 * mount, follows storage events, clears each copy at its 24-hour end, saves
 * copies, and runs Undo from the row's own table entry.
 */
export function useKeptUndoSlots({
  readPantryData,
  applyPantryData,
  clearAccess,
}: {
  readPantryData?: () => PantryDataState;
  applyPantryData?: (data: PantryDataState) => void;
  clearAccess?: KeptUndoClearAccess;
}): KeptUndoSlotsApi {
  const [records, setRecords] = React.useState<RecordsMap>({});
  const recordsRef = React.useRef<RecordsMap>({});
  const versionRef = React.useRef<Partial<Record<KeptSlotId, number>>>({});
  const clearAccessRef = React.useRef(clearAccess);
  clearAccessRef.current = clearAccess;

  const bumpVersion = React.useCallback((id: KeptSlotId) => {
    versionRef.current[id] = (versionRef.current[id] ?? 0) + 1;
  }, []);

  const setSlotRecord = React.useCallback(
    (id: KeptSlotId, next: KeptSlotRecord | null) => {
      recordsRef.current = { ...recordsRef.current, [id]: next };
      bumpVersion(id);
      setRecords(recordsRef.current);
    },
    [bumpVersion],
  );

  // Load every slot once after mount, clean expired or bad values, and follow other tabs.
  React.useEffect(() => {
    const loaded: RecordsMap = {};
    for (const slot of KEPT_UNDO_SLOTS) {
      let record: KeptSlotRecord | null = null;
      try {
        record = slot.store.load(getBrowserUndoStorage(), new Date()) as KeptSlotRecord | null;
      } catch {
        record = null;
      }
      loaded[slot.id] = record;
    }
    recordsRef.current = loaded;
    for (const slot of KEPT_UNDO_SLOTS) bumpVersion(slot.id);
    setRecords(loaded);

    const onStorage = (event: StorageEvent) => {
      if (!event.key) return;
      const slot = KEPT_UNDO_SLOTS.find((entry) => entry.key === event.key);
      if (!slot) return;
      if (!event.newValue) {
        setSlotRecord(slot.id, null);
        return;
      }
      let parsed: KeptSlotRecord | null = null;
      try {
        parsed = slot.store.parse(event.newValue, new Date()) as KeptSlotRecord | null;
      } catch {
        parsed = null;
      }
      setSlotRecord(slot.id, parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [setSlotRecord, bumpVersion]);

  // Clear each kept copy at its exact 24-hour end.
  React.useEffect(() => {
    const expiries: Array<{ slot: KeptUndoSlotSpec; expiresAt: number }> = [];
    for (const slot of KEPT_UNDO_SLOTS) {
      const record = records[slot.id];
      if (record) expiries.push({ slot, expiresAt: slot.store.expiresAt(record) });
    }
    if (expiries.length === 0) return;
    const soonest = Math.min(...expiries.map((entry) => entry.expiresAt));
    const delay = Math.max(0, Math.min(soonest - Date.now(), 2_147_483_647));
    const timer = window.setTimeout(() => {
      const now = new Date();
      let changed = false;
      for (const slot of KEPT_UNDO_SLOTS) {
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
  }, [records, bumpVersion]);

  const clear = React.useCallback(
    (id: KeptSlotId) => {
      const slot = keptUndoSlot(id);
      clearBrowserStorageValue(slot.key);
      setSlotRecord(id, null);
    },
    [setSlotRecord],
  );

  const getActionRecord = React.useCallback(
    (id: PantryKeptActionId): KeptActionRecord<unknown> | null => {
      const slot = keptUndoSlot(id);
      const current = recordsRef.current[id];
      if (!current || slot.kind !== "action") return null;
      return current as KeptActionRecord<unknown>;
    },
    [],
  );

  const token = React.useCallback((id: KeptSlotId): string | null => {
    const current = recordsRef.current[id];
    if (!current) return null;
    const slot = keptUndoSlot(id);
    return `${slot.store.savedAt(current)}#${versionRef.current[id] ?? 0}`;
  }, []);

  const persistAndSet = React.useCallback(
    (slot: KeptUndoSlotSpec, next: KeptSlotRecord): boolean => {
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
          setSlotRecord(slot.id, null);
          return false;
        }
      }
      setSlotRecord(slot.id, next);
      return true;
    },
    [setSlotRecord],
  );

  const record = React.useCallback(
    <K extends PantryKeptActionId>(
      id: K,
      payload: PantryKeptActionInputMap[K],
      title?: string,
    ): boolean => {
      const slot = keptUndoSlot(id);
      if (slot.kind !== "action" || !readPantryData) return false;
      const now = new Date();
      let next: KeptSlotRecord;
      try {
        next = slot.buildRecord(payload, title, now, readPantryData());
      } catch (error) {
        console.warn("[daystack] Could not build the kept Undo snapshot.", error);
        return false;
      }
      if (!persistAndSet(slot, next)) return false;
      slot.afterRecord?.(payload, getActionRecord, (target) => {
        clear(target);
      });
      return true;
    },
    [readPantryData, persistAndSet, getActionRecord, clear],
  );

  const saveRecord = React.useCallback(
    (id: KeptClearSlotId, recordValue: KeptClearUndoRecord<unknown>): boolean => {
      const slot = keptUndoSlot(id);
      if (slot.kind !== "clear") return false;
      return persistAndSet(slot, recordValue);
    },
    [persistAndSet],
  );

  const pruneStale = React.useCallback(
    (data: PantryDataState) => {
      const now = new Date();
      let changed = false;
      for (const slot of KEPT_UNDO_SLOTS) {
        if (slot.kind !== "action") continue;
        const current = recordsRef.current[slot.id];
        if (!current) continue;
        const actionRecord = current as KeptActionRecord<unknown>;
        if (isKeptActionPayloadUsable(slot.id, actionRecord.payload, data, now)) {
          if (slot.pruneRecord) {
            const pruned = slot.pruneRecord(actionRecord, data) as KeptActionRecord<unknown>;
            if (pruned !== actionRecord) {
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
    },
    [bumpVersion],
  );

  const undo = React.useCallback(
    (id: KeptSlotId, expectedToken?: string): boolean => {
      const current = recordsRef.current[id];
      if (!current) return false;
      if (expectedToken !== undefined && token(id) !== expectedToken) return false;
      const slot = keptUndoSlot(id);
      const now = new Date();
      if (!slot.store.isActive(current, now)) {
        clearBrowserStorageValue(slot.key);
        setSlotRecord(id, null);
        return false;
      }
      let applied = false;
      try {
        if (slot.kind === "action") {
          if (readPantryData && applyPantryData) {
            const next = slot.apply(
              readPantryData(),
              (current as KeptActionRecord<unknown>).payload,
              now,
            );
            if (next) {
              applyPantryData(next);
              applied = true;
            }
          }
        } else {
          applied = slot.apply(clearAccessRef.current ?? {}, current);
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

  const info = React.useCallback(
    (id: PantryKeptActionId): KeptActionUndoInfo | null => {
      const current = records[id] ?? null;
      if (!current || keptUndoSlot(id).kind !== "action") return null;
      return keptActionUndoInfo(current as KeptActionRecord<unknown>);
    },
    [records],
  );

  const getRecord = React.useCallback(
    (id: KeptSlotId): KeptSlotRecord | null => records[id] ?? null,
    [records],
  );

  return React.useMemo(
    () => ({ info, getRecord, undo, token, clear, record, saveRecord, pruneStale }),
    [info, getRecord, undo, token, clear, record, saveRecord, pruneStale],
  );
}
