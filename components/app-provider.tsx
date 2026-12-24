"use client";

import * as React from "react";
import type { Item, ItemDraft, ItemSource, RepeatCycle } from "@/lib/types";
import {
  STORAGE_KEY,
  emptyReset,
  parseBackup,
  parsePersisted,
  resolveImportedPantryState,
  serializeBackup,
  serializePersisted,
  type PersistedState,
  type ResetState,
} from "@/lib/storage";
import { addDays, parseIso, startOfDay, weekKey } from "@/lib/dates";
import { nextRepeatDate } from "@/lib/repeat";
import {
  DUE_REMINDER_ACTION_SNOOZE,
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
  emptyRestockState,
  parseRestockState,
  serializeRestockState,
  type RestockPurchase,
  type RestockPurchaseEdit,
  type RestockState,
  type ShoppingItem,
} from "@/lib/pantry";
import {
  ITEM_HISTORY_STORAGE_KEY,
  parseItemHistory,
  serializeItemHistory,
  type ItemHistoryEntry,
} from "@/lib/item-history";
import {
  SHOPPING_STATE_STORAGE_KEY,
  emptyShoppingState,
  parseShoppingState,
  serializeShoppingState,
  type ShoppingState,
  type ShoppingUndoToken,
} from "@/lib/shopping";
import {
  addPantryShoppingItem,
  adjustPantryQuantity,
  buyPantryRestock,
  changePantryQuickRepeatCycle,
  clearPantryShoppingNotFound,
  completePantryItem,
  completePantryRestock,
  completeShoppingTrip as applyShoppingTrip,
  deletePantryItem,
  dismissPantryShoppingOffer,
  editPantryRestock,
  gotPantryShoppingRow,
  laterPantryRestock,
  markPantryShoppingNotFound,
  movePantryShoppingToNextWeek,
  pausePantryQuickRepeat,
  quickRepeatPantryItem,
  removePantryRestock,
  recordAddedFoodHistory,
  restorePantryItem,
  splitPantryItem,
  undoCompletePantryItem,
  undoPantryRestock,
  undoPantryShoppingChange,
  undoShoppingTrip as applyUndoTrip,
  undoSplitPantryItem,
  updatePantryItem,
  type CompleteResult,
  type PantryAddResult,
  type PantryDataState,
  type RestockCompleted,
  type ShoppingTripCompleted,
  type ShoppingTripEntryInput,
  type ShoppingTripUndoToken,
  type SplitResult,
} from "@/lib/pantry-actions";
import { normalizeDrafts } from "@/lib/parser";
import { createSeedItems } from "@/lib/seed";
import { notifyConnectorEvent } from "@/lib/connectors";
import { uid } from "@/lib/utils";
import type { CardEditInput, CardEditOutcome } from "@/lib/card-edit";
import { FOCUS_LOG_STORAGE_KEY, parseFocusLog, serializeFocusLog } from "@/lib/focus-log";
import { SAVED_SEARCHES_STORAGE_KEY, parseSavedSearches, serializeSavedSearches } from "@/lib/saved-searches";
import {
  moveOverdueItemsToToday,
  rescheduleOverdueItemsToDateKey,
  restoreReviewDates,
  type ReviewDateSnapshot,
} from "@/lib/week-review";
import {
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

export type { CompleteResult, SplitResult, RestockCompleted, PantryAddResult } from "@/lib/pantry-actions";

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
  /** Shopping trip: adds ticked rows at once and returns one Undo token. */
  completeShoppingTrip: (entries: ShoppingTripEntryInput[]) => ShoppingTripCompleted | null;
  /** Restores every row and stock value from one shopping trip. */
  undoShoppingTrip: (token: ShoppingTripUndoToken) => boolean;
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

  const readPantryData = React.useCallback(
    (): PantryDataState => ({
      items: stateRef.current.items,
      restockState: restockStateRef.current,
      itemHistory: itemHistoryRef.current,
      shoppingState: shoppingStateRef.current,
    }),
    [],
  );

  const applyPantryData = React.useCallback(
    (next: PantryDataState) => {
      const current = stateRef.current;
      if (next.items !== current.items) commit({ ...current, items: next.items });
      if (next.restockState !== restockStateRef.current) replaceRestockState(next.restockState);
      if (next.itemHistory !== itemHistoryRef.current) replaceItemHistory(next.itemHistory);
      if (next.shoppingState !== shoppingStateRef.current) replaceShoppingState(next.shoppingState);
    },
    [commit, replaceItemHistory, replaceRestockState, replaceShoppingState],
  );

  const addItems = React.useCallback(
    (drafts: ItemDraft[], source: ItemSource): Item[] => {
      const now = new Date();
      const createdAt = now.toISOString();
      const cleanDrafts = normalizeDrafts(drafts);
      const created = cleanDrafts.map((draft) => buildItemFromDraft(draft, source, createdAt));
      if (created.length === 0) return [];
      const current = stateRef.current;
      commit({ ...current, items: [...created, ...current.items] });
      const nextHistory = recordAddedFoodHistory(itemHistoryRef.current, created, now, uid);
      if (nextHistory !== itemHistoryRef.current) replaceItemHistory(nextHistory);
      for (const item of created) notifyConnectorEvent("item.created", item, now);
      return created;
    },
    [commit, replaceItemHistory],
  );

  const completeItem = React.useCallback(
    (id: string): CompleteResult | null => {
      const now = new Date();
      const outcome = completePantryItem(readPantryData(), id, now, uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      notifyConnectorEvent("item.completed", outcome.result.completedItem, now);
      return {
        title: outcome.result.title,
        spawnedId: outcome.result.spawnedId,
        nextDate: outcome.result.nextDate,
        historyEntryId: outcome.result.historyEntryId,
        spawnedHistoryEntryId: outcome.result.spawnedHistoryEntryId,
      };
    },
    [applyPantryData, readPantryData],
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
      applyPantryData(
        undoCompletePantryItem(
          readPantryData(),
          id,
          spawnedId,
          historyEntryId,
          spawnedHistoryEntryId,
        ),
      );
    },
    [applyPantryData, readPantryData],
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
      const outcome = splitPantryItem(readPantryData(), id, new Date(), uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      return outcome.result;
    },
    [applyPantryData, readPantryData],
  );

  const undoSplit = React.useCallback(
    (
      originalId: string,
      firstStepId: string,
      previousEffort: number,
      historyEntryId?: string | null,
    ) => {
      applyPantryData(
        undoSplitPantryItem(
          readPantryData(),
          originalId,
          firstStepId,
          previousEffort,
          historyEntryId,
        ),
      );
    },
    [applyPantryData, readPantryData],
  );

  const updateItem = React.useCallback(
    (id: string, input: CardEditInput): CardEditOutcome | null => {
      const outcome = updatePantryItem(readPantryData(), id, input, new Date(), uid);
      if (!outcome.outcome) return null;
      if (outcome.outcome.ok) applyPantryData(outcome.data);
      return outcome.outcome;
    },
    [applyPantryData, readPantryData],
  );

  const restoreItem = React.useCallback(
    (previous: Item, historyEntryIds: string[] = []) => {
      applyPantryData(restorePantryItem(readPantryData(), previous, historyEntryIds, new Date()));
    },
    [applyPantryData, readPantryData],
  );

  const quickRepeatAction = React.useCallback(
    (id: string, action: QuickRepeatAction): QuickRepeatResult | null => {
      const outcome = quickRepeatPantryItem(readPantryData(), id, action, new Date(), uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      return outcome.result;
    },
    [applyPantryData, readPantryData],
  );

  const changeQuickRepeatCycle = React.useCallback(
    (id: string, cycle: RepeatCycle): (QuickRepeatCycleResult & { historyEntryIds: string[] }) | null => {
      const outcome = changePantryQuickRepeatCycle(readPantryData(), id, cycle, new Date(), uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      return outcome.result;
    },
    [applyPantryData, readPantryData],
  );

  const pauseQuickRepeatUntil = React.useCallback(
    (id: string, dateKey: string): QuickRepeatPauseResult | null => {
      const outcome = pausePantryQuickRepeat(readPantryData(), id, dateKey, new Date());
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      return outcome.result;
    },
    [applyPantryData, readPantryData],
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
      const outcome = buyPantryRestock(readPantryData(), itemId, newExpiry, quantity, new Date(), uid);
      if (!outcome.purchase) return null;
      applyPantryData(outcome.data);
      return outcome.purchase;
    },
    [applyPantryData, readPantryData],
  );

  const laterRestock = React.useCallback(
    (itemId: string): string | null => {
      const outcome = laterPantryRestock(readPantryData(), itemId, new Date());
      if (!outcome.until) return null;
      applyPantryData(outcome.data);
      return outcome.until;
    },
    [applyPantryData, readPantryData],
  );

  const removeRestockPurchase = React.useCallback(
    (purchaseId: string) => {
      applyPantryData(removePantryRestock(readPantryData(), purchaseId));
    },
    [applyPantryData, readPantryData],
  );

  const editRestockPurchase = React.useCallback(
    (purchaseId: string, input: RestockPurchaseEdit): boolean => {
      const outcome = editPantryRestock(readPantryData(), purchaseId, input, new Date());
      if (!outcome.saved) return false;
      applyPantryData(outcome.data);
      return true;
    },
    [applyPantryData, readPantryData],
  );

  const completeRestockPurchase = React.useCallback(
    (purchaseId: string): RestockCompleted | null => {
      const outcome = completePantryRestock(readPantryData(), purchaseId, new Date(), uid);
      applyPantryData(outcome.data);
      return outcome.completed;
    },
    [applyPantryData, readPantryData],
  );

  const undoRestockCompletion = React.useCallback(
    (completed: RestockCompleted): boolean => {
      const outcome = undoPantryRestock(readPantryData(), completed, new Date());
      if (outcome.restored) applyPantryData(outcome.data);
      return outcome.restored;
    },
    [applyPantryData, readPantryData],
  );

  const gotShoppingItem = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      const outcome = gotPantryShoppingRow(readPantryData(), entry, new Date());
      if (!outcome.undo) return null;
      applyPantryData(outcome.data);
      return outcome.undo;
    },
    [applyPantryData, readPantryData],
  );

  const markShoppingNotFound = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      const outcome = markPantryShoppingNotFound(readPantryData(), entry, new Date());
      if (!outcome.undo) return null;
      applyPantryData(outcome.data);
      return outcome.undo;
    },
    [applyPantryData, readPantryData],
  );

  const clearShoppingNotFound = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      const outcome = clearPantryShoppingNotFound(readPantryData(), entry);
      if (!outcome.undo) return null;
      applyPantryData(outcome.data);
      return outcome.undo;
    },
    [applyPantryData, readPantryData],
  );

  const moveShoppingToNextWeek = React.useCallback(
    (entry: ShoppingItem): { undo: ShoppingUndoToken; until: string } | null => {
      const outcome = movePantryShoppingToNextWeek(readPantryData(), entry, new Date());
      if (!outcome.undo || !outcome.until) return null;
      applyPantryData(outcome.data);
      return { undo: outcome.undo, until: outcome.until };
    },
    [applyPantryData, readPantryData],
  );

  const undoShoppingChange = React.useCallback(
    (token: ShoppingUndoToken) => {
      applyPantryData(undoPantryShoppingChange(readPantryData(), token));
    },
    [applyPantryData, readPantryData],
  );

  const addShoppingItemToPantry = React.useCallback(
    (entry: ShoppingItem): PantryAddResult | null => {
      const outcome = addPantryShoppingItem(readPantryData(), entry, new Date(), uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      return outcome.result;
    },
    [applyPantryData, readPantryData],
  );

  const dismissShoppingOffer = React.useCallback(
    (entry: ShoppingItem): boolean => {
      const outcome = dismissPantryShoppingOffer(readPantryData(), entry, new Date());
      if (!outcome.dismissed) return false;
      applyPantryData(outcome.data);
      return true;
    },
    [applyPantryData, readPantryData],
  );

  const completeShoppingTrip = React.useCallback(
    (entries: ShoppingTripEntryInput[]): ShoppingTripCompleted | null => {
      const outcome = applyShoppingTrip(readPantryData(), entries, new Date(), uid);
      if (!outcome) return null;
      applyPantryData(outcome.data);
      return outcome.result;
    },
    [applyPantryData, readPantryData],
  );

  const undoShoppingTrip = React.useCallback(
    (token: ShoppingTripUndoToken): boolean => {
      const outcome = applyUndoTrip(readPantryData(), token);
      if (!outcome.restored) return false;
      applyPantryData(outcome.data);
      return true;
    },
    [applyPantryData, readPantryData],
  );

  const adjustQuantity = React.useCallback(
    (id: string, delta: number) => {
      applyPantryData(adjustPantryQuantity(readPantryData(), id, delta, new Date(), uid));
    },
    [applyPantryData, readPantryData],
  );

  const deleteItem = React.useCallback(
    (id: string): boolean => {
      const outcome = deletePantryItem(readPantryData(), id, new Date(), uid);
      if (!outcome.deleted) return false;
      applyPantryData(outcome.data);
      return true;
    },
    [applyPantryData, readPantryData],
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
      reminderHistory: reminderHistoryRef.current,
      restockState: restockStateRef.current,
      shoppingState: shoppingStateRef.current,
    });
  }, []);

  const importBackup = React.useCallback(
    (raw: string): number | null => {
      const parsed = parseBackup(raw, new Date());
      if (!parsed) return null;
      const localPantry = {
        itemHistory: itemHistoryRef.current,
        reminderHistory: reminderHistoryRef.current,
        restockState: restockStateRef.current,
        shoppingState: shoppingStateRef.current,
      };
      const resolved = resolveImportedPantryState(parsed, localPantry);
      commit({ items: parsed.items, reset: parsed.reset });
      clearLocalLogs({ keepItemHistory: true });
      // Version 4 replaces every Pantry section. Older backups keep the local
      // copy of each section they do not have, as with focus history and searches.
      replaceItemHistory(resolved.itemHistory);
      replaceReminderHistory(resolved.reminderHistory);
      replaceRestockState(resolved.restockState);
      replaceShoppingState(resolved.shoppingState);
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
    [
      commit,
      clearLocalLogs,
      replaceItemHistory,
      replaceReminderHistory,
      replaceRestockState,
      replaceShoppingState,
    ],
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
      completeShoppingTrip,
      undoShoppingTrip,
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
      completeShoppingTrip,
      undoShoppingTrip,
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
