"use client";

import * as React from "react";
import type { Item, ItemDraft, ItemSource, RepeatCycle } from "@/lib/types";
import {
  STORAGE_KEY,
  parsePersisted,
  serializePersisted,
  type ParsedBackup,
  type PersistedState,
  type ResetState,
} from "@/lib/storage";
import { emptyPersistedState } from "@/lib/reset-demo";
import type { KeptClearUndoInfo } from "@/lib/kept-undo";
import type { KeptActionUndoInfo } from "@/lib/kept-action-undo";
import type { RestoreUndoSummary } from "@/lib/restore-undo";
import {
  FOCUS_LOG_STORAGE_KEY,
  parseFocusLog,
  serializeFocusLog,
  type FocusLogEntry,
} from "@/lib/focus-log";
import { readBrowserStorageValue, restoreBrowserStorageValue } from "@/lib/browser-storage";
import { usePantryStore } from "@/components/use-pantry-store";
import { useReviewStore } from "@/components/use-review-store";
import { useReminderStore } from "@/components/use-reminder-store";
import { useBackupTools } from "@/components/use-backup-tools";
import { usePantryActions } from "@/components/use-pantry-actions";
import { useKeptClearUndos } from "@/components/use-kept-clear-undos";
import { useKeptPantryUndos } from "@/components/use-kept-pantry-undos";
import { useRestoreUndo } from "@/components/use-restore-undo";
import { useResetAndDemo } from "@/components/use-reset-and-demo";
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
import { parseIso, weekKey } from "@/lib/dates";
import { nextRepeatDate } from "@/lib/repeat";
import type { DueReminderSnoozeAction } from "@/lib/due-reminders";
import {
  recordReminderEvents as applyReminderHistoryEvents,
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
import type {
  CompleteResult,
  PantryAddResult,
  RestockCompleted,
  ShoppingTripCompleted,
  ShoppingTripEntryInput,
  ShoppingTripUndoToken,
  SplitResult,
} from "@/lib/pantry-actions";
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
  type ReviewMoveLogEntry,
} from "@/lib/review-log";

export type { CompleteResult, SplitResult, RestockCompleted, PantryAddResult } from "@/lib/pantry-actions";

interface AppContextValue {
  items: Item[];
  reset: ResetState;
  hydrated: boolean;
  addItems: (drafts: ItemDraft[], source: ItemSource) => Item[];
  completeItem: (id: string, options?: { keepUndo?: boolean }) => CompleteResult | null;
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
  /** The last deleted Pantry item is kept for Undo for up to 24 hours. */
  deletedItemUndo: KeptActionUndoInfo | null;
  /** Puts the last deleted Pantry item back and clears its kept copy. */
  undoKeptDeleteItem: (expectedSavedAt?: string) => boolean;
  /** Saved time of the active deleted-item copy, for its own toast Undo. */
  getDeletedItemUndoToken: () => string | null;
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
  /** The last cleared move log is kept for Undo for up to 24 hours. */
  reviewLogUndo: KeptClearUndoInfo | null;
  clearReviewLog: (confirmed?: boolean) => void;
  /** Restores the last cleared log and keeps moves made after the clear. */
  undoClearReviewLog: (expectedSavedAt?: string) => boolean;
  /** Cleared time of the active review-log copy, for its own toast Undo. */
  getReviewLogUndoToken: () => string | null;
  reminderHistory: ReminderHistoryEntry[];
  /** The last cleared reminder history is kept for Undo for up to 24 hours. */
  reminderHistoryUndo: KeptClearUndoInfo | null;
  recordReminderEvents: (events: ReminderHistoryEvent[]) => void;
  clearReminderHistory: (confirmed?: boolean) => void;
  /** Restores the last cleared reminder history and keeps newer reminders. */
  undoClearReminderHistory: (expectedSavedAt?: string) => boolean;
  /** Cleared time of the active reminder-history copy, for its own toast Undo. */
  getReminderHistoryUndoToken: () => string | null;
  /** The last cleared focus history is kept for Undo for up to 24 hours. */
  focusHistoryUndo: KeptClearUndoInfo | null;
  /** Saves a kept copy when the focus history is cleared. */
  recordFocusHistoryClear: (entries: FocusLogEntry[]) => boolean;
  /** Restores the last cleared focus history and keeps newer sessions. */
  undoClearFocusHistory: (expectedSavedAt?: string) => boolean;
  /** Cleared time of the active focus-history copy, for its own toast Undo. */
  getFocusHistoryUndoToken: () => string | null;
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
  /** The last restock change is kept for Undo for up to 24 hours. */
  restockUndo: KeptActionUndoInfo | null;
  /** Undoes the kept restock change once and clears its kept copy. */
  undoKeptRestockChange: (expectedSavedAt?: string) => boolean;
  /** Saved time of the active restock copy, for its own toast Undo. */
  getRestockUndoToken: () => string | null;
  /** The last shopping row change is kept for Undo for up to 24 hours. */
  shoppingRowUndo: KeptActionUndoInfo | null;
  /** Undoes the kept shopping row change once and clears its kept copy. */
  undoKeptShoppingRowChange: (expectedSavedAt?: string) => boolean;
  /** Saved time of the active shopping-row copy, for its own toast Undo. */
  getShoppingRowUndoToken: () => string | null;
  /** The last card edit is kept for Undo for up to 24 hours. */
  cardEditUndo: KeptActionUndoInfo | null;
  undoKeptCardEdit: (expectedToken?: string) => boolean;
  getCardEditUndoToken: () => string | null;
  /** The last repeat change is kept for Undo for up to 24 hours. */
  repeatUndo: KeptActionUndoInfo | null;
  undoKeptRepeatChange: (expectedToken?: string) => boolean;
  getRepeatUndoToken: () => string | null;
  /** The last completed card is kept for Undo for up to 24 hours. */
  cardCompleteUndo: KeptActionUndoInfo | null;
  undoKeptCardComplete: (expectedToken?: string) => boolean;
  getCardCompleteUndoToken: () => string | null;
  /** The last split card is kept for Undo for up to 24 hours. */
  cardSplitUndo: KeptActionUndoInfo | null;
  undoKeptCardSplit: (expectedToken?: string) => boolean;
  getCardSplitUndoToken: () => string | null;
  /** The last Add to Pantry change is kept for Undo for up to 24 hours. */
  pantryAddUndo: KeptActionUndoInfo | null;
  undoKeptPantryAdd: (expectedToken?: string) => boolean;
  getPantryAddUndoToken: () => string | null;
  adjustQuantity: (id: string, delta: number) => void;
  toggleResetStep: (stepId: string) => void;
  loadDemo: () => number;
  resetAll: () => void;
  exportBackup: () => string;
  /** Snapshots local data with a parsed file for preview, confirm, and cancel. */
  createRestoreSession: (parsed: ParsedBackup, choices?: RestoreChoices) => BackupRestoreSession;
  /** Applies an open restore session once; returns the card count or null. */
  applyRestore: (session: BackupRestoreSession) => number | null;
  /** The pre-restore state is kept for Undo for up to 24 hours. */
  restoreUndo: RestoreUndoSummary | null;
  /** Restores every section from just before the last restore and clears the copy. */
  undoRestore: (expectedSavedAt?: string) => boolean;
  /** Saved time of the active restore copy, for its own toast Undo. */
  getRestoreUndoToken: () => string | null;
}

const AppContext = React.createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const context = React.useContext(AppContext);
  if (!context) throw new Error("useApp must be used inside AppProvider");
  return context;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<PersistedState>(() => emptyPersistedState());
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

  const commit = React.useCallback((next: PersistedState) => {
    stateRef.current = next;
    setState(next);
  }, []);
  const focusHistoryAccess = React.useMemo(
    () => ({
      getFocusEntries: (): FocusLogEntry[] =>
        parseFocusLog(readBrowserStorageValue(FOCUS_LOG_STORAGE_KEY)),
      setFocusEntries: (entries: FocusLogEntry[]): void =>
        restoreBrowserStorageValue(FOCUS_LOG_STORAGE_KEY, serializeFocusLog(entries)),
    }),
    [],
  );
  const {
    reviewLogUndo,
    reminderHistoryUndo,
    focusHistoryUndo,
    clearReviewLog,
    undoClearReviewLog,
    getReviewLogUndoToken,
    clearReminderHistory,
    undoClearReminderHistory,
    getReminderHistoryUndoToken,
    recordFocusHistoryClear,
    undoClearFocusHistory,
    getFocusHistoryUndoToken,
    clearKeptUndos: clearKeptClearUndos,
  } = useKeptClearUndos({
    getReviewEntries: getReviewLogEntries,
    setReviewEntries: setReviewLogEntries,
    getReminderEntries,
    setReminderEntries,
    ...focusHistoryAccess,
  });
  const {
    recorder: pantryKeptUndoRecorder,
    deletedItemUndo,
    restockUndo,
    shoppingRowUndo,
    cardEditUndo,
    repeatUndo,
    cardCompleteUndo,
    cardSplitUndo,
    pantryAddUndo,
    undoKeptDeleteItem,
    undoKeptRestockChange,
    undoKeptShoppingRowChange,
    undoKeptCardEdit,
    undoKeptRepeatChange,
    undoKeptCardComplete,
    undoKeptCardSplit,
    undoKeptPantryAdd,
    getDeletedItemUndoToken,
    getRestockUndoToken,
    getShoppingRowUndoToken,
    getCardEditUndoToken,
    getRepeatUndoToken,
    getCardCompleteUndoToken,
    getCardSplitUndoToken,
    getPantryAddUndoToken,
    clearKeptPantryUndos,
  } = useKeptPantryUndos({
    stateRef,
    commit,
    getPantrySections,
    setPantrySections,
  });
  const clearKeptUndos = React.useCallback(() => {
    clearKeptClearUndos();
    clearKeptPantryUndos();
  }, [clearKeptClearUndos, clearKeptPantryUndos]);
  const {
    info: restoreUndo,
    capture: captureRestoreUndo,
    save: saveRestoreUndo,
    clear: clearRestoreUndo,
    undo: undoRestore,
    getToken: getRestoreUndoToken,
  } = useRestoreUndo({
    stateRef,
    commit,
    getPantrySections,
    setPantrySections,
    getReminderEntries,
    setReminderEntries,
    getReviewEntries: getReviewLogEntries,
    setReviewEntries: setReviewLogEntries,
    clearKeptUndos,
  });
  const { exportBackup, createRestoreSession, applyRestore } = useBackupTools({
    stateRef,
    commit,
    getPantrySections,
    setPantrySections,
    getReminderEntries,
    setReminderEntries,
    getReviewEntries: getReviewLogEntries,
    setReviewEntries: setReviewLogEntries,
    clearKeptUndos,
    captureRestoreUndo,
    saveRestoreUndo,
  });
  const pantryActions = usePantryActions({
    stateRef,
    commit,
    getPantrySections,
    setPantrySections,
    keptUndo: pantryKeptUndoRecorder,
  });

  // Load once from local storage after mount, so server and client HTML match.
  React.useEffect(() => {
    let loaded: PersistedState | null = null;
    try {
      loaded = parsePersisted(window.localStorage.getItem(STORAGE_KEY), new Date());
    } catch {
      loaded = null;
    }
    const next = loaded ?? emptyPersistedState();
    stateRef.current = next;
    setState(next);
    hydrateReviewLog();
    hydrateReminderHistory();
    hydratePantry();
    setHydrated(true);
  }, [hydrateReviewLog, hydrateReminderHistory, hydratePantry]);

  // Drop kept copies that can no longer restore after any card, stock, or status change.
  React.useEffect(() => {
    if (!hydrated) return;
    pantryKeptUndoRecorder.pruneStale({
      items: state.items,
      restockState,
      itemHistory,
      shoppingState,
    });
  }, [
    hydrated,
    state.items,
    restockState,
    itemHistory,
    shoppingState,
    pantryKeptUndoRecorder,
  ]);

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

  const clearLocalLogs = React.useCallback((options?: { keepItemHistory?: boolean }) => {
    clearKeptUndos();
    clearRestoreUndo();
    clearReviewLogLocal();
    clearReminderLocal();
    clearPantryLocal(options);
    clearStoredShoppingTripDraft();
    clearStoredShoppingTripSummary();
  }, [clearKeptUndos, clearRestoreUndo, clearReviewLogLocal, clearReminderLocal, clearPantryLocal]);

  const { toggleResetStep, loadDemo, resetAll } = useResetAndDemo({
    stateRef,
    commit,
    clearLocalData: clearLocalLogs,
  });

  const value = React.useMemo<AppContextValue>(
    () => ({
      items: state.items,
      reset: state.reset,
      hydrated,
      ...pantryActions,
      deletedItemUndo,
      undoKeptDeleteItem,
      getDeletedItemUndoToken,
      restockUndo,
      undoKeptRestockChange,
      getRestockUndoToken,
      shoppingRowUndo,
      undoKeptShoppingRowChange,
      getShoppingRowUndoToken,
      cardEditUndo,
      undoKeptCardEdit,
      getCardEditUndoToken,
      repeatUndo,
      undoKeptRepeatChange,
      getRepeatUndoToken,
      cardCompleteUndo,
      undoKeptCardComplete,
      getCardCompleteUndoToken,
      cardSplitUndo,
      undoKeptCardSplit,
      getCardSplitUndoToken,
      pantryAddUndo,
      undoKeptPantryAdd,
      getPantryAddUndoToken,
      moveReviewToToday,
      rescheduleReview,
      undoReviewMoves,
      reviewLog,
      reviewLogUndo,
      clearReviewLog,
      undoClearReviewLog,
      getReviewLogUndoToken,
      reminderHistory,
      reminderHistoryUndo,
      recordReminderEvents,
      clearReminderHistory,
      undoClearReminderHistory,
      getReminderHistoryUndoToken,
      focusHistoryUndo,
      recordFocusHistoryClear,
      undoClearFocusHistory,
      getFocusHistoryUndoToken,
      restockState,
      itemHistory,
      shoppingState,
      toggleResetStep,
      loadDemo,
      resetAll,
      exportBackup,
      createRestoreSession,
      applyRestore,
      restoreUndo,
      undoRestore,
      getRestoreUndoToken,
    }),
    [
      state.items,
      state.reset,
      hydrated,
      pantryActions,
      deletedItemUndo,
      undoKeptDeleteItem,
      getDeletedItemUndoToken,
      restockUndo,
      undoKeptRestockChange,
      getRestockUndoToken,
      shoppingRowUndo,
      undoKeptShoppingRowChange,
      getShoppingRowUndoToken,
      cardEditUndo,
      undoKeptCardEdit,
      getCardEditUndoToken,
      repeatUndo,
      undoKeptRepeatChange,
      getRepeatUndoToken,
      cardCompleteUndo,
      undoKeptCardComplete,
      getCardCompleteUndoToken,
      cardSplitUndo,
      undoKeptCardSplit,
      getCardSplitUndoToken,
      pantryAddUndo,
      undoKeptPantryAdd,
      getPantryAddUndoToken,
      moveReviewToToday,
      rescheduleReview,
      undoReviewMoves,
      reviewLog,
      reviewLogUndo,
      clearReviewLog,
      undoClearReviewLog,
      getReviewLogUndoToken,
      reminderHistory,
      reminderHistoryUndo,
      recordReminderEvents,
      clearReminderHistory,
      undoClearReminderHistory,
      getReminderHistoryUndoToken,
      focusHistoryUndo,
      recordFocusHistoryClear,
      undoClearFocusHistory,
      getFocusHistoryUndoToken,
      restockState,
      itemHistory,
      shoppingState,
      toggleResetStep,
      loadDemo,
      resetAll,
      exportBackup,
      createRestoreSession,
      applyRestore,
      restoreUndo,
      undoRestore,
      getRestoreUndoToken,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

// Re-exported for tests and views that need the same repeat math.
export { nextRepeatDate };
