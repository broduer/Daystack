"use client";

import * as React from "react";
import type { Item, ItemDraft, ItemSource, RepeatCycle } from "@/lib/types";
import {
  STORAGE_KEY,
  emptyReset,
  parsePersisted,
  serializePersisted,
  type ParsedBackup,
  type PersistedState,
  type ResetState,
} from "@/lib/storage";
import { usePantryStore } from "@/components/use-pantry-store";
import { useReviewStore } from "@/components/use-review-store";
import { useReminderStore } from "@/components/use-reminder-store";
import { useBackupTools } from "@/components/use-backup-tools";
import type { RestoreChoices } from "@/lib/backup-restore";
import type { BackupRestoreSession } from "@/lib/backup-restore-session";
import {
  SHOPPING_TRIP_SUMMARY_CHANGED_EVENT,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
  clearStoredShoppingTripDraft,
  clearStoredShoppingTripSummary,
  loadStoredShoppingTripSummary,
  shoppingTripSummaryExpiresAt,
} from "@/lib/shopping-trip";
import { addDays, parseIso, startOfDay, weekKey } from "@/lib/dates";
import { nextRepeatDate } from "@/lib/repeat";
import {
  DUE_REMINDER_ACTION_SNOOZE,
  snoozeDueReminderItem,
  type DueReminderSnoozeAction,
} from "@/lib/due-reminders";
import {
  clearReminderHistory as clearReminderHistoryEntries,
  recordReminderEvents as applyReminderHistoryEvents,
  restoreReminderHistory,
  type ReminderHistoryEntry,
  type ReminderHistoryEvent,
} from "@/lib/reminder-history";
import {
  type RestockPurchase,
  type RestockPurchaseEdit,
  type RestockState,
  type ShoppingItem,
} from "@/lib/pantry";
import type { ItemHistoryEntry } from "@/lib/item-history";
import type { ShoppingState, ShoppingUndoToken } from "@/lib/shopping";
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
  appendReviewMoveLogEntries,
  buildReviewMoveLogEntries,
  clearReviewMoveLog,
  restoreReviewMoveLog,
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
  /** Snapshots local data with a parsed file for preview, confirm, and cancel. */
  createRestoreSession: (parsed: ParsedBackup, choices?: RestoreChoices) => BackupRestoreSession;
  /** Applies an open restore session once; returns the card count or null. */
  applyRestore: (session: BackupRestoreSession) => number | null;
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
  const {
    restockState,
    itemHistory,
    shoppingState,
    hydrate: hydratePantry,
    getSections: getPantrySections,
    setSections: setPantrySections,
    clearLocal: clearPantryLocal,
  } = usePantryStore();
  const {
    entries: reviewLog,
    hydrate: hydrateReviewLog,
    getEntries: getReviewLogEntries,
    setEntries: setReviewLogEntries,
    clearLocal: clearReviewLogLocal,
  } = useReviewStore();
  const {
    entries: reminderHistory,
    hydrate: hydrateReminderHistory,
    getEntries: getReminderEntries,
    setEntries: setReminderEntries,
    clearLocal: clearReminderLocal,
  } = useReminderStore();
  const stateRef = React.useRef<PersistedState>(state);
  const lastClearedReviewLogRef = React.useRef<ReviewMoveLogEntry[]>([]);
  const lastClearedReminderHistoryRef = React.useRef<ReminderHistoryEntry[]>([]);

  const commit = React.useCallback((next: PersistedState) => {
    stateRef.current = next;
    setState(next);
  }, []);
  const clearUndoSnapshots = React.useCallback(() => {
    lastClearedReviewLogRef.current = [];
    lastClearedReminderHistoryRef.current = [];
  }, []);
  const { exportBackup, createRestoreSession, applyRestore } = useBackupTools({
    stateRef,
    commit,
    getPantrySections,
    setPantrySections,
    getReminderEntries,
    setReminderEntries,
    getReviewEntries: getReviewLogEntries,
    setReviewEntries: setReviewLogEntries,
    clearUndoSnapshots,
  });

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
    hydrateReviewLog();
    hydrateReminderHistory();
    hydratePantry();
    setHydrated(true);
  }, [hydrateReviewLog, hydrateReminderHistory, hydratePantry]);

  // Persist on every change after hydration.
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, serializePersisted(state));
    } catch (error) {
      console.warn("[daystack] Could not save to local storage.", error);
    }
  }, [state, hydrated]);

  // Keep multiple tabs in sync. The Pantry, review, and reminder stores follow
  // storage events for their own keys.
  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      const parsed = parsePersisted(event.newValue, new Date());
      if (parsed) commit(parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [commit]);

  // Clear the kept shopping trip summary at its 24-hour end even when Pantry
  // is not mounted. Startup also removes an expired stored summary.
  React.useEffect(() => {
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      let record = null;
      try {
        record = loadStoredShoppingTripSummary(window.localStorage, new Date());
      } catch {
        record = null;
      }
      if (!record) return;
      const delay = Math.max(0, shoppingTripSummaryExpiresAt(record) - Date.now());
      if (delay <= 0) {
        clearStoredShoppingTripSummary();
        return;
      }
      timer = window.setTimeout(() => {
        timer = null;
        clearStoredShoppingTripSummary();
        schedule();
      }, Math.min(delay, 2_147_483_647));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === SHOPPING_TRIP_SUMMARY_STORAGE_KEY) schedule();
    };
    const onChanged = () => schedule();
    window.addEventListener("storage", onStorage);
    window.addEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onChanged);
    schedule();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(SHOPPING_TRIP_SUMMARY_CHANGED_EVENT, onChanged);
    };
  }, []);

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
      ...getPantrySections(),
    }),
    [getPantrySections],
  );

  const applyPantryData = React.useCallback(
    (next: PantryDataState) => {
      const current = stateRef.current;
      if (next.items !== current.items) commit({ ...current, items: next.items });
      setPantrySections({
        restockState: next.restockState,
        itemHistory: next.itemHistory,
        shoppingState: next.shoppingState,
      });
    },
    [commit, setPantrySections],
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
      const sections = getPantrySections();
      const nextHistory = recordAddedFoodHistory(sections.itemHistory, created, now, uid);
      if (nextHistory !== sections.itemHistory) setPantrySections({ itemHistory: nextHistory });
      for (const item of created) notifyConnectorEvent("item.created", item, now);
      return created;
    },
    [commit, getPantrySections, setPantrySections],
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
      setReviewLogEntries(appendReviewMoveLogEntries(getReviewLogEntries(), entries));
    },
    [getReviewLogEntries, setReviewLogEntries],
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
      const current = getReviewLogEntries();
      const next = clearReviewMoveLog(current, confirmed);
      if (next === current) return;
      lastClearedReviewLogRef.current = current;
      setReviewLogEntries(next);
    },
    [getReviewLogEntries, setReviewLogEntries],
  );

  const undoClearReviewLog = React.useCallback(() => {
    const cleared = lastClearedReviewLogRef.current;
    if (cleared.length === 0) return;
    lastClearedReviewLogRef.current = [];
    setReviewLogEntries(restoreReviewMoveLog(getReviewLogEntries(), cleared));
  }, [getReviewLogEntries, setReviewLogEntries]);

  const recordReminderEvents = React.useCallback(
    (events: ReminderHistoryEvent[]) => {
      if (events.length === 0) return;
      const current = getReminderEntries();
      const next = applyReminderHistoryEvents(current, events);
      if (next === current) return;
      setReminderEntries(next);
    },
    [getReminderEntries, setReminderEntries],
  );

  const clearReminderHistory = React.useCallback(
    (confirmed = true) => {
      const current = getReminderEntries();
      const next = clearReminderHistoryEntries(current, confirmed);
      if (next === current) return;
      lastClearedReminderHistoryRef.current = current;
      setReminderEntries(next);
    },
    [getReminderEntries, setReminderEntries],
  );

  const undoClearReminderHistory = React.useCallback(() => {
    const cleared = lastClearedReminderHistoryRef.current;
    if (cleared.length === 0) return;
    lastClearedReminderHistoryRef.current = [];
    setReminderEntries(restoreReminderHistory(getReminderEntries(), cleared));
  }, [getReminderEntries, setReminderEntries]);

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
    clearReviewLogLocal();
    lastClearedReminderHistoryRef.current = [];
    clearReminderLocal();
    clearPantryLocal(options);
    clearStoredShoppingTripDraft();
    clearStoredShoppingTripSummary();
  }, [clearReviewLogLocal, clearReminderLocal, clearPantryLocal]);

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
      createRestoreSession,
      applyRestore,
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
      createRestoreSession,
      applyRestore,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

// Re-exported for tests and views that need the same repeat math.
export { nextRepeatDate };
