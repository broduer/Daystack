"use client";

import * as React from "react";
import { readLocalBackupState } from "@/lib/backup-restore";
import {
  clearBrowserStorageValue,
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
  readBrowserStorageValue,
  readBrowserStorageValueStrict,
  replaceBrowserStorageValues,
  restoreBrowserStorageValue,
  writeBrowserStorageQuietly,
} from "@/lib/browser-storage";
import { captureDamagedRawValues } from "@/lib/damaged-data";
import {
  captureKeptUndoRawValues,
  restoreKeptUndoRawValues,
} from "@/lib/kept-undo-catalog";
import { undoRawWrites } from "@/lib/restore-undo";
import { KEPT_UNDO_TTL_MS, type KeptUndoOutcome } from "@/lib/kept-undo";
import type { PantryStoredSections } from "@/lib/pantry-store";
import type { PantryWeekPlan } from "@/lib/pantry-week-plan";
import type { ShoppingOrderState } from "@/lib/shopping-order";
import type { ReminderHistoryEntry } from "@/lib/reminder-history";
import type { ReviewMoveLogEntry } from "@/lib/review-log";
import {
  applySafetyUndoRecord,
  createSafetyUndoRecord,
  loadStoredSafetyUndo,
  persistStoredSafetyUndo,
  SAFETY_UNDO_STORAGE_KEY,
  safetyUndoExpiresAt,
  safetyUndoSummary,
  serializeSafetyUndo,
  type SafetyUndoKind,
  type SafetyUndoRecord,
  type SafetyUndoSummary,
} from "@/lib/safety-undo";
import {
  clearStoredShoppingTripDraft,
  clearStoredShoppingTripSummary,
} from "@/lib/shopping-trip";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY } from "@/lib/shopping-trip-archive";
import type { PersistedState } from "@/lib/storage";
import { resetStorageFullNotice } from "@/lib/storage-write";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY } from "@/lib/week-digest-archive";

interface UseSafetyUndoOptions {
  stateRef: { current: PersistedState };
  commit: (next: PersistedState) => void;
  getPantrySections: () => PantryStoredSections;
  setPantrySections: (sections: PantryStoredSections) => void;
  getReminderEntries: () => ReminderHistoryEntry[];
  setReminderEntries: (next: ReminderHistoryEntry[]) => void;
  getReviewEntries: () => ReviewMoveLogEntry[];
  setReviewEntries: (next: ReviewMoveLogEntry[]) => void;
  getWeekPlan: () => PantryWeekPlan;
  setWeekPlan: (next: PantryWeekPlan) => void;
  getShoppingOrder: () => ShoppingOrderState;
  setShoppingOrder: (next: ShoppingOrderState) => void;
  clearKeptUndos: () => void;
  onSaveFailed?: () => void;
}

/**
 * Keeps one 24-hour safety copy before Reset All or Load Demo. It restores
 * every card, checklist, saved section, week plan, and prior kept copy.
 */
export function useSafetyUndo({
  stateRef,
  commit,
  getPantrySections,
  setPantrySections,
  getReminderEntries,
  setReminderEntries,
  getReviewEntries,
  setReviewEntries,
  getWeekPlan,
  setWeekPlan,
  getShoppingOrder,
  setShoppingOrder,
  clearKeptUndos,
  onSaveFailed,
}: UseSafetyUndoOptions) {
  const [record, setRecord] = React.useState<SafetyUndoRecord | null>(null);
  const recordRef = React.useRef<SafetyUndoRecord | null>(null);
  const versionRef = React.useRef(0);
  const updateRecord = React.useCallback((next: SafetyUndoRecord | null) => {
    recordRef.current = next;
    versionRef.current += 1;
    setRecord(next);
  }, []);

  React.useEffect(() => {
    const storage = getBrowserUndoStorage();
    const load = () => {
      try {
        updateRecord(loadStoredSafetyUndo(storage, new Date()));
      } catch {
        updateRecord(null);
      }
    };
    load();
    const onStorage = (event: StorageEvent) => {
      if (event.key === SAFETY_UNDO_STORAGE_KEY) load();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [updateRecord]);

  React.useEffect(() => {
    if (!record) return;
    const delay = Math.max(0, safetyUndoExpiresAt(record) - Date.now());
    const timer = window.setTimeout(() => {
      clearBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY);
      updateRecord(null);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [record, updateRecord]);

  /** Snapshots live cards, sections, week plan, and kept copies before reset or demo. */
  const capture = React.useCallback(
    (kind: SafetyUndoKind): SafetyUndoRecord => {
      const sections = readLocalBackupState(readBrowserStorageValueStrict, {
        pantry: getPantrySections(),
        reminderHistory: getReminderEntries(),
        reviewMoveLog: getReviewEntries(),
      });
      const damagedRaw = captureDamagedRawValues(readBrowserStorageValueStrict);
      const record = createSafetyUndoRecord(
        kind,
        stateRef.current,
        sections,
        getWeekPlan(),
        new Date(),
        captureKeptUndoRawValues(readBrowserStorageValue, new Date()),
        getShoppingOrder(),
      );
      return Object.keys(damagedRaw).length > 0 ? { ...record, damagedRaw } : record;
    },
    [stateRef, getPantrySections, getReminderEntries, getReviewEntries, getWeekPlan, getShoppingOrder],
  );

  const save = React.useCallback(
    (next: SafetyUndoRecord): boolean => {
      try {
        const storage = getBrowserUndoStorage();
        if (!storage) throw new Error("Browser storage is not available.");
        persistStoredSafetyUndo(storage, next);
        notifyBrowserStorageKey(SAFETY_UNDO_STORAGE_KEY, serializeSafetyUndo(next));
        resetStorageFullNotice();
        updateRecord(next);
        return true;
      } catch (error) {
        console.warn("[daystack] Could not save the safety Undo snapshot.", error);
        onSaveFailed?.();
        return false;
      }
    },
    [onSaveFailed, updateRecord],
  );

  const clear = React.useCallback(() => {
    clearBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY);
    updateRecord(null);
  }, [updateRecord]);

  const hasActiveCopy = React.useCallback((): boolean => {
    try {
      if (loadStoredSafetyUndo(getBrowserUndoStorage(), new Date())) return true;
    } catch {
      // Fall through to the live copy.
    }
    const current = recordRef.current;
    return Boolean(current && safetyUndoExpiresAt(current) > Date.now());
  }, []);

  const undoWithReason = React.useCallback((expectedToken?: string): KeptUndoOutcome => {
    const storage = getBrowserUndoStorage();
    if (!storage) return { undone: false, reason: "unavailable" };
    const now = new Date();
    const raw = readBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY);
    const stored = loadStoredSafetyUndo(storage, now);
    if (!stored) {
      updateRecord(null);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as { savedAt?: unknown };
          const savedAt = typeof parsed.savedAt === "string" ? new Date(parsed.savedAt).getTime() : NaN;
          if (Number.isFinite(savedAt) && savedAt + KEPT_UNDO_TTL_MS <= now.getTime()) {
            return { undone: false, reason: "expired" };
          }
        } catch {
          // A bad stored value is reported as changed.
        }
      }
      return { undone: false, reason: raw ? "changed" : "missing" };
    }
    if (
      expectedToken !== undefined &&
      `${stored.savedAt}#${versionRef.current}` !== expectedToken
    ) {
      return { undone: false, reason: "replaced" };
    }
    const rawWrites = undoRawWrites(stored.snapshot.sections, stored.damagedRaw);
    if (!replaceBrowserStorageValues(rawWrites.first)) return { undone: false, reason: "unavailable" };
    applySafetyUndoRecord(stored, {
      applyMain: (items, reset) => {
        commit({ items, reset });
        clearKeptUndos();
        clearStoredShoppingTripDraft();
        clearStoredShoppingTripSummary();
      },
      applySections: (sections) => {
        setReviewEntries(sections.reviewMoveLog);
        setReminderEntries(sections.reminderHistory);
        setPantrySections({
          itemHistory: sections.itemHistory,
          restockState: sections.restockState,
          shoppingState: sections.shoppingState,
          shoppingExtras: sections.shoppingExtras,
        });
      },
      applyWeekPlan: (plan) => setWeekPlan(plan),
      applyShoppingOrder: (order) => setShoppingOrder(order),
      writeStorage: (key, value) => {
        if (key !== WEEK_DIGEST_ARCHIVE_STORAGE_KEY && key !== SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) restoreBrowserStorageValue(key, value);
      },
      applyKeptUndos: (kept) => {
        clearKeptUndos();
        restoreKeptUndoRawValues(restoreBrowserStorageValue, kept, new Date());
      },
    });
    for (const write of rawWrites.after) writeBrowserStorageQuietly(write.key, write.value);
    clearBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY);
    updateRecord(null);
    return { undone: true };
  }, [
    commit,
    clearKeptUndos,
    setReviewEntries,
    setReminderEntries,
    setPantrySections,
    setWeekPlan,
    setShoppingOrder,
    updateRecord,
  ]);

  const undo = React.useCallback(
    (expectedToken?: string): boolean => undoWithReason(expectedToken).undone,
    [undoWithReason],
  );

  const getToken = React.useCallback(() => {
    const current = recordRef.current;
    return current ? `${current.savedAt}#${versionRef.current}` : null;
  }, []);

  const info = React.useMemo<SafetyUndoSummary | null>(
    () => (record ? safetyUndoSummary(record) : null),
    [record],
  );

  return React.useMemo(
    () => ({ info, capture, save, clear, undo, undoWithReason, getToken, hasActiveCopy }),
    [info, capture, save, clear, undo, undoWithReason, getToken, hasActiveCopy],
  );
}
