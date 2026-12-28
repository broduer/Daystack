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
import { keptUndoContentFingerprint } from "@/lib/kept-undo-fingerprint";
import type { KeptUndoActiveCopy, KeptUndoCopyMeta, KeptUndoOutcome } from "@/lib/kept-undo";
import type { PantryDataState } from "@/lib/pantry-actions";
import { resetStorageFullNotice } from "@/lib/storage-write";

type RecordsMap = Partial<Record<KeptSlotId, KeptSlotRecord | null>>;

export interface KeptUndoSlotsApi {
  /** Action info for Pantry/card slots, or null when none is active. */
  info: (id: PantryKeptActionId) => KeptActionUndoInfo | null;
  /** Latest record for one slot from rendered state, for cleared-log info. */
  getRecord: (id: KeptSlotId) => KeptSlotRecord | null;
  /** Undoes one slot and clears its copy. */
  undo: (id: KeptSlotId, expectedToken?: string) => boolean;
  /** Undoes one slot and says why when it refuses. */
  undoWithReason: (id: KeptSlotId, expectedToken?: string) => KeptUndoOutcome;
  /** Active copies from rendered records, newest first, with slot metadata. */
  copies: KeptUndoActiveCopy[];
  /** Fresh active copies from live refs and storage time, newest first. */
  liveCopies: (now?: Date) => KeptUndoActiveCopy[];
  /** Token for the current copy; each save gets a new token. */
  token: (id: KeptSlotId) => string | null;
  /** Words for the current copy from live refs; null when the slot has no copy. */
  copyMeta: (id: KeptSlotId) => KeptUndoCopyMeta | null;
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
  onSaveFailed,
}: {
  readPantryData?: () => PantryDataState;
  applyPantryData?: (data: PantryDataState) => void;
  clearAccess?: KeptUndoClearAccess;
  /** Called when browser storage refuses a kept Undo write, such as when full. */
  onSaveFailed?: () => void;
}): KeptUndoSlotsApi {
  const [records, setRecords] = React.useState<RecordsMap>({});
  const recordsRef = React.useRef<RecordsMap>({});
  // Exact stored text for each rendered record, so Undo can refuse a copy that
  // another tab replaced before this tab received its storage event.
  const serializedRef = React.useRef<Partial<Record<KeptSlotId, string | null>>>({});
  const versionRef = React.useRef<Partial<Record<KeptSlotId, number>>>({});
  const clearAccessRef = React.useRef(clearAccess);
  clearAccessRef.current = clearAccess;
  const onSaveFailedRef = React.useRef(onSaveFailed);
  onSaveFailedRef.current = onSaveFailed;

  const bumpVersion = React.useCallback((id: KeptSlotId) => {
    versionRef.current[id] = (versionRef.current[id] ?? 0) + 1;
  }, []);

  const buildCopies = React.useCallback(
    (source: RecordsMap, now: Date): KeptUndoActiveCopy[] => {
      const list: KeptUndoActiveCopy[] = [];
      for (const slot of KEPT_UNDO_SLOTS) {
        const record = source[slot.id];
        if (!record || !slot.store.isActive(record, now)) continue;
        const savedAt = slot.store.savedAt(record);
        list.push({
          id: slot.id,
          token: `${savedAt}#${versionRef.current[slot.id] ?? 0}`,
          savedAt,
          expiresAt: slot.store.expiresAt(record),
          fingerprint: keptUndoContentFingerprint(slot.id, record),
          copy: slot.copy(record),
        });
      }
      return list;
    },
    [],
  );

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
    const storage = getBrowserUndoStorage();
    for (const slot of KEPT_UNDO_SLOTS) {
      let record: KeptSlotRecord | null = null;
      try {
        record = slot.store.load(storage, new Date()) as KeptSlotRecord | null;
      } catch {
        record = null;
      }
      loaded[slot.id] = record;
      try {
        serializedRef.current[slot.id] = record ? (storage?.getItem(slot.key) ?? null) : null;
      } catch {
        serializedRef.current[slot.id] = null;
      }
    }
    recordsRef.current = loaded;
    for (const slot of KEPT_UNDO_SLOTS) bumpVersion(slot.id);
    setRecords(loaded);

    const onStorage = (event: StorageEvent) => {
      if (!event.key) return;
      const slot = KEPT_UNDO_SLOTS.find((entry) => entry.key === event.key);
      if (!slot) return;
      serializedRef.current[slot.id] = event.newValue;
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
        serializedRef.current[slot.id] = null;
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
      serializedRef.current[id] = null;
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

  const copyMeta = React.useCallback((id: KeptSlotId): KeptUndoCopyMeta | null => {
    const current = recordsRef.current[id];
    if (!current) return null;
    return keptUndoSlot(id).copy(current);
  }, []);

  const persistAndSet = React.useCallback(
    (slot: KeptUndoSlotSpec, next: KeptSlotRecord): boolean => {
      const storage = getBrowserUndoStorage();
      if (storage) {
        try {
          slot.store.persist(storage, next);
          const raw = slot.store.serialize(next);
          serializedRef.current[slot.id] = raw;
          notifyBrowserStorageKey(slot.key, raw);
          resetStorageFullNotice();
        } catch (error) {
          // Keep the existing stored and on-screen copy unchanged, then tell
          // the user once that storage refused the new save.
          console.warn("[daystack] Could not save the kept Undo snapshot.", error);
          onSaveFailedRef.current?.();
          return false;
        }
      }
      if (!storage) serializedRef.current[slot.id] = null;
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
                  serializedRef.current[slot.id] = slot.store.serialize(pruned);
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
        serializedRef.current[slot.id] = null;
        recordsRef.current = { ...recordsRef.current, [slot.id]: null };
        bumpVersion(slot.id);
        changed = true;
      }
      if (changed) setRecords(recordsRef.current);
    },
    [bumpVersion],
  );

  const undoWithReason = React.useCallback(
    (id: KeptSlotId, expectedToken?: string): KeptUndoOutcome => {
      const current = recordsRef.current[id];
      if (!current) return { undone: false, reason: "missing" };
      if (expectedToken !== undefined && token(id) !== expectedToken) {
        return { undone: false, reason: "replaced" };
      }
      const slot = keptUndoSlot(id);
      const now = new Date();
      // Refuse when another tab replaced or removed the stored copy before its
      // storage event reached this tab. Never clear a newer copy.
      const storage = getBrowserUndoStorage();
      if (storage) {
        let raw: string | null = null;
        try {
          raw = storage.getItem(slot.key);
        } catch {
          return { undone: false, reason: "unavailable" };
        }
        if (raw === null) {
          serializedRef.current[id] = null;
          setSlotRecord(id, null);
          // The catalog refresh can remove an expired key mid-batch; report expiry, not missing.
          return { undone: false, reason: slot.store.isActive(current, now) ? "missing" : "expired" };
        }
        if (raw !== serializedRef.current[id]) {
          return { undone: false, reason: "replaced" };
        }
      }
      if (!slot.store.isActive(current, now)) {
        clearBrowserStorageValue(slot.key);
        serializedRef.current[id] = null;
        setSlotRecord(id, null);
        return { undone: false, reason: "expired" };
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
          } else {
            return { undone: false, reason: "unavailable" };
          }
        } else {
          if (!clearAccessRef.current) return { undone: false, reason: "unavailable" };
          applied = slot.apply(clearAccessRef.current, current);
        }
      } catch (error) {
        console.warn("[daystack] Could not undo the kept change.", error);
        applied = false;
      }
      clearBrowserStorageValue(slot.key);
      serializedRef.current[id] = null;
      setSlotRecord(id, null);
      return applied ? { undone: true } : { undone: false, reason: "changed" };
    },
    [token, setSlotRecord, readPantryData, applyPantryData],
  );

  const undo = React.useCallback(
    (id: KeptSlotId, expectedToken?: string): boolean =>
      undoWithReason(id, expectedToken).undone,
    [undoWithReason],
  );

  const copies = React.useMemo(
    () => buildCopies(records, new Date()).sort((a, b) => b.expiresAt - a.expiresAt),
    [records, buildCopies],
  );

  const liveCopies = React.useCallback(
    (now: Date = new Date()): KeptUndoActiveCopy[] =>
      buildCopies(recordsRef.current, now).sort((a, b) => b.expiresAt - a.expiresAt),
    [buildCopies],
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
    () => ({
      info,
      getRecord,
      undo,
      undoWithReason,
      copies,
      liveCopies,
      token,
      copyMeta,
      clear,
      record,
      saveRecord,
      pruneStale,
    }),
    [
      info,
      getRecord,
      undo,
      undoWithReason,
      copies,
      liveCopies,
      token,
      copyMeta,
      clear,
      record,
      saveRecord,
      pruneStale,
    ],
  );
}
