"use client";

import * as React from "react";
import type { Item, ItemDraft, ItemSource, RepeatCycle } from "@/lib/types";
import {
  STORAGE_KEY,
  emptyReset,
  parseBackup,
  parsePersisted,
  serializeBackup,
  serializePersisted,
  type PersistedState,
  type ResetState,
} from "@/lib/storage";
import { addDays, endOfDay, parseIso, startOfDay, weekKey } from "@/lib/dates";
import { nextRepeatDate } from "@/lib/repeat";
import {
  DUE_REMINDER_ACTION_SNOOZE,
  finishDueReminderItem,
  snoozeDueReminderItem,
  type DueReminderSnoozeAction,
} from "@/lib/due-reminders";
import {
  REMINDER_HISTORY_STORAGE_KEY,
  clearReminderHistory as clearReminderHistoryEntries,
  parseReminderHistory,
  recordReminderEvents as applyReminderHistoryEvents,
  restoreReminderHistory,
  serializeReminderHistory,
  type ReminderHistoryEntry,
  type ReminderHistoryEvent,
} from "@/lib/reminder-history";
import {
  RESTOCK_STATE_STORAGE_KEY,
  addRestockPurchase,
  buildRestockPurchase,
  completeRestockPurchase as applyRestockCompletion,
  emptyRestockState,
  hideRestockCard,
  parseRestockState,
  pruneRestockState,
  removeRestockPurchase as removeRestockPurchaseEntry,
  serializeRestockState,
  updateRestockPurchase as applyRestockPurchaseEdit,
  type RestockPurchase,
  type RestockPurchaseEdit,
  type RestockState,
} from "@/lib/pantry";
import {
  ITEM_HISTORY_STORAGE_KEY,
  buildRestockHistoryEntry,
  parseItemHistory,
  recordItemHistory,
  removeItemHistoryEntry,
  serializeItemHistory,
  type ItemHistoryEntry,
} from "@/lib/item-history";
import { normalizeDrafts } from "@/lib/parser";
import { createSeedItems } from "@/lib/seed";
import { notifyConnectorEvent } from "@/lib/connectors";
import { uid } from "@/lib/utils";
import {
  applyCardEdit,
  undoCardEdit,
  type CardEditInput,
  type CardEditOutcome,
} from "@/lib/card-edit";
import { FOCUS_LOG_STORAGE_KEY, parseFocusLog, serializeFocusLog } from "@/lib/focus-log";
import { SAVED_SEARCHES_STORAGE_KEY, parseSavedSearches, serializeSavedSearches } from "@/lib/saved-searches";
import {
  moveOverdueItemsToToday,
  rescheduleOverdueItemsToDateKey,
  restoreReviewDates,
  type ReviewDateSnapshot,
} from "@/lib/week-review";
import {
  applyPauseRepeatUntil,
  applyQuickRepeatAction,
  applyQuickRepeatCycle,
  clearExpiredRepeatPause,
  type QuickRepeatAction,
  type QuickRepeatCycleResult,
  type QuickRepeatPauseResult,
  type QuickRepeatResult,
} from "@/lib/repeat-actions";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  appendReviewMoveLogEntries,
  buildReviewMoveLogEntries,
  clearReviewMoveLog,
  parseReviewMoveLog,
  restoreReviewMoveLog,
  serializeReviewMoveLog,
  type ReviewMoveLogEntry,
} from "@/lib/review-log";

export interface CompleteResult {
  title: string;
  spawnedId: string | null;
  nextDate: string | null;
}

export interface SplitResult {
  firstStepId: string;
  previousEffort: number;
}

export interface RestockCompleted {
  purchase: RestockPurchase;
  title: string;
  unit: string | null;
  quantityAdded: number;
  quantityBefore: number;
  quantityAfter: number;
  expiresAt: string | null;
  previousExpiresAt: string | null;
  historyEntryId: string;
}

interface AppContextValue {
  items: Item[];
  reset: ResetState;
  hydrated: boolean;
  addItems: (drafts: ItemDraft[], source: ItemSource) => Item[];
  completeItem: (id: string) => CompleteResult | null;
  undoComplete: (id: string, spawnedId: string | null) => void;
  snoozeDueReminder: (id: string, choice?: DueReminderSnoozeAction | number) => Item | null;
  snoozeItem: (id: string) => string | null;
  wakeItem: (id: string) => void;
  splitItem: (id: string) => SplitResult | null;
  undoSplit: (originalId: string, firstStepId: string, previousEffort: number) => void;
  updateItem: (id: string, input: CardEditInput) => CardEditOutcome | null;
  restoreItem: (previous: Item) => void;
  quickRepeatAction: (id: string, action: QuickRepeatAction) => QuickRepeatResult | null;
  changeQuickRepeatCycle: (id: string, cycle: RepeatCycle) => QuickRepeatCycleResult | null;
  pauseQuickRepeatUntil: (id: string, dateKey: string) => QuickRepeatPauseResult | null;
  moveReviewToToday: (ids: string[]) => ReviewDateSnapshot[];
  rescheduleReview: (ids: string[], dateKey: string) => ReviewDateSnapshot[] | null;
  undoReviewMoves: (snapshots: ReviewDateSnapshot[]) => void;
  reviewLog: ReviewMoveLogEntry[];
  clearReviewLog: (confirmed?: boolean) => void;
  /** Restores the last cleared log and keeps moves made after the clear. */
  undoClearReviewLog: () => void;
  reminderHistory: ReminderHistoryEntry[];
  recordReminderEvents: (events: ReminderHistoryEvent[]) => void;
  clearReminderHistory: (confirmed?: boolean) => void;
  /** Restores the last cleared reminder history and keeps newer reminders. */
  undoClearReminderHistory: () => void;
  restockState: RestockState;
  itemHistory: ItemHistoryEntry[];
  /** Adds a bought restock card to the shopping list and removes the card. */
  buyRestock: (itemId: string, newExpiry: string, quantity?: number) => RestockPurchase | null;
  /** Hides a restock card for three days; returns the hidden-until ISO time. */
  laterRestock: (itemId: string) => string | null;
  removeRestockPurchase: (purchaseId: string) => void;
  /** Edits the amount or new expiry on a Restock row before completion. */
  editRestockPurchase: (purchaseId: string, input: RestockPurchaseEdit) => boolean;
  /** Completes a Restock row: adds its amount to stock, sets expiry, records history. */
  completeRestockPurchase: (purchaseId: string) => RestockCompleted | null;
  /** Restores the stock and expiry and removes the restock history row. */
  undoRestockCompletion: (completed: RestockCompleted) => boolean;
  adjustQuantity: (id: string, delta: number) => void;
  toggleResetStep: (stepId: string) => void;
  loadDemo: () => number;
  resetAll: () => void;
  exportBackup: () => string;
  importBackup: (raw: string) => number | null;
}

const AppContext = React.createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const context = React.useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside AppProvider");
  return context;
}

function initialState(): PersistedState {
  return { items: [], reset: emptyReset(new Date()) };
}

function readStorageValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

// Writes a restored section and notifies this same tab's providers, since
// browsers only send storage events to other tabs.
function restoreStorageValue(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
  } catch (error) {
    console.warn("[daystack] Could not restore saved data.", error);
  }
}

function buildItemFromDraft(draft: ItemDraft, source: ItemSource, createdAt: string): Item {
  return {
    ...draft,
    id: uid(),
    status: "open",
    source,
    createdAt,
    completedAt: null,
    snoozedUntil: null,
    firstStepOf: null,
  };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<PersistedState>(initialState);
  const [hydrated, setHydrated] = React.useState(false);
  const [reviewLog, setReviewLog] = React.useState<ReviewMoveLogEntry[]>([]);
  const [reminderHistory, setReminderHistory] = React.useState<ReminderHistoryEntry[]>([]);
  const [restockState, setRestockState] = React.useState<RestockState>(emptyRestockState);
  const [itemHistory, setItemHistory] = React.useState<ItemHistoryEntry[]>([]);
  const stateRef = React.useRef<PersistedState>(state);
  const reviewLogRef = React.useRef<ReviewMoveLogEntry[]>([]);
  const lastClearedReviewLogRef = React.useRef<ReviewMoveLogEntry[]>([]);
  const reminderHistoryRef = React.useRef<ReminderHistoryEntry[]>([]);
  const lastClearedReminderHistoryRef = React.useRef<ReminderHistoryEntry[]>([]);
  const restockStateRef = React.useRef<RestockState>(emptyRestockState());
  const itemHistoryRef = React.useRef<ItemHistoryEntry[]>([]);

  const commit = React.useCallback((next: PersistedState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const replaceReviewLog = React.useCallback((next: ReviewMoveLogEntry[]) => {
    reviewLogRef.current = next;
    setReviewLog(next);
  }, []);

  const replaceReminderHistory = React.useCallback((next: ReminderHistoryEntry[]) => {
    reminderHistoryRef.current = next;
    setReminderHistory(next);
  }, []);

  const replaceRestockState = React.useCallback((next: RestockState) => {
    restockStateRef.current = next;
    setRestockState(next);
  }, []);

  const replaceItemHistory = React.useCallback((next: ItemHistoryEntry[]) => {
    itemHistoryRef.current = next;
    setItemHistory(next);
  }, []);

  // Load once from local storage after mount, so server and client HTML match.
  React.useEffect(() => {
    let loaded: PersistedState | null = null;
    try {
      loaded = parsePersisted(window.localStorage.getItem(STORAGE_KEY), new Date());
    } catch {
      loaded = null;
    }
    const next = loaded ?? initialState();
    stateRef.current = next;
    setState(next);
    let loadedLog: ReviewMoveLogEntry[] = [];
    try {
      loadedLog = parseReviewMoveLog(window.localStorage.getItem(REVIEW_MOVE_LOG_STORAGE_KEY));
    } catch {
      loadedLog = [];
    }
    replaceReviewLog(loadedLog);
    let loadedHistory: ReminderHistoryEntry[] = [];
    try {
      loadedHistory = parseReminderHistory(window.localStorage.getItem(REMINDER_HISTORY_STORAGE_KEY));
    } catch {
      loadedHistory = [];
    }
    replaceReminderHistory(loadedHistory);
    let loadedRestock: RestockState = emptyRestockState();
    try {
      loadedRestock = parseRestockState(window.localStorage.getItem(RESTOCK_STATE_STORAGE_KEY));
    } catch {
      loadedRestock = emptyRestockState();
    }
    replaceRestockState(loadedRestock);
    let loadedItemHistory: ItemHistoryEntry[] = [];
    try {
      loadedItemHistory = parseItemHistory(window.localStorage.getItem(ITEM_HISTORY_STORAGE_KEY));
    } catch {
      loadedItemHistory = [];
    }
    replaceItemHistory(loadedItemHistory);
    setHydrated(true);
  }, [replaceReviewLog, replaceReminderHistory, replaceRestockState, replaceItemHistory]);

  // Persist on every change after hydration.
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, serializePersisted(state));
    } catch (error) {
      console.warn("[daystack] Could not save to local storage.", error);
    }
  }, [state, hydrated]);

  // Persist the Week review move log after hydration.
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog(reviewLog));
    } catch (error) {
      console.warn("[daystack] Could not save the review move log.", error);
    }
  }, [reviewLog, hydrated]);

  // Persist reminder history and Pantry restock cards after hydration.
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(REMINDER_HISTORY_STORAGE_KEY, serializeReminderHistory(reminderHistory));
    } catch (error) {
      console.warn("[daystack] Could not save reminder history.", error);
    }
  }, [reminderHistory, hydrated]);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(RESTOCK_STATE_STORAGE_KEY, serializeRestockState(restockState));
    } catch (error) {
      console.warn("[daystack] Could not save restock cards.", error);
    }
  }, [restockState, hydrated]);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(ITEM_HISTORY_STORAGE_KEY, serializeItemHistory(itemHistory));
    } catch (error) {
      console.warn("[daystack] Could not save item history.", error);
    }
  }, [itemHistory, hydrated]);

  // Keep multiple tabs in sync.
  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === REVIEW_MOVE_LOG_STORAGE_KEY) {
        replaceReviewLog(parseReviewMoveLog(event.newValue));
        return;
      }
      if (event.key === REMINDER_HISTORY_STORAGE_KEY) {
        replaceReminderHistory(parseReminderHistory(event.newValue));
        return;
      }
      if (event.key === RESTOCK_STATE_STORAGE_KEY) {
        replaceRestockState(parseRestockState(event.newValue));
        return;
      }
      if (event.key === ITEM_HISTORY_STORAGE_KEY) {
        replaceItemHistory(parseItemHistory(event.newValue));
        return;
      }
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      const parsed = parsePersisted(event.newValue, new Date());
      if (parsed) commit(parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [commit, replaceReviewLog, replaceReminderHistory, replaceRestockState, replaceItemHistory]);

  // Wake snoozed items automatically.
  React.useEffect(() => {
    if (!hydrated) return;
    const wake = () => {
      const now = new Date();
      const current = stateRef.current;
      let changed = false;
      const items = current.items.map((item) => {
        if (item.status === "snoozed") {
          const until = parseIso(item.snoozedUntil);
          if (!until || until.getTime() <= now.getTime()) {
            changed = true;
            return { ...item, status: "open" as const, snoozedUntil: null };
          }
          return item;
        }
        const resumed = clearExpiredRepeatPause(item, now);
        if (resumed !== item) {
          changed = true;
          return resumed;
        }
        return item;
      });
      if (changed) commit({ ...current, items });
    };
    wake();
    const timer = setInterval(wake, 30_000);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [hydrated, commit]);

  // Reset the Sunday checklist when a new week starts while the app stays open.
  React.useEffect(() => {
    if (!hydrated) return;
    const check = () => {
      const current = stateRef.current;
      const key = weekKey(new Date());
      if (current.reset.weekKey !== key) {
        commit({ ...current, reset: { weekKey: key, done: [] } });
      }
    };
    const timer = setInterval(check, 60_000);
    return () => clearInterval(timer);
  }, [hydrated, commit]);

  const addItems = React.useCallback(
    (drafts: ItemDraft[], source: ItemSource): Item[] => {
      const now = new Date();
      const createdAt = now.toISOString();
      const cleanDrafts = normalizeDrafts(drafts);
      const created = cleanDrafts.map((draft) => buildItemFromDraft(draft, source, createdAt));
      if (created.length === 0) return [];
      const current = stateRef.current;
      commit({ ...current, items: [...created, ...current.items] });
      for (const item of created) notifyConnectorEvent("item.created", item, now);
      return created;
    },
    [commit],
  );

  const completeItem = React.useCallback(
    (id: string): CompleteResult | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target || target.status === "done") return null;
      const now = new Date();
      const outcome = finishDueReminderItem(target, now, uid());
      if (!outcome) return null;
      const items = current.items.map((item) => (item.id === id ? outcome.completed : item));
      if (outcome.next) items.push(outcome.next);
      commit({ ...current, items });
      replaceRestockState(pruneRestockState(restockStateRef.current, items, now));
      notifyConnectorEvent("item.completed", outcome.completed, now);
      return {
        title: target.title,
        spawnedId: outcome.next?.id ?? null,
        nextDate: outcome.next?.dueAt ?? outcome.next?.expiresAt ?? null,
      };
    },
    [commit, replaceRestockState],
  );

  const snoozeDueReminder = React.useCallback(
    (id: string, choice: DueReminderSnoozeAction | number = DUE_REMINDER_ACTION_SNOOZE): Item | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return null;
      const now = new Date();
      const updated = snoozeDueReminderItem(target, now, choice);
      if (!updated) return null;
      const items = current.items.map((item) => (item.id === id ? updated : item));
      commit({ ...current, items });
      notifyConnectorEvent("item.snoozed", updated, now);
      return updated;
    },
    [commit],
  );

  const undoComplete = React.useCallback(
    (id: string, spawnedId: string | null) => {
      const current = stateRef.current;
      const items = current.items
        .filter((item) => !(spawnedId && item.id === spawnedId))
        .map((item) =>
          item.id === id && item.status === "done"
            ? { ...item, status: "open" as const, completedAt: null }
            : item,
        );
      commit({ ...current, items });
    },
    [commit],
  );

  const snoozeItem = React.useCallback(
    (id: string): string | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target || target.status === "done") return null;
      const now = new Date();
      const until = addDays(startOfDay(now), 1);
      until.setHours(8, 0, 0, 0);
      const items = current.items.map((item) =>
        item.id === id
          ? { ...item, status: "snoozed" as const, snoozedUntil: until.toISOString() }
          : item,
      );
      commit({ ...current, items });
      notifyConnectorEvent("item.snoozed", { ...target, status: "snoozed", snoozedUntil: until.toISOString() }, now);
      return until.toISOString();
    },
    [commit],
  );

  const wakeItem = React.useCallback(
    (id: string) => {
      const current = stateRef.current;
      const items = current.items.map((item) =>
        item.id === id && item.status === "snoozed"
          ? { ...item, status: "open" as const, snoozedUntil: null }
          : item,
      );
      commit({ ...current, items });
    },
    [commit],
  );

  const splitItem = React.useCallback(
    (id: string): SplitResult | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target || target.status === "done" || target.effortMins <= 2) return null;
      const now = new Date();
      const previousEffort = target.effortMins;
      const reducedEffort = Math.max(2, previousEffort - 2);
      const firstStep: Item = {
        id: uid(),
        title: `Start: ${target.title}`.slice(0, 100),
        category: target.category,
        nextAction: "Open it and do just the first 2 minutes.",
        dueAt: endOfDay(now).toISOString(),
        expiresAt: null,
        amount: null,
        effortMins: 2,
        locationHint: target.locationHint,
        repeatCycle: "none",
        quantity: 1,
        status: "open",
        source: target.source,
        confidence: 1,
        createdAt: now.toISOString(),
        completedAt: null,
        snoozedUntil: null,
        unit: null,
        lowStockThreshold: null,
        estimatedValue: null,
        firstStepOf: target.id,
      };
      const items = current.items.map((item) =>
        item.id === id ? { ...item, effortMins: reducedEffort } : item,
      );
      items.push(firstStep);
      commit({ ...current, items });
      return { firstStepId: firstStep.id, previousEffort };
    },
    [commit],
  );

  const undoSplit = React.useCallback(
    (originalId: string, firstStepId: string, previousEffort: number) => {
      const current = stateRef.current;
      const items = current.items
        .filter((item) => item.id !== firstStepId)
        .map((item) => (item.id === originalId ? { ...item, effortMins: previousEffort } : item));
      commit({ ...current, items });
    },
    [commit],
  );

  const updateItem = React.useCallback(
    (id: string, input: CardEditInput): CardEditOutcome | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return null;
      const now = new Date();
      const outcome = applyCardEdit(target, input, now);
      if (!outcome.ok) return outcome;
      const items = current.items.map((item) => (item.id === id ? outcome.item : item));
      commit({ ...current, items });
      replaceRestockState(pruneRestockState(restockStateRef.current, items, now));
      return outcome;
    },
    [commit, replaceRestockState],
  );

  const restoreItem = React.useCallback(
    (previous: Item) => {
      const current = stateRef.current;
      const items = current.items.map((item) =>
        item.id === previous.id ? undoCardEdit(item, previous) : item,
      );
      commit({ ...current, items });
    },
    [commit],
  );

  const quickRepeatAction = React.useCallback(
    (id: string, action: QuickRepeatAction): QuickRepeatResult | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return null;
      const result = applyQuickRepeatAction(target, action, new Date());
      if (!result.changed) return result;
      const items = current.items.map((item) => (item.id === id ? result.item : item));
      commit({ ...current, items });
      return result;
    },
    [commit],
  );

  const changeQuickRepeatCycle = React.useCallback(
    (id: string, cycle: RepeatCycle): QuickRepeatCycleResult | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return null;
      const result = applyQuickRepeatCycle(target, cycle, new Date());
      if (!result.changed) return result;
      const items = current.items.map((item) => (item.id === id ? result.item : item));
      commit({ ...current, items });
      return result;
    },
    [commit],
  );

  const pauseQuickRepeatUntil = React.useCallback(
    (id: string, dateKey: string): QuickRepeatPauseResult | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return null;
      const result = applyPauseRepeatUntil(target, dateKey, new Date());
      if (!result.changed) return result;
      const items = current.items.map((item) => (item.id === id ? result.item : item));
      commit({ ...current, items });
      return result;
    },
    [commit],
  );

  const appendReviewLog = React.useCallback(
    (beforeItems: Item[], afterItems: Item[], snapshots: ReviewDateSnapshot[], now: Date) => {
      const entries = buildReviewMoveLogEntries(beforeItems, afterItems, snapshots, now.toISOString(), () => uid());
      if (entries.length === 0) return;
      replaceReviewLog(appendReviewMoveLogEntries(reviewLogRef.current, entries));
    },
    [replaceReviewLog],
  );

  const moveReviewToToday = React.useCallback(
    (ids: string[]): ReviewDateSnapshot[] => {
      const current = stateRef.current;
      const now = new Date();
      const outcome = moveOverdueItemsToToday(current.items, ids, now);
      if (outcome.moved.length > 0) {
        commit({ ...current, items: outcome.items });
        appendReviewLog(current.items, outcome.items, outcome.moved, now);
      }
      return outcome.moved;
    },
    [commit, appendReviewLog],
  );

  const rescheduleReview = React.useCallback(
    (ids: string[], dateKey: string): ReviewDateSnapshot[] | null => {
      const current = stateRef.current;
      const now = new Date();
      const outcome = rescheduleOverdueItemsToDateKey(current.items, ids, dateKey, now);
      if (!outcome) return null;
      if (outcome.moved.length > 0) {
        commit({ ...current, items: outcome.items });
        appendReviewLog(current.items, outcome.items, outcome.moved, now);
      }
      return outcome.moved;
    },
    [commit, appendReviewLog],
  );

  const undoReviewMoves = React.useCallback(
    (snapshots: ReviewDateSnapshot[]) => {
      const current = stateRef.current;
      const items = restoreReviewDates(current.items, snapshots);
      if (items === current.items) return;
      commit({ ...current, items });
    },
    [commit],
  );

  const clearReviewLog = React.useCallback(
    (confirmed = true) => {
      const current = reviewLogRef.current;
      const next = clearReviewMoveLog(current, confirmed);
      if (next === current) return;
      lastClearedReviewLogRef.current = current;
      replaceReviewLog(next);
    },
    [replaceReviewLog],
  );

  const undoClearReviewLog = React.useCallback(() => {
    const cleared = lastClearedReviewLogRef.current;
    if (cleared.length === 0) return;
    lastClearedReviewLogRef.current = [];
    replaceReviewLog(restoreReviewMoveLog(reviewLogRef.current, cleared));
  }, [replaceReviewLog]);

  const recordReminderEvents = React.useCallback(
    (events: ReminderHistoryEvent[]) => {
      if (events.length === 0) return;
      const current = reminderHistoryRef.current;
      const next = applyReminderHistoryEvents(current, events);
      if (next === current) return;
      replaceReminderHistory(next);
    },
    [replaceReminderHistory],
  );

  const clearReminderHistory = React.useCallback(
    (confirmed = true) => {
      const current = reminderHistoryRef.current;
      const next = clearReminderHistoryEntries(current, confirmed);
      if (next === current) return;
      lastClearedReminderHistoryRef.current = current;
      replaceReminderHistory(next);
    },
    [replaceReminderHistory],
  );

  const undoClearReminderHistory = React.useCallback(() => {
    const cleared = lastClearedReminderHistoryRef.current;
    if (cleared.length === 0) return;
    lastClearedReminderHistoryRef.current = [];
    replaceReminderHistory(restoreReminderHistory(reminderHistoryRef.current, cleared));
  }, [replaceReminderHistory]);

  const buyRestock = React.useCallback(
    (itemId: string, newExpiry: string, quantity?: number): RestockPurchase | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === itemId);
      if (!target) return null;
      const now = new Date();
      const purchase = buildRestockPurchase(target, now, uid(), newExpiry, quantity);
      if (!purchase) return null;
      replaceRestockState(addRestockPurchase(restockStateRef.current, purchase));
      return purchase;
    },
    [replaceRestockState],
  );

  const laterRestock = React.useCallback(
    (itemId: string): string | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === itemId);
      if (!target || target.category !== "Food" || target.status === "done") return null;
      const now = new Date();
      const next = hideRestockCard(restockStateRef.current, itemId, now);
      replaceRestockState(next);
      return next.hiddenUntil[itemId] ?? null;
    },
    [replaceRestockState],
  );

  const removeRestockPurchase = React.useCallback(
    (purchaseId: string) => {
      const current = restockStateRef.current;
      const next = removeRestockPurchaseEntry(current, purchaseId);
      if (next === current) return;
      replaceRestockState(next);
    },
    [replaceRestockState],
  );

  const editRestockPurchase = React.useCallback(
    (purchaseId: string, input: RestockPurchaseEdit): boolean => {
      const current = restockStateRef.current;
      const next = applyRestockPurchaseEdit(current, purchaseId, input, new Date());
      if (next === current) return false;
      replaceRestockState(next);
      return true;
    },
    [replaceRestockState],
  );

  const completeRestockPurchase = React.useCallback(
    (purchaseId: string): RestockCompleted | null => {
      const current = stateRef.current;
      const now = new Date();
      const outcome = applyRestockCompletion(restockStateRef.current, purchaseId, current.items, now);
      if (!outcome.completion) {
        if (outcome.state !== restockStateRef.current) replaceRestockState(outcome.state);
        return null;
      }
      const { purchase, before, after } = outcome.completion;
      const items = current.items.map((item) => (item.id === after.id ? after : item));
      commit({ ...current, items });
      replaceRestockState(pruneRestockState(outcome.state, items, now));
      const entry = buildRestockHistoryEntry(before, after, purchase, now.toISOString(), uid());
      replaceItemHistory(recordItemHistory(itemHistoryRef.current, entry));
      return {
        purchase,
        title: after.title,
        unit: after.unit ?? null,
        quantityAdded: purchase.quantity,
        quantityBefore: before.quantity,
        quantityAfter: after.quantity,
        expiresAt: after.expiresAt ?? null,
        previousExpiresAt: before.expiresAt ?? null,
        historyEntryId: entry.id,
      };
    },
    [commit, replaceItemHistory, replaceRestockState],
  );

  const undoRestockCompletion = React.useCallback(
    (completed: RestockCompleted): boolean => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === completed.purchase.itemId);
      if (!target) return false;
      if (
        target.quantity !== completed.quantityAfter ||
        (target.expiresAt ?? null) !== completed.expiresAt
      ) {
        return false;
      }
      const now = new Date();
      const restored: Item = {
        ...target,
        quantity: completed.quantityBefore,
        expiresAt: completed.previousExpiresAt,
      };
      const items = current.items.map((item) => (item.id === target.id ? restored : item));
      commit({ ...current, items });
      replaceRestockState(
        pruneRestockState(
          addRestockPurchase(restockStateRef.current, completed.purchase),
          items,
          now,
        ),
      );
      replaceItemHistory(removeItemHistoryEntry(itemHistoryRef.current, completed.historyEntryId));
      return true;
    },
    [commit, replaceItemHistory, replaceRestockState],
  );

  const adjustQuantity = React.useCallback(
    (id: string, delta: number) => {
      const current = stateRef.current;
      const items = current.items.map((item) =>
        item.id === id
          ? { ...item, quantity: Math.min(999, Math.max(0, Math.round((item.quantity + delta) * 100) / 100)) }
          : item,
      );
      commit({ ...current, items });
      replaceRestockState(pruneRestockState(restockStateRef.current, items, new Date()));
    },
    [commit, replaceRestockState],
  );

  const toggleResetStep = React.useCallback(
    (stepId: string) => {
      const current = stateRef.current;
      const key = weekKey(new Date());
      const base = current.reset.weekKey === key ? current.reset.done : [];
      const done = base.includes(stepId) ? base.filter((entry) => entry !== stepId) : [...base, stepId];
      commit({ ...current, reset: { weekKey: key, done } });
    },
    [commit],
  );

  const clearLocalLogs = React.useCallback(() => {
    lastClearedReviewLogRef.current = [];
    replaceReviewLog([]);
    lastClearedReminderHistoryRef.current = [];
    replaceReminderHistory([]);
    replaceRestockState(emptyRestockState());
    replaceItemHistory([]);
  }, [replaceReviewLog, replaceReminderHistory, replaceRestockState, replaceItemHistory]);

  const loadDemo = React.useCallback((): number => {
    const now = new Date();
    const items = createSeedItems(now);
    commit({ items, reset: emptyReset(now) });
    clearLocalLogs();
    return items.length;
  }, [commit, clearLocalLogs]);

  const resetAll = React.useCallback(() => {
    const now = new Date();
    commit({ items: [], reset: emptyReset(now) });
    clearLocalLogs();
  }, [commit, clearLocalLogs]);

  const exportBackup = React.useCallback((): string => {
    const now = new Date();
    const current = stateRef.current;
    const reset = current.reset.weekKey === weekKey(now) ? current.reset : emptyReset(now);
    const focusHistory = parseFocusLog(readStorageValue(FOCUS_LOG_STORAGE_KEY));
    const savedSearches = parseSavedSearches(readStorageValue(SAVED_SEARCHES_STORAGE_KEY));
    return serializeBackup({ items: current.items, reset }, now, { focusHistory, savedSearches });
  }, []);

  const importBackup = React.useCallback(
    (raw: string): number | null => {
      const parsed = parseBackup(raw, new Date());
      if (!parsed) return null;
      commit({ items: parsed.items, reset: parsed.reset });
      clearLocalLogs();
      // Older version 1 backups have no focus history or saved searches. Keep the
      // local copies in that case instead of wiping them.
      if (parsed.focusHistory !== null) {
        restoreStorageValue(FOCUS_LOG_STORAGE_KEY, serializeFocusLog(parsed.focusHistory));
      }
      if (parsed.savedSearches !== null) {
        restoreStorageValue(SAVED_SEARCHES_STORAGE_KEY, serializeSavedSearches(parsed.savedSearches));
      }
      return parsed.items.length;
    },
    [commit, clearLocalLogs],
  );

  const value = React.useMemo<AppContextValue>(
    () => ({
      items: state.items,
      reset: state.reset,
      hydrated,
      addItems,
      completeItem,
      undoComplete,
      snoozeDueReminder,
      snoozeItem,
      wakeItem,
      splitItem,
      undoSplit,
      updateItem,
      restoreItem,
      quickRepeatAction,
      changeQuickRepeatCycle,
      pauseQuickRepeatUntil,
      moveReviewToToday,
      rescheduleReview,
      undoReviewMoves,
      reviewLog,
      clearReviewLog,
      undoClearReviewLog,
      reminderHistory,
      recordReminderEvents,
      clearReminderHistory,
      undoClearReminderHistory,
      restockState,
      itemHistory,
      buyRestock,
      laterRestock,
      removeRestockPurchase,
      editRestockPurchase,
      completeRestockPurchase,
      undoRestockCompletion,
      adjustQuantity,
      toggleResetStep,
      loadDemo,
      resetAll,
      exportBackup,
      importBackup,
    }),
    [
      state.items,
      state.reset,
      hydrated,
      addItems,
      completeItem,
      undoComplete,
      snoozeDueReminder,
      snoozeItem,
      wakeItem,
      splitItem,
      undoSplit,
      updateItem,
      restoreItem,
      quickRepeatAction,
      changeQuickRepeatCycle,
      pauseQuickRepeatUntil,
      moveReviewToToday,
      rescheduleReview,
      undoReviewMoves,
      reviewLog,
      clearReviewLog,
      undoClearReviewLog,
      reminderHistory,
      recordReminderEvents,
      clearReminderHistory,
      undoClearReminderHistory,
      restockState,
      itemHistory,
      buyRestock,
      laterRestock,
      removeRestockPurchase,
      editRestockPurchase,
      completeRestockPurchase,
      undoRestockCompletion,
      adjustQuantity,
      toggleResetStep,
      loadDemo,
      resetAll,
      exportBackup,
      importBackup,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

// Re-exported for tests and views that need the same repeat math.
export { nextRepeatDate };
