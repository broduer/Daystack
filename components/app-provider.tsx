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
  type ShoppingItem,
} from "@/lib/pantry";
import {
  ITEM_HISTORY_STORAGE_KEY,
  buildItemHistoryEntriesForEdit,
  buildPantryHistoryEntry,
  buildRestockHistoryEntry,
  parseItemHistory,
  recordItemHistory,
  removeItemHistoryEntry,
  resolveImportedItemHistory,
  serializeItemHistory,
  type ItemHistoryEntry,
} from "@/lib/item-history";
import {
  SHOPPING_STATE_STORAGE_KEY,
  addShoppingQuantityToItem,
  buildPantryOffer,
  clearShoppingNotFound as applyClearShoppingNotFound,
  dismissShoppingOffer as applyDismissShoppingOffer,
  emptyShoppingState,
  keepShoppingGotAfterPantryAdd,
  markShoppingGot as applyShoppingGot,
  markShoppingNotFound as applyShoppingNotFound,
  moveShoppingToNextWeek as applyMoveShoppingToNextWeek,
  parseShoppingState,
  serializeShoppingState,
  undoShoppingChange as applyShoppingUndo,
  type ShoppingState,
  type ShoppingUndoToken,
} from "@/lib/shopping";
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
  /** The item history row added when a Food item was marked Used. */
  historyEntryId: string | null;
  /** The Added row for a spawned repeating Food item. */
  spawnedHistoryEntryId: string | null;
}

export interface SplitResult {
  firstStepId: string;
  previousEffort: number;
  /** The Added row when a Food split creates a new first-step card. */
  historyEntryId: string | null;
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

export interface PantryAddResult {
  itemId: string;
  title: string;
  unit: string | null;
  quantityAdded: number;
  quantityBefore: number;
  quantityAfter: number;
  historyEntryId: string;
}

interface AppContextValue {
  items: Item[];
  reset: ResetState;
  hydrated: boolean;
  addItems: (drafts: ItemDraft[], source: ItemSource) => Item[];
  completeItem: (id: string) => CompleteResult | null;
  undoComplete: (
    id: string,
    spawnedId: string | null,
    historyEntryId?: string | null,
    spawnedHistoryEntryId?: string | null,
  ) => void;
  snoozeDueReminder: (id: string, choice?: DueReminderSnoozeAction | number) => Item | null;
  snoozeItem: (id: string) => string | null;
  wakeItem: (id: string) => void;
  splitItem: (id: string) => SplitResult | null;
  undoSplit: (originalId: string, firstStepId: string, previousEffort: number, historyEntryId?: string | null) => void;
  updateItem: (id: string, input: CardEditInput) => CardEditOutcome | null;
  restoreItem: (previous: Item, historyEntryIds?: string[]) => void;
  /** Removes a card; a Food item leaves one Deleted row in item history. */
  deleteItem: (id: string) => boolean;
  quickRepeatAction: (id: string, action: QuickRepeatAction) => QuickRepeatResult | null;
  changeQuickRepeatCycle: (
    id: string,
    cycle: RepeatCycle,
  ) => (QuickRepeatCycleResult & { historyEntryIds: string[] }) | null;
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
  shoppingState: ShoppingState;
  /** Got it on a normal shopping row: removes it and returns Undo state. */
  gotShoppingItem: (entry: ShoppingItem) => ShoppingUndoToken | null;
  /** Not found on a normal shopping row: keeps and marks it, with Undo state. */
  markShoppingNotFound: (entry: ShoppingItem) => ShoppingUndoToken | null;
  /** Clears a Not found mark; returns Undo state. */
  clearShoppingNotFound: (entry: ShoppingItem) => ShoppingUndoToken | null;
  /** Moves a row to next week: hides it for 7 days and returns Undo state. */
  moveShoppingToNextWeek: (entry: ShoppingItem) => { undo: ShoppingUndoToken; until: string } | null;
  undoShoppingChange: (token: ShoppingUndoToken) => void;
  /** Adds the bought row amount to its matching Pantry item. */
  addShoppingItemToPantry: (entry: ShoppingItem) => PantryAddResult | null;
  /** Not now on a Pantry add offer; keeps the row hidden and clears the offer. */
  dismissShoppingOffer: (entry: ShoppingItem) => boolean;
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
  const [shoppingState, setShoppingState] = React.useState<ShoppingState>(emptyShoppingState);
  const stateRef = React.useRef<PersistedState>(state);
  const reviewLogRef = React.useRef<ReviewMoveLogEntry[]>([]);
  const lastClearedReviewLogRef = React.useRef<ReviewMoveLogEntry[]>([]);
  const reminderHistoryRef = React.useRef<ReminderHistoryEntry[]>([]);
  const lastClearedReminderHistoryRef = React.useRef<ReminderHistoryEntry[]>([]);
  const restockStateRef = React.useRef<RestockState>(emptyRestockState());
  const itemHistoryRef = React.useRef<ItemHistoryEntry[]>([]);
  const shoppingStateRef = React.useRef<ShoppingState>(emptyShoppingState());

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

  const replaceShoppingState = React.useCallback((next: ShoppingState) => {
    shoppingStateRef.current = next;
    setShoppingState(next);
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
    let loadedShopping: ShoppingState = emptyShoppingState();
    try {
      loadedShopping = parseShoppingState(window.localStorage.getItem(SHOPPING_STATE_STORAGE_KEY));
    } catch {
      loadedShopping = emptyShoppingState();
    }
    replaceShoppingState(loadedShopping);
    setHydrated(true);
  }, [replaceReviewLog, replaceReminderHistory, replaceRestockState, replaceItemHistory, replaceShoppingState]);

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

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(SHOPPING_STATE_STORAGE_KEY, serializeShoppingState(shoppingState));
    } catch (error) {
      console.warn("[daystack] Could not save shopping list marks.", error);
    }
  }, [shoppingState, hydrated]);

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
      if (event.key === SHOPPING_STATE_STORAGE_KEY) {
        replaceShoppingState(parseShoppingState(event.newValue));
        return;
      }
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      const parsed = parsePersisted(event.newValue, new Date());
      if (parsed) commit(parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [commit, replaceReviewLog, replaceReminderHistory, replaceRestockState, replaceItemHistory, replaceShoppingState]);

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
      const historyEntries = created
        .filter((item) => item.category === "Food")
        .map((item) => buildPantryHistoryEntry("added", null, item, createdAt, uid()));
      if (historyEntries.length > 0) {
        replaceItemHistory(recordItemHistory(itemHistoryRef.current, historyEntries));
      }
      for (const item of created) notifyConnectorEvent("item.created", item, now);
      return created;
    },
    [commit, replaceItemHistory],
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
      const historyEntries: ItemHistoryEntry[] = [];
      let usedHistoryId: string | null = null;
      let spawnedHistoryId: string | null = null;
      if (target.category === "Food") {
        const usedEntry = buildPantryHistoryEntry(
          "used",
          target,
          outcome.completed,
          now.toISOString(),
          uid(),
        );
        historyEntries.push(usedEntry);
        usedHistoryId = usedEntry.id;
      }
      if (outcome.next && outcome.next.category === "Food") {
        const addedEntry = buildPantryHistoryEntry(
          "added",
          null,
          outcome.next,
          now.toISOString(),
          uid(),
        );
        historyEntries.push(addedEntry);
        spawnedHistoryId = addedEntry.id;
      }
      if (historyEntries.length > 0) {
        replaceItemHistory(recordItemHistory(itemHistoryRef.current, historyEntries));
      }
      notifyConnectorEvent("item.completed", outcome.completed, now);
      return {
        title: target.title,
        spawnedId: outcome.next?.id ?? null,
        nextDate: outcome.next?.dueAt ?? outcome.next?.expiresAt ?? null,
        historyEntryId: usedHistoryId,
        spawnedHistoryEntryId: spawnedHistoryId,
      };
    },
    [commit, replaceItemHistory, replaceRestockState],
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
    (
      id: string,
      spawnedId: string | null,
      historyEntryId?: string | null,
      spawnedHistoryEntryId?: string | null,
    ) => {
      const current = stateRef.current;
      const items = current.items
        .filter((item) => !(spawnedId && item.id === spawnedId))
        .map((item) =>
          item.id === id && item.status === "done"
            ? { ...item, status: "open" as const, completedAt: null }
            : item,
        );
      commit({ ...current, items });
      let nextHistory = itemHistoryRef.current;
      if (historyEntryId) nextHistory = removeItemHistoryEntry(nextHistory, historyEntryId);
      if (spawnedHistoryEntryId) nextHistory = removeItemHistoryEntry(nextHistory, spawnedHistoryEntryId);
      if (nextHistory !== itemHistoryRef.current) replaceItemHistory(nextHistory);
    },
    [commit, replaceItemHistory],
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
      const historyEntry =
        firstStep.category === "Food"
          ? buildPantryHistoryEntry("added", null, firstStep, now.toISOString(), uid())
          : null;
      if (historyEntry) {
        replaceItemHistory(recordItemHistory(itemHistoryRef.current, historyEntry));
      }
      return { firstStepId: firstStep.id, previousEffort, historyEntryId: historyEntry?.id ?? null };
    },
    [commit, replaceItemHistory],
  );

  const undoSplit = React.useCallback(
    (
      originalId: string,
      firstStepId: string,
      previousEffort: number,
      historyEntryId?: string | null,
    ) => {
      const current = stateRef.current;
      const items = current.items
        .filter((item) => item.id !== firstStepId)
        .map((item) => (item.id === originalId ? { ...item, effortMins: previousEffort } : item));
      commit({ ...current, items });
      if (historyEntryId) {
        const nextHistory = removeItemHistoryEntry(itemHistoryRef.current, historyEntryId);
        if (nextHistory !== itemHistoryRef.current) replaceItemHistory(nextHistory);
      }
    },
    [commit, replaceItemHistory],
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
      const historyEntries = buildItemHistoryEntriesForEdit(
        target,
        outcome.item,
        now.toISOString(),
        () => uid(),
      );
      if (historyEntries.length > 0) {
        replaceItemHistory(recordItemHistory(itemHistoryRef.current, historyEntries));
      }
      return { ...outcome, historyEntryIds: historyEntries.map((entry) => entry.id) };
    },
    [commit, replaceItemHistory, replaceRestockState],
  );

  const restoreItem = React.useCallback(
    (previous: Item, historyEntryIds: string[] = []) => {
      const current = stateRef.current;
      const items = current.items.map((item) =>
        item.id === previous.id ? undoCardEdit(item, previous) : item,
      );
      commit({ ...current, items });
      replaceRestockState(pruneRestockState(restockStateRef.current, items, new Date()));
      let nextHistory = itemHistoryRef.current;
      for (const entryId of historyEntryIds) {
        nextHistory = removeItemHistoryEntry(nextHistory, entryId);
      }
      if (nextHistory !== itemHistoryRef.current) replaceItemHistory(nextHistory);
    },
    [commit, replaceItemHistory, replaceRestockState],
  );

  const quickRepeatAction = React.useCallback(
    (id: string, action: QuickRepeatAction): QuickRepeatResult | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return null;
      const now = new Date();
      const result = applyQuickRepeatAction(target, action, now);
      if (!result.changed) return result;
      const items = current.items.map((item) => (item.id === id ? result.item : item));
      commit({ ...current, items });
      const historyEntries =
        target.category === "Food"
          ? buildItemHistoryEntriesForEdit(target, result.item, now.toISOString(), () => uid())
          : [];
      if (historyEntries.length > 0) {
        replaceItemHistory(recordItemHistory(itemHistoryRef.current, historyEntries));
      }
      return result;
    },
    [commit, replaceItemHistory],
  );

  const changeQuickRepeatCycle = React.useCallback(
    (id: string, cycle: RepeatCycle): (QuickRepeatCycleResult & { historyEntryIds: string[] }) | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return null;
      const now = new Date();
      const result = applyQuickRepeatCycle(target, cycle, now);
      if (!result.changed) return { ...result, historyEntryIds: [] };
      const items = current.items.map((item) => (item.id === id ? result.item : item));
      commit({ ...current, items });
      const historyEntries =
        target.category === "Food"
          ? buildItemHistoryEntriesForEdit(target, result.item, now.toISOString(), () => uid())
          : [];
      if (historyEntries.length > 0) {
        replaceItemHistory(recordItemHistory(itemHistoryRef.current, historyEntries));
      }
      return { ...result, historyEntryIds: historyEntries.map((entry) => entry.id) };
    },
    [commit, replaceItemHistory],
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

  const gotShoppingItem = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      if (entry.group === "restock") return null;
      const current = stateRef.current;
      const item = current.items.find((candidate) => candidate.id === entry.key);
      if (!item) return null;
      const change = applyShoppingGot(shoppingStateRef.current, item, new Date());
      if (!change.undo) return null;
      replaceShoppingState(change.state);
      return change.undo;
    },
    [replaceShoppingState],
  );

  const markShoppingNotFound = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      if (entry.group === "restock") return null;
      const current = stateRef.current;
      const item = current.items.find((candidate) => candidate.id === entry.key);
      if (!item) return null;
      const change = applyShoppingNotFound(shoppingStateRef.current, item, new Date());
      if (!change.undo) return null;
      replaceShoppingState(change.state);
      return change.undo;
    },
    [replaceShoppingState],
  );

  const clearShoppingNotFound = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      if (entry.group === "restock") return null;
      const change = applyClearShoppingNotFound(shoppingStateRef.current, { id: entry.key });
      if (!change.undo) return null;
      replaceShoppingState(change.state);
      return change.undo;
    },
    [replaceShoppingState],
  );

  const moveShoppingToNextWeek = React.useCallback(
    (entry: ShoppingItem): { undo: ShoppingUndoToken; until: string } | null => {
      if (entry.group === "restock") return null;
      const current = stateRef.current;
      const item = current.items.find((candidate) => candidate.id === entry.key);
      if (!item) return null;
      const change = applyMoveShoppingToNextWeek(shoppingStateRef.current, item, new Date());
      if (!change.undo || !change.until) return null;
      replaceShoppingState(change.state);
      return { undo: change.undo, until: change.until };
    },
    [replaceShoppingState],
  );

  const undoShoppingChange = React.useCallback(
    (token: ShoppingUndoToken) => {
      const next = applyShoppingUndo(shoppingStateRef.current, token);
      if (next !== shoppingStateRef.current) replaceShoppingState(next);
    },
    [replaceShoppingState],
  );

  const addShoppingItemToPantry = React.useCallback(
    (entry: ShoppingItem): PantryAddResult | null => {
      if (entry.group === "restock") return null;
      const current = stateRef.current;
      const target = current.items.find((candidate) => candidate.id === entry.key);
      if (!target) return null;
      const now = new Date();
      const offer = buildPantryOffer(entry, current.items, now);
      if (!offer) return null;
      const after = addShoppingQuantityToItem(target, offer.quantity);
      if (!after || after.quantity === target.quantity) return null;
      const items = current.items.map((item) => (item.id === target.id ? after : item));
      commit({ ...current, items });
      replaceRestockState(pruneRestockState(restockStateRef.current, items, now));
      const historyEntry = buildPantryHistoryEntry("stock-edit", target, after, now.toISOString(), uid());
      replaceItemHistory(recordItemHistory(itemHistoryRef.current, historyEntry));
      const nextShopping = keepShoppingGotAfterPantryAdd(shoppingStateRef.current, target, after, now);
      if (nextShopping !== shoppingStateRef.current) replaceShoppingState(nextShopping);
      return {
        itemId: target.id,
        title: after.title,
        unit: after.unit ?? null,
        quantityAdded: offer.quantity,
        quantityBefore: target.quantity,
        quantityAfter: after.quantity,
        historyEntryId: historyEntry.id,
      };
    },
    [commit, replaceItemHistory, replaceRestockState, replaceShoppingState],
  );

  const dismissShoppingOffer = React.useCallback(
    (entry: ShoppingItem): boolean => {
      if (entry.group === "restock") return false;
      const current = stateRef.current;
      const item = current.items.find((candidate) => candidate.id === entry.key);
      if (!item) return false;
      const next = applyDismissShoppingOffer(shoppingStateRef.current, item, new Date());
      if (next === shoppingStateRef.current) return false;
      replaceShoppingState(next);
      return true;
    },
    [replaceShoppingState],
  );

  const adjustQuantity = React.useCallback(
    (id: string, delta: number) => {
      const current = stateRef.current;
      const now = new Date();
      const target = current.items.find((item) => item.id === id);
      const after: Item | null = target
        ? {
            ...target,
            quantity: Math.min(999, Math.max(0, Math.round((target.quantity + delta) * 100) / 100)),
          }
        : null;
      const items = current.items.map((item) => (item.id === id && after ? after : item));
      commit({ ...current, items });
      replaceRestockState(pruneRestockState(restockStateRef.current, items, now));
      if (target && after && target.category === "Food" && target.quantity !== after.quantity) {
        const entry = buildPantryHistoryEntry("stock-edit", target, after, now.toISOString(), uid());
        replaceItemHistory(recordItemHistory(itemHistoryRef.current, entry));
      }
    },
    [commit, replaceItemHistory, replaceRestockState],
  );

  const deleteItem = React.useCallback(
    (id: string): boolean => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return false;
      const now = new Date();
      const items = current.items.filter((item) => item.id !== id);
      commit({ ...current, items });
      replaceRestockState(pruneRestockState(restockStateRef.current, items, now));
      if (target.category === "Food") {
        const entry = buildPantryHistoryEntry("deleted", target, null, now.toISOString(), uid());
        replaceItemHistory(recordItemHistory(itemHistoryRef.current, entry));
      }
      return true;
    },
    [commit, replaceItemHistory, replaceRestockState],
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

  const clearLocalLogs = React.useCallback((options?: { keepItemHistory?: boolean }) => {
    lastClearedReviewLogRef.current = [];
    replaceReviewLog([]);
    lastClearedReminderHistoryRef.current = [];
    replaceReminderHistory([]);
    replaceRestockState(emptyRestockState());
    replaceShoppingState(emptyShoppingState());
    if (!options?.keepItemHistory) replaceItemHistory([]);
  }, [replaceReviewLog, replaceReminderHistory, replaceRestockState, replaceShoppingState, replaceItemHistory]);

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
    return serializeBackup({ items: current.items, reset }, now, {
      focusHistory,
      savedSearches,
      itemHistory: itemHistoryRef.current,
    });
  }, []);

  const importBackup = React.useCallback(
    (raw: string): number | null => {
      const parsed = parseBackup(raw, new Date());
      if (!parsed) return null;
      const localHistory = itemHistoryRef.current;
      commit({ items: parsed.items, reset: parsed.reset });
      clearLocalLogs({ keepItemHistory: true });
      // Backups with item history replace the local log. Older files keep the
      // local copy, the same way they keep missing focus history and searches.
      replaceItemHistory(resolveImportedItemHistory(parsed.itemHistory, localHistory));
      // Older backups have no focus history or saved searches. Keep the
      // local copies in that case instead of wiping them.
      if (parsed.focusHistory !== null) {
        restoreStorageValue(FOCUS_LOG_STORAGE_KEY, serializeFocusLog(parsed.focusHistory));
      }
      if (parsed.savedSearches !== null) {
        restoreStorageValue(SAVED_SEARCHES_STORAGE_KEY, serializeSavedSearches(parsed.savedSearches));
      }
      return parsed.items.length;
    },
    [commit, clearLocalLogs, replaceItemHistory],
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
      deleteItem,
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
      shoppingState,
      gotShoppingItem,
      markShoppingNotFound,
      clearShoppingNotFound,
      moveShoppingToNextWeek,
      undoShoppingChange,
      addShoppingItemToPantry,
      dismissShoppingOffer,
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
      deleteItem,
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
      shoppingState,
      gotShoppingItem,
      markShoppingNotFound,
      clearShoppingNotFound,
      moveShoppingToNextWeek,
      undoShoppingChange,
      addShoppingItemToPantry,
      dismissShoppingOffer,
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
