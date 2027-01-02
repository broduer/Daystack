"use client";

import * as React from "react";
import type { Item, ItemDraft, ItemSource, RepeatCycle } from "@/lib/types";
import {
  STORAGE_KEY,
  parsePersisted,
  recoverPersisted,
  serializePersisted,
  type ParsedBackup,
  type PersistedState,
  type ResetState,
} from "@/lib/storage";
import { emptyPersistedState } from "@/lib/reset-demo";
import {
  keptUndoCopyToken,
  type KeptClearUndoInfo,
  type KeptUndoActiveCopy,
  type KeptUndoAllCommand,
  type KeptUndoAllResult,
  type KeptUndoCopyMeta,
  type KeptUndoOutcome,
} from "@/lib/kept-undo";
import type {
  BulkCardsUndoPayload,
  KeptActionUndoInfo,
  PantryKeptActionId,
} from "@/lib/kept-action-undo";
import {
  loadStoredRestoreUndo,
  restoreUndoSummary,
  type RestoreUndoRecord,
  type RestoreUndoSummary,
} from "@/lib/restore-undo";
import {
  loadStoredSafetyUndo,
  SAFETY_UNDO_STORAGE_KEY,
  safetyUndoSummary,
  type SafetyUndoRecord,
  type SafetyUndoSummary,
} from "@/lib/safety-undo";
import {
  compareKeptUndoNewestFirst,
  restoreKeptUndoCopyMeta,
  safetyKeptUndoCopyMeta,
  shoppingTripKeptUndoCopyMeta,
  type KeptUndoRecoveryId,
} from "@/lib/kept-undo-catalog";
import { keptUndoContentFingerprint } from "@/lib/kept-undo-fingerprint";
import {
  FOCUS_LOG_STORAGE_KEY,
  parseFocusLog,
  serializeFocusLog,
  type FocusLogEntry,
} from "@/lib/focus-log";
import {
  clearBrowserStorageValue,
  getBrowserSessionStorage,
  getBrowserUndoStorage,
  notifyBrowserStorageKey,
  readBrowserStorageValue,
  readBrowserStorageValueStrict,
  replaceBrowserStorageValues,
  restoreBrowserStorageValue,
  writeBrowserStorageQuietly,
} from "@/lib/browser-storage";
import { DAMAGED_CARDS_STORAGE_KEY, damagedOriginalWrites, findAllDamagedData } from "@/lib/damaged-data";
import { useBackupFolderRunner } from "@/components/use-backup-folder";
import { dailyCopyStore, useDailyCopyRunner } from "@/components/use-daily-copy";
import { BACKUP_HEALTH_STORAGE_KEY } from "@/lib/backup-health";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY } from "@/lib/week-digest-archive";
import { persistClearedUndoSnapshot } from "@/lib/kept-undo-cleared";
import { persistStoredPendingUndoAll } from "@/lib/kept-undo-pending";
import { persistStoredSkippedUndoAllCopies } from "@/lib/kept-undo-skipped";
import { KEPT_UNDO_STORAGE_FULL_TITLE } from "@/lib/kept-undo-storage";
import {
  notifyStorageFull,
  setStorageFullListener,
  writeLocalStorageValue,
} from "@/lib/storage-write";
import { useOptionalToast } from "@/components/ui/toast";
import { usePantryStore } from "@/components/use-pantry-store";
import { PANTRY_SECTION_NAMES, pantrySectionStorageKey } from "@/lib/pantry-store";
import { useReviewStore } from "@/components/use-review-store";
import { useReminderStore } from "@/components/use-reminder-store";
import { useBackupTools, type BackupExport } from "@/components/use-backup-tools";
import { usePantryActions } from "@/components/use-pantry-actions";
import { usePantryDataAccess } from "@/components/use-pantry-data-access";
import { useKeptUndoSlots } from "@/components/use-kept-undo-slots";
import { useKeptClearUndoApi } from "@/components/use-kept-clear-undos";
import { useKeptPantryUndoApi } from "@/components/use-kept-pantry-undos";
import { useRestoreUndo } from "@/components/use-restore-undo";
import { useSafetyUndo } from "@/components/use-safety-undo";
import { usePantryWeekPlanStore } from "@/components/use-pantry-week-plan-store";
import { useShoppingOrderStore } from "@/components/use-shopping-order-store";
import { useResetAndDemo } from "@/components/use-reset-and-demo";
import type { RestoreChoices } from "@/lib/backup-restore";
import type { BackupRestoreSession } from "@/lib/backup-restore-session";
import {
  SHOPPING_TRIP_SUMMARY_CHANGED_EVENT,
  SHOPPING_TRIP_SUMMARY_STORAGE_KEY,
  SHOPPING_TRIP_SUMMARY_TTL_MS,
  clearStoredShoppingTripDraft,
  clearStoredShoppingTripSummary,
  isShoppingTripSummaryActive,
  loadStoredShoppingTripSummary,
  parseShoppingTripSummary,
  persistStoredShoppingTripSummary,
  shoppingTripSummaryExpiresAt,
  type ShoppingTripSummaryRecord,
} from "@/lib/shopping-trip";
import {
  SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
  parseShoppingTripArchive,
  removeShoppingTripFromArchive,
  serializeShoppingTripArchive,
  type ShoppingTripArchiveEntry,
} from "@/lib/shopping-trip-archive";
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
import type {
  ManualShoppingExtra,
  ShoppingExtraInput,
  ShoppingExtrasState,
} from "@/lib/shopping-extras";
import type { BulkPantryEditInput } from "@/lib/pantry-bulk";
import type {
  BulkPantryEditOutcome,
  PantryDataState,
  PantryMergeOutcome,
} from "@/lib/pantry-actions";
import type { PantryMergePreviewOk } from "@/lib/pantry-merge";
import type { CardMergeOutcome, CardMergePreviewOk } from "@/lib/card-merge";
import type {
  PantryWeekPlan,
  PantryWeekPlanOutcome,
} from "@/lib/pantry-week-plan";
import type {
  ShoppingOrderChange,
  ShoppingOrderState,
} from "@/lib/shopping-order";
import type { ItemHistoryRestoreOutcome } from "@/lib/item-history-restore";
import { rememberDeletedCards } from "@/lib/deleted-cards";
import { ITEM_HISTORY_STORAGE_KEY, parseItemHistory, serializeItemHistory, type ItemHistoryEntry } from "@/lib/item-history";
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
  createReviewBulkMoveUndoPayload,
  moveOverdueItemsToToday,
  rescheduleOverdueItemsToDateKey,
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
  completeItem: (id: string) => CompleteResult | null;
  undoComplete: (
    id: string,
    spawnedId: string | null,
    historyEntryId?: string | null,
    spawnedHistoryEntryId?: string | null,
  ) => void;
  snoozeDueReminder: (id: string, choice?: DueReminderSnoozeAction | number) => Item | null;
  snoozeItem: (id: string) => string | null;
  /** Closes several cards with one multi-card kept Undo copy. */
  bulkCloseItems: (ids: string[]) => BulkCardsUndoPayload | null;
  /** Snoozes several cards with one multi-card kept Undo copy. */
  bulkSnoozeItems: (ids: string[]) => BulkCardsUndoPayload | null;
  /** Deletes several cards with one multi-card kept Undo copy. */
  bulkDeleteItems: (ids: string[]) => BulkCardsUndoPayload | null;
  /** Wakes one snoozed card and keeps an Undo copy; false when it is not snoozed. */
  wakeItem: (id: string) => boolean;
  splitItem: (id: string) => SplitResult | null;
  undoSplit: (originalId: string, firstStepId: string, previousEffort: number, historyEntryId?: string | null) => void;
  updateItem: (id: string, input: CardEditInput) => CardEditOutcome | null;
  restoreItem: (previous: Item, historyEntryIds?: string[]) => void;
  /** Removes a card; a Food item leaves one Deleted row in item history. */
  deleteItem: (id: string) => boolean;
  /** Restores a Used or Deleted history row without overwriting a row that came back. */
  restoreItemFromHistory: (entryId: string) => ItemHistoryRestoreOutcome;
  /** Kept copy info for one action slot, or null when none is active. */
  keptActionInfo: (id: PantryKeptActionId) => KeptActionUndoInfo | null;
  /** Undoes one kept action slot and clears its copy. */
  undoKeptAction: (id: PantryKeptActionId, expectedToken?: string) => boolean;
  /** Token of the active copy in one slot, for its own toast or notice. */
  getKeptActionToken: (id: PantryKeptActionId) => string | null;
  /** Every active kept copy, newest first, with table metadata. */
  keptUndoActiveCopies: KeptUndoActiveCopy[];
  /** Token for one Recovery row, so a stale click refuses. */
  getKeptUndoCopyToken: (id: KeptUndoRecoveryId) => string | null;
  /** Wording for the copy currently kept in one slot, captured by its toast. */
  getKeptUndoCopyMeta: (id: KeptUndoRecoveryId) => KeptUndoCopyMeta | null;
  /** Undoes one kept copy by id with token safety and a reason on refusal. */
  undoKeptCopy: (id: KeptUndoRecoveryId, expectedToken?: string) => KeptUndoOutcome;
  /** Undoes the newest active kept copy, refusing a stale command token. */
  undoNewestKeptCopy: (expectedToken?: string) => KeptUndoOutcome;
  /** Undoes copies newest first and stops at the first copy that cannot restore. */
  undoAllKeptCopies: (command: readonly KeptUndoAllCommand[]) => KeptUndoAllResult;
  quickRepeatAction: (id: string, action: QuickRepeatAction) => QuickRepeatResult | null;
  changeQuickRepeatCycle: (
    id: string,
    cycle: RepeatCycle,
  ) => (QuickRepeatCycleResult & { historyEntryIds: string[] }) | null;
  pauseQuickRepeatUntil: (id: string, dateKey: string) => QuickRepeatPauseResult | null;
  moveReviewToToday: (ids: string[]) => ReviewDateSnapshot[];
  rescheduleReview: (ids: string[], dateKey: string) => ReviewDateSnapshot[] | null;
  reviewLog: ReviewMoveLogEntry[];
  /** The last cleared move log is kept for Undo for up to 24 hours. */
  reviewLogUndo: KeptClearUndoInfo | null;
  clearReviewLog: (confirmed?: boolean) => void;
  reminderHistory: ReminderHistoryEntry[];
  /** The last cleared reminder history is kept for Undo for up to 24 hours. */
  reminderHistoryUndo: KeptClearUndoInfo | null;
  recordReminderEvents: (events: ReminderHistoryEvent[]) => void;
  clearReminderHistory: (confirmed?: boolean) => void;
  /** The last cleared focus history is kept for Undo for up to 24 hours. */
  focusHistoryUndo: KeptClearUndoInfo | null;
  /** Saves a kept copy when the focus history is cleared. */
  recordFocusHistoryClear: (entries: FocusLogEntry[]) => boolean;
  /** The last cleared Pantry history is kept for Undo for up to 24 hours. */
  itemHistoryClearUndo: KeptClearUndoInfo | null;
  clearItemHistory: (expected: ItemHistoryEntry[]) => boolean;
  /** The last cleared shopping trip archive is kept for Undo for up to 24 hours. */
  shoppingTripArchiveUndo: KeptClearUndoInfo | null;
  /** Clears the saved trip archive after keeping one Undo copy. */
  clearTripArchive: () => boolean;
  restockState: RestockState;
  itemHistory: ItemHistoryEntry[];
  shoppingState: ShoppingState;
  shoppingExtras: ShoppingExtrasState;
  /** Local shop order and simple sections for the shopping list. */
  shoppingOrder: ShoppingOrderState;
  /** Saves a new shop order once with one kept Undo copy. */
  saveShoppingOrder: (next: ShoppingOrderState) => ShoppingOrderChange | null;
  /** Adds a one-off manual extra to the shopping list. */
  addShoppingExtra: (input: ShoppingExtraInput) => { extra: ManualShoppingExtra; index: number } | null;
  /** Removes a manual shopping extra and returns it for Undo. */
  removeShoppingExtra: (extraId: string) => { extra: ManualShoppingExtra; index: number } | null;
  /** Applies a validated bulk stock and expiry edit across active Food items. */
  bulkEditPantryItems: (input: BulkPantryEditInput) => BulkPantryEditOutcome;
  /** Applies a previewed merge of same-name, same-unit active Food rows. */
  mergePantryItems: (preview: PantryMergePreviewOk) => PantryMergeOutcome;
  /** Applies a previewed merge of same-title, same-type, same-unit active cards. */
  mergeCards: (preview: CardMergePreviewOk) => CardMergeOutcome<PantryDataState>;
  /** Offline use-it-up week plan, stored beside Pantry sections. */
  weekPlan: PantryWeekPlan;
  planPantryWeek: () => PantryWeekPlanOutcome<PantryDataState>;
  assignPantryWeekItem: (itemId: string, dayKey: string) => PantryWeekPlanOutcome<PantryDataState>;
  /** Adds any stocked Pantry food row to a chosen day by hand. */
  addPantryWeekItem: (itemId: string, dayKey: string) => PantryWeekPlanOutcome<PantryDataState>;
  /** Removes one planned row from its day by hand. */
  removePantryWeekItem: (itemId: string) => PantryWeekPlanOutcome<PantryDataState>;
  /** Swaps one planned row for another stocked Pantry item. */
  replacePantryWeekItem: (itemId: string, replacementItemId: string) => PantryWeekPlanOutcome<PantryDataState>;
  /** Swaps every row and the servings between two days. */
  swapPantryWeekDays: (dayA: string, dayB: string) => PantryWeekPlanOutcome<PantryDataState>;
  /** Sets servings (1 to 12) for one planned day and scales missing ingredients. */
  setPantryWeekServings: (dayKey: string, servings: number) => PantryWeekPlanOutcome<PantryDataState>;
  /** Copies this week's days and servings into next week. */
  copyPantryWeekToNextWeek: () => PantryWeekPlanOutcome<PantryDataState>;
  addWeekPlanMissing: () => PantryWeekPlanOutcome<PantryDataState>;
  /** Marks one planned day Cooked: lowers stock, logs history, and clears the day. */
  cookPantryWeekDay: (dayKey: string) => PantryWeekPlanOutcome<PantryDataState>;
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
  /** Token of the kept shopping trip summary, or null when none is active. */
  getShoppingTripUndoToken: () => string | null;
  /** Undoes the kept shopping trip summary with token safety. */
  undoShoppingTripSummary: (expectedToken?: string) => KeptUndoOutcome;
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
  /** Refuses with -1 when an active safety copy needs replacement confirmation. */
  loadDemo: (options?: { replaceSafety?: boolean }) => number;
  /** Refuses when an active safety copy needs replacement confirmation, or returns false when no safety copy could be saved. */
  resetAll: (options?: { replaceSafety?: boolean }) => boolean;
  /** The one 24-hour safety copy kept before Reset All or Load Demo. */
  safetyUndo: SafetyUndoSummary | null;
  undoSafety: (expectedToken?: string) => boolean;
  getSafetyUndoToken: () => string | null;
  exportBackup: (device?: string | null) => BackupExport;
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

/** For parts that can render in a standalone card without the app provider. */
export function useOptionalApp(): AppContextValue | null {
  return React.useContext(AppContext);
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<PersistedState>(() => emptyPersistedState());
  const [hydrated, setHydrated] = React.useState(false);
  const [shoppingTripCopy, setShoppingTripCopy] = React.useState<ShoppingTripSummaryRecord | null>(null);
  const {
    restockState,
    itemHistory,
    shoppingState,
    shoppingExtras,
    hydrate: hydratePantry,
    getSections: getPantrySections,
    setSections: setPantrySections,
    clearLocal: clearPantryLocal,
  } = usePantryStore();
  const {
    weekPlan,
    getWeekPlan,
    setWeekPlan,
    hydrate: hydrateWeekPlan,
    clearLocal: clearWeekPlanLocal,
  } = usePantryWeekPlanStore();
  const {
    shoppingOrder,
    getShoppingOrder,
    setShoppingOrder,
    hydrate: hydrateShoppingOrder,
    clearLocal: clearShoppingOrderLocal,
  } = useShoppingOrderStore();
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
  // The state that local storage already has, either loaded on mount or saved since.
  const persistedStateRef = React.useRef<PersistedState | null>(null);

  /** Replaces everything at once, for a restore, a reset, or a change from another tab. */
  const replaceState = React.useCallback((next: PersistedState) => {
    stateRef.current = next;
    setState(next);
  }, []);
  /** One action by the person. Cards it removes are remembered as deleted. */
  const commit = React.useCallback((next: PersistedState) => {
    rememberDeletedCards(stateRef.current.items, next.items);
    replaceState(next);
  }, [replaceState]);
  const focusHistoryAccess = React.useMemo(
    () => ({
      getFocusEntries: (): FocusLogEntry[] =>
        parseFocusLog(readBrowserStorageValue(FOCUS_LOG_STORAGE_KEY)),
      setFocusEntries: (entries: FocusLogEntry[]): void => {
        restoreBrowserStorageValue(FOCUS_LOG_STORAGE_KEY, serializeFocusLog(entries));
      },
    }),
    [],
  );
  const tripArchiveAccess = React.useMemo(
    () => ({
      getTripArchiveEntries: (): ShoppingTripArchiveEntry[] =>
        parseShoppingTripArchive(readBrowserStorageValue(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)).entries,
      setTripArchiveEntries: (entries: ShoppingTripArchiveEntry[]): boolean => {
        const raw = serializeShoppingTripArchive({ version: 1, entries });
        const ok = writeLocalStorageValue(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, raw, {
          warnLabel: "[daystack] Could not save the shopping trip archive.",
        });
        if (ok) notifyBrowserStorageKey(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, raw);
        return ok;
      },
    }),
    [],
  );
  const { readPantryData, applyPantryData } = usePantryDataAccess({
    stateRef,
    commit,
    getPantrySections,
    setPantrySections,
    getWeekPlan,
    setWeekPlan,
    getShoppingOrder,
    setShoppingOrder,
  });
  const clearUndoAccess = React.useMemo(
    () => ({
      getReviewEntries: getReviewLogEntries,
      setReviewEntries: setReviewLogEntries,
      getReminderEntries,
      setReminderEntries,
      getItemHistoryEntries: () => parseItemHistory(readBrowserStorageValueStrict(ITEM_HISTORY_STORAGE_KEY)),
      setItemHistoryEntries: (entries: ItemHistoryEntry[]) => {
        const raw = serializeItemHistory(entries);
        const ok = writeLocalStorageValue(ITEM_HISTORY_STORAGE_KEY, raw, { warnLabel: "[daystack] Could not save item history." });
        if (ok) notifyBrowserStorageKey(ITEM_HISTORY_STORAGE_KEY, raw);
        return ok;
      },
      ...focusHistoryAccess,
      ...tripArchiveAccess,
    }),
    [
      getReviewLogEntries,
      setReviewLogEntries,
      getReminderEntries,
      setReminderEntries,
      focusHistoryAccess,
      tripArchiveAccess,
    ],
  );
  const toastContext = useOptionalToast();
  React.useEffect(() => {
    if (!toastContext) return;
    setStorageFullListener((notice) => {
      toastContext.toast({
        title: notice.title,
        description: notice.description,
        tone: "danger",
      });
    });
    return () => setStorageFullListener(null);
  }, [toastContext]);
  const handleKeptUndoSaveFailed = React.useCallback(() => {
    notifyStorageFull(KEPT_UNDO_STORAGE_FULL_TITLE);
  }, []);
  // One engine instance owns every kept Undo slot for the whole app.
  const keptUndoSlots = useKeptUndoSlots({
    readPantryData,
    applyPantryData,
    clearAccess: clearUndoAccess,
    onSaveFailed: handleKeptUndoSaveFailed,
  });
  const {
    reviewLogUndo,
    reminderHistoryUndo,
    focusHistoryUndo,
    shoppingTripArchiveUndo,
    itemHistoryClearUndo,
    clearItemHistory,
    clearReviewLog,
    clearReminderHistory,
    recordFocusHistoryClear,
    clearTripArchive,
    clearKeptUndos: clearKeptClearUndos,
  } = useKeptClearUndoApi(keptUndoSlots, clearUndoAccess);
  const {
    recorder: pantryKeptUndoRecorder,
    keptActionInfo,
    undoKeptAction,
    getKeptActionToken,
    clearKeptPantryUndos,
  } = useKeptPantryUndoApi(keptUndoSlots);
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
    undoWithReason: undoRestoreWithReason,
    getToken: getRestoreUndoToken,
  } = useRestoreUndo({
    stateRef,
    commit: replaceState,
    getPantrySections,
    setPantrySections,
    setWeekPlan,
    setShoppingOrder,
    getReminderEntries,
    setReminderEntries,
    getReviewEntries: getReviewLogEntries,
    setReviewEntries: setReviewLogEntries,
    clearKeptUndos,
    onSaveFailed: handleKeptUndoSaveFailed,
  });
  const {
    info: safetyUndo,
    capture: captureSafetyUndo,
    save: saveSafetyUndo,
    undo: undoSafety,
    undoWithReason: undoSafetyWithReason,
    getToken: getSafetyUndoToken,
    hasActiveCopy: hasActiveSafetyCopy,
  } = useSafetyUndo({
    stateRef,
    commit: replaceState,
    getPantrySections,
    setPantrySections,
    getReminderEntries,
    setReminderEntries,
    getReviewEntries: getReviewLogEntries,
    setReviewEntries: setReviewLogEntries,
    getWeekPlan,
    setWeekPlan,
    getShoppingOrder,
    setShoppingOrder,
    clearKeptUndos,
    onSaveFailed: handleKeptUndoSaveFailed,
  });
  const { exportBackup, createRestoreSession, applyRestore } = useBackupTools({
    stateRef,
    commit: replaceState,
    getPantrySections,
    setPantrySections,
    setWeekPlan,
    setShoppingOrder,
    getReminderEntries,
    setReminderEntries,
    getReviewEntries: getReviewLogEntries,
    setReviewEntries: setReviewLogEntries,
    clearKeptUndos,
    captureRestoreUndo,
    saveRestoreUndo,
  });
  useDailyCopyRunner({ hydrated, stateRef, exportBackup });
  useBackupFolderRunner({ hydrated, stateRef, exportBackup });
  const pantryActions = usePantryActions({
    stateRef,
    commit,
    getPantrySections,
    setPantrySections,
    getWeekPlan,
    setWeekPlan,
    getShoppingOrder,
    setShoppingOrder,
    keptUndo: pantryKeptUndoRecorder,
  });

  const getShoppingTripUndoToken = React.useCallback((): string | null => {
    try {
      // Parse without removing: Undo all needs the expired value to report its expiry reason.
      return parseShoppingTripSummary(readBrowserStorageValue(SHOPPING_TRIP_SUMMARY_STORAGE_KEY), new Date())?.completedAt ?? null;
    } catch {
      return null;
    }
  }, []);

  /** Undoes the kept shopping trip summary only when its token still matches. */
  const undoShoppingTripSummary = React.useCallback(
    (expectedToken?: string): KeptUndoOutcome => {
      const storage = getBrowserUndoStorage();
      if (!storage) return { undone: false, reason: "unavailable" };
      const now = new Date();
      const raw = readBrowserStorageValue(SHOPPING_TRIP_SUMMARY_STORAGE_KEY);
      const stored = loadStoredShoppingTripSummary(storage, now);
      if (!stored) {
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as { completedAt?: unknown };
            const completedAt =
              typeof parsed.completedAt === "string"
                ? new Date(parsed.completedAt).getTime()
                : NaN;
            if (
              Number.isFinite(completedAt) &&
              completedAt + SHOPPING_TRIP_SUMMARY_TTL_MS <= now.getTime()
            ) {
              return { undone: false, reason: "expired" };
            }
          } catch {
            // A bad summary is reported as changed.
          }
          return { undone: false, reason: "changed" };
        }
        return { undone: false, reason: "missing" };
      }
      if (expectedToken !== undefined && stored.completedAt !== expectedToken) {
        return { undone: false, reason: "replaced" };
      }
      if (!pantryActions.undoShoppingTrip(stored.summary.undo)) {
        return { undone: false, reason: "changed" };
      }
      clearStoredShoppingTripDraft();
      persistStoredShoppingTripSummary(storage, null);
      // The archived trip row follows the trip Undo, whether it came from the toast, notice, or Recovery.
      const archive = parseShoppingTripArchive(readBrowserStorageValue(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY));
      const nextArchive = removeShoppingTripFromArchive(archive, stored.completedAt);
      if (nextArchive.entries.length !== archive.entries.length) {
        const rawArchive = serializeShoppingTripArchive(nextArchive);
        const savedArchive = writeLocalStorageValue(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, rawArchive, {
          warnLabel: "[daystack] Could not update the shopping trip archive after Undo.",
        });
        if (savedArchive) notifyBrowserStorageKey(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, rawArchive);
      }
      return { undone: true };
    },
    [pantryActions],
  );

  const undoKeptCopy = React.useCallback(
    (id: KeptUndoRecoveryId, expectedToken?: string): KeptUndoOutcome => {
      if (id === "restore") return undoRestoreWithReason(expectedToken);
      if (id === "shoppingTrip") return undoShoppingTripSummary(expectedToken);
      if (id === "safety") return undoSafetyWithReason(expectedToken);
      return keptUndoSlots.undoWithReason(id, expectedToken);
    },
    [undoRestoreWithReason, undoShoppingTripSummary, undoSafetyWithReason, keptUndoSlots.undoWithReason],
  );

  const getKeptUndoCopyToken = React.useCallback(
    (id: KeptUndoRecoveryId): string | null => {
      if (id === "restore") return getRestoreUndoToken();
      if (id === "shoppingTrip") return getShoppingTripUndoToken();
      if (id === "safety") return getSafetyUndoToken();
      return keptUndoSlots.token(id);
    },
    [getRestoreUndoToken, getShoppingTripUndoToken, getSafetyUndoToken, keptUndoSlots.token],
  );

  const getKeptUndoCopyMeta = React.useCallback(
    (id: KeptUndoRecoveryId): KeptUndoCopyMeta | null => {
      if (id === "restore") {
        try {
          const stored = loadStoredRestoreUndo(getBrowserUndoStorage(), new Date());
          return stored ? restoreKeptUndoCopyMeta(restoreUndoSummary(stored)) : null;
        } catch {
          return null;
        }
      }
      if (id === "shoppingTrip") {
        try {
          const stored = loadStoredShoppingTripSummary(getBrowserUndoStorage(), new Date());
          return stored ? shoppingTripKeptUndoCopyMeta(stored) : null;
        } catch {
          return null;
        }
      }
      if (id === "safety") {
        try {
          const stored = loadStoredSafetyUndo(getBrowserUndoStorage(), new Date());
          return stored ? safetyKeptUndoCopyMeta(safetyUndoSummary(stored)) : null;
        } catch {
          return null;
        }
      }
      return keptUndoSlots.copyMeta(id);
    },
    [keptUndoSlots.copyMeta],
  );

  const keptUndoActiveCopies = React.useMemo<KeptUndoActiveCopy[]>(() => {
    const now = new Date();
    const list: KeptUndoActiveCopy[] = [...keptUndoSlots.copies];
    if (restoreUndo) {
      const token = getRestoreUndoToken();
      if (token) {
        const storedRestore = loadStoredRestoreUndo(getBrowserUndoStorage(), now);
        list.push({
          id: "restore",
          token,
          savedAt: restoreUndo.savedAt,
          expiresAt: restoreUndo.expiresAt,
          fingerprint: storedRestore
            ? keptUndoContentFingerprint("restore", storedRestore)
            : "",
          copy: restoreKeptUndoCopyMeta(restoreUndo),
        });
      }
    }
    if (shoppingTripCopy && isShoppingTripSummaryActive(shoppingTripCopy, now)) {
      list.push({
        id: "shoppingTrip",
        token: shoppingTripCopy.completedAt,
        savedAt: shoppingTripCopy.completedAt,
        expiresAt: shoppingTripSummaryExpiresAt(shoppingTripCopy),
        fingerprint: keptUndoContentFingerprint("shoppingTrip", shoppingTripCopy),
        copy: shoppingTripKeptUndoCopyMeta(shoppingTripCopy),
      });
    }
    const safetyToken = getSafetyUndoToken();
    if (safetyUndo && safetyToken) {
      let storedSafety: SafetyUndoRecord | null = null;
      try {
        storedSafety = loadStoredSafetyUndo(getBrowserUndoStorage(), now);
      } catch {
        storedSafety = null;
      }
      list.push({
        id: "safety",
        token: safetyToken,
        savedAt: safetyUndo.savedAt,
        expiresAt: safetyUndo.expiresAt,
        fingerprint: storedSafety ? keptUndoContentFingerprint("safety", storedSafety) : "",
        copy: safetyKeptUndoCopyMeta(safetyUndo),
      });
    }
    return list.sort(compareKeptUndoNewestFirst);
  }, [
    keptUndoSlots.copies,
    restoreUndo,
    getRestoreUndoToken,
    shoppingTripCopy,
    safetyUndo,
    getSafetyUndoToken,
  ]);

  const liveKeptCopies = React.useCallback(
    (now: Date): KeptUndoActiveCopy[] => {
      const list: KeptUndoActiveCopy[] = [...keptUndoSlots.liveCopies(now)];
      const storage = getBrowserUndoStorage();
      let storedRestore: RestoreUndoRecord | null = null;
      try {
        storedRestore = loadStoredRestoreUndo(storage, now);
      } catch {
        storedRestore = null;
      }
      const restoreToken = getRestoreUndoToken();
      if (storedRestore && restoreToken) {
        const summary = restoreUndoSummary(storedRestore);
        list.push({
          id: "restore",
          token: restoreToken,
          savedAt: summary.savedAt,
          expiresAt: summary.expiresAt,
          fingerprint: keptUndoContentFingerprint("restore", storedRestore),
          copy: restoreKeptUndoCopyMeta(summary),
        });
      }
      let storedTrip: ShoppingTripSummaryRecord | null = null;
      try {
        storedTrip = loadStoredShoppingTripSummary(storage, now);
      } catch {
        storedTrip = null;
      }
      if (storedTrip) {
        list.push({
          id: "shoppingTrip",
          token: storedTrip.completedAt,
          savedAt: storedTrip.completedAt,
          expiresAt: shoppingTripSummaryExpiresAt(storedTrip),
          fingerprint: keptUndoContentFingerprint("shoppingTrip", storedTrip),
          copy: shoppingTripKeptUndoCopyMeta(storedTrip),
        });
      }
      let storedSafety: SafetyUndoRecord | null = null;
      try {
        storedSafety = loadStoredSafetyUndo(storage, now);
      } catch {
        storedSafety = null;
      }
      const safetyToken = getSafetyUndoToken();
      if (storedSafety && safetyToken) {
        const summary = safetyUndoSummary(storedSafety);
        list.push({
          id: "safety",
          token: safetyToken,
          savedAt: summary.savedAt,
          expiresAt: summary.expiresAt,
          fingerprint: keptUndoContentFingerprint("safety", storedSafety),
          copy: safetyKeptUndoCopyMeta(summary),
        });
      }
      return list.sort(compareKeptUndoNewestFirst);
    },
    [keptUndoSlots.liveCopies, getRestoreUndoToken, getSafetyUndoToken],
  );

  const undoNewestKeptCopy = React.useCallback(
    (expectedToken?: string): KeptUndoOutcome => {
      const newest = liveKeptCopies(new Date())[0] ?? null;
      if (!newest) {
        if (expectedToken !== undefined) {
          // The newest copy may have been cleared by a data change or expiry;
          // report that slot's saved reason instead of generic missing.
          const separator = expectedToken.indexOf(":");
          if (separator > 0) {
            const clearedReason = keptUndoSlots.clearedReasonForToken(
              expectedToken.slice(0, separator),
              expectedToken.slice(separator + 1),
            );
            if (clearedReason) return { undone: false, reason: clearedReason };
          }
        }
        return { undone: false, reason: "missing" };
      }
      if (expectedToken !== undefined && keptUndoCopyToken(newest) !== expectedToken) {
        return { undone: false, reason: "replaced" };
      }
      return undoKeptCopy(newest.id, newest.token);
    },
    [liveKeptCopies, undoKeptCopy, keptUndoSlots.clearedReasonForToken],
  );

  const undoAllKeptCopies = React.useCallback(
    (command: readonly KeptUndoAllCommand[]): KeptUndoAllResult => {
      const list: KeptUndoAllCommand[] = command.map((entry) => ({ ...entry }));
      list.sort(compareKeptUndoNewestFirst);
      let undone = 0;
      for (const entry of list) {
        const outcome: KeptUndoOutcome =
          entry.token !== null
            ? undoKeptCopy(entry.id, entry.token)
            : entry.id === "shoppingTrip"
              ? undoShoppingTripSummary()
              : entry.id === "restore"
                ? undoRestoreWithReason()
                : entry.id === "safety"
                  ? undoSafetyWithReason()
                  : { undone: false, reason: "missing" };
        if (!outcome.undone) {
          return {
            undone,
            total: list.length,
            stopped: { id: entry.id, savedAt: entry.savedAt, outcome },
          };
        }
        undone += 1;
      }
      return { undone, total: list.length };
    },
    [undoKeptCopy, undoShoppingTripSummary, undoRestoreWithReason, undoSafetyWithReason],
  );

  // Runs before every store loads: keep the original of each damaged section and leave its readable rows.
  React.useLayoutEffect(() => {
    try {
      for (const writes of damagedOriginalWrites(readBrowserStorageValueStrict)) replaceBrowserStorageValues(writes);
    } catch {
      // Blocked storage is handled by each store.
    }
  }, []);

  // Load once from local storage after mount, so server and client HTML match.
  React.useEffect(() => {
    let loaded: PersistedState | null = null;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      // A daily copy from before the cards went missing must not be replaced by newer, emptier ones.
      if (!raw) void dailyCopyStore.hold();
      loaded = parsePersisted(raw, new Date());
      if (!loaded && raw) {
        // One bad card must not hide the rest. The next save replaces this text, so keep the original first.
        loaded = recoverPersisted(raw, new Date()).state;
        if (window.localStorage.getItem(DAMAGED_CARDS_STORAGE_KEY) === null) {
          writeBrowserStorageQuietly(DAMAGED_CARDS_STORAGE_KEY, raw);
        }
      }
    } catch {
      loaded = null;
    }
    const next = loaded ?? emptyPersistedState();
    persistedStateRef.current = next;
    stateRef.current = next;
    setState(next);
    hydrateReviewLog();
    hydrateReminderHistory();
    hydratePantry();
    hydrateWeekPlan();
    hydrateShoppingOrder();
    setHydrated(true);
  }, [hydrateReviewLog, hydrateReminderHistory, hydratePantry, hydrateWeekPlan, hydrateShoppingOrder]);

  // Drop kept copies that can no longer restore after any card, stock, or status change.
  React.useEffect(() => {
    if (!hydrated) return;
    pantryKeptUndoRecorder.pruneStale({
      items: state.items,
      restockState,
      itemHistory,
      shoppingState,
      shoppingExtras,
      weekPlan,
      shoppingOrder,
    });
  }, [
    hydrated,
    state.items,
    restockState,
    itemHistory,
    shoppingState,
    shoppingExtras,
    weekPlan,
    shoppingOrder,
    pantryKeptUndoRecorder,
  ]);

  // Persist on every change after hydration, but not the first load by itself.
  const persistState = React.useCallback((next: PersistedState) => {
    if (next === persistedStateRef.current) return;
    const saved = writeLocalStorageValue(STORAGE_KEY, serializePersisted(next), {
      warnLabel: "[daystack] Could not save to local storage.",
    });
    if (saved) persistedStateRef.current = next;
  }, []);
  React.useEffect(() => {
    if (hydrated) persistState(state);
  }, [state, hydrated, persistState]);

  // The effect above runs after the screen is drawn. Leaving right after a tap must not lose the change.
  React.useEffect(() => {
    if (!hydrated) return;
    const flush = () => persistState(stateRef.current);
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [hydrated, persistState]);

  // Keep multiple tabs in sync. Card and Pantry section storage events also
  // prune kept copies here when another tab changed cards or stock.
  React.useEffect(() => {
    const pantryKeys = new Set(
      PANTRY_SECTION_NAMES.map((section) => pantrySectionStorageKey(section)),
    );
    const onStorage = (event: StorageEvent) => {
      if (!event.key) return;
      let items = stateRef.current.items;
      if (event.key === STORAGE_KEY) {
        if (!event.newValue) return;
        const parsed = parsePersisted(event.newValue, new Date());
        if (!parsed) return;
        replaceState(parsed);
        items = parsed.items;
      } else if (!pantryKeys.has(event.key)) {
        return;
      }
      pantryKeptUndoRecorder.pruneStale({
        items,
        ...getPantrySections(),
        weekPlan: getWeekPlan(),
        shoppingOrder: getShoppingOrder(),
      });
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [replaceState, pantryKeptUndoRecorder, getPantrySections, getWeekPlan, getShoppingOrder]);

  // Clear the kept shopping trip summary at its 24-hour end even when Pantry
  // is not mounted. Startup also removes an expired stored summary.
  React.useEffect(() => {
    let timer: number | null = null;
    const schedule = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      let record: ShoppingTripSummaryRecord | null = null;
      try {
        record = loadStoredShoppingTripSummary(window.localStorage, new Date());
      } catch {
        record = null;
      }
      setShoppingTripCopy(record);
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
        const payload = createReviewBulkMoveUndoPayload(
          current.items,
          outcome.items,
          outcome.moved,
        );
        if (payload) pantryKeptUndoRecorder.record("reviewBulkMove", payload);
      }
      return outcome.moved;
    },
    [commit, appendReviewLog, pantryKeptUndoRecorder],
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
        const payload = createReviewBulkMoveUndoPayload(
          current.items,
          outcome.items,
          outcome.moved,
        );
        if (payload) pantryKeptUndoRecorder.record("reviewBulkMove", payload);
      }
      return outcome.moved;
    },
    [commit, appendReviewLog, pantryKeptUndoRecorder],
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
    persistClearedUndoSnapshot(getBrowserUndoStorage(), null);
    persistStoredSkippedUndoAllCopies(getBrowserUndoStorage(), []);
    persistStoredPendingUndoAll(getBrowserSessionStorage(), null);
    clearRestoreUndo();
    clearReviewLogLocal();
    clearReminderLocal();
    clearPantryLocal(options);
    clearWeekPlanLocal();
    clearShoppingOrderLocal();
    clearStoredShoppingTripDraft();
    clearStoredShoppingTripSummary();
    clearBrowserStorageValue(BACKUP_HEALTH_STORAGE_KEY);
  }, [
    clearKeptUndos,
    clearRestoreUndo,
    clearReviewLogLocal,
    clearReminderLocal,
    clearPantryLocal,
    clearWeekPlanLocal,
    clearShoppingOrderLocal,
  ]);

  const {
    toggleResetStep,
    loadDemo: performLoadDemo,
    resetAll: performResetAll,
  } = useResetAndDemo({
    stateRef,
    commit: replaceState,
    clearLocalData: clearLocalLogs,
  });

  /** Saves the single safety copy before replacing cards or sections. */
  const saveSafetyBeforeAction = React.useCallback(
    (kind: "reset" | "demo"): boolean => {
      try {
        const record = captureSafetyUndo(kind);
        return saveSafetyUndo(record);
      } catch (error) {
        console.warn("[daystack] Could not capture the safety Undo snapshot.", error);
        return false;
      }
    },
    [captureSafetyUndo, saveSafetyUndo],
  );

  // The normal clears do not reach damaged text or kept originals.
  const archiveAndDamagedClears = React.useCallback(() => {
    const keys = new Set([
      WEEK_DIGEST_ARCHIVE_STORAGE_KEY,
      SHOPPING_TRIP_ARCHIVE_STORAGE_KEY,
      ...findAllDamagedData(readBrowserStorageValue).map((section) => section.key),
    ]);
    return [...keys].map((key) => ({ key, value: null }));
  }, []);

  const loadDemo = React.useCallback(
    (options?: { replaceSafety?: boolean }): number => {
      if (hasActiveSafetyCopy() && !options?.replaceSafety) return -1;
      const previousSafety = readBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY);
      if (!saveSafetyBeforeAction("demo")) return -1;
      let rollbackFailed = false;
      if (!replaceBrowserStorageValues(archiveAndDamagedClears(), () => { rollbackFailed = true; })) {
        if (!rollbackFailed) {
          if (previousSafety !== null) restoreBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY, previousSafety);
          else clearBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY);
        }
        return -1;
      }
      return performLoadDemo();
    },
    [hasActiveSafetyCopy, saveSafetyBeforeAction, archiveAndDamagedClears, performLoadDemo],
  );

  const resetAll = React.useCallback(
    (options?: { replaceSafety?: boolean }): boolean => {
      if (hasActiveSafetyCopy() && !options?.replaceSafety) return false;
      const previousSafety = readBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY);
      if (!saveSafetyBeforeAction("reset")) return false;
      let rollbackFailed = false;
      if (!replaceBrowserStorageValues(archiveAndDamagedClears(), () => { rollbackFailed = true; })) {
        if (!rollbackFailed) {
          if (previousSafety !== null) restoreBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY, previousSafety);
          else clearBrowserStorageValue(SAFETY_UNDO_STORAGE_KEY);
        }
        return false;
      }
      performResetAll();
      void dailyCopyStore.clear();
      return true;
    },
    [hasActiveSafetyCopy, saveSafetyBeforeAction, archiveAndDamagedClears, performResetAll],
  );

  const value = React.useMemo<AppContextValue>(
    () => ({
      items: state.items,
      reset: state.reset,
      hydrated,
      ...pantryActions,
      keptActionInfo,
      undoKeptAction,
      getKeptActionToken,
      keptUndoActiveCopies,
      getKeptUndoCopyToken,
      getKeptUndoCopyMeta,
      undoKeptCopy,
      undoNewestKeptCopy,
      undoAllKeptCopies,
      getShoppingTripUndoToken,
      undoShoppingTripSummary,
      moveReviewToToday,
      rescheduleReview,
      reviewLog,
      reviewLogUndo,
      clearReviewLog,
      reminderHistory,
      reminderHistoryUndo,
      recordReminderEvents,
      clearReminderHistory,
      focusHistoryUndo,
      recordFocusHistoryClear,
      shoppingTripArchiveUndo,
      itemHistoryClearUndo,
      clearItemHistory,
      clearTripArchive,
      restockState,
      itemHistory,
      shoppingState,
      shoppingExtras,
      shoppingOrder,
      weekPlan,
      toggleResetStep,
      loadDemo,
      resetAll,
      safetyUndo,
      undoSafety,
      getSafetyUndoToken,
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
      keptActionInfo,
      undoKeptAction,
      getKeptActionToken,
      keptUndoActiveCopies,
      getKeptUndoCopyToken,
      getKeptUndoCopyMeta,
      undoKeptCopy,
      undoNewestKeptCopy,
      undoAllKeptCopies,
      getShoppingTripUndoToken,
      undoShoppingTripSummary,
      moveReviewToToday,
      rescheduleReview,
      reviewLog,
      reviewLogUndo,
      clearReviewLog,
      reminderHistory,
      reminderHistoryUndo,
      recordReminderEvents,
      clearReminderHistory,
      focusHistoryUndo,
      recordFocusHistoryClear,
      shoppingTripArchiveUndo,
      itemHistoryClearUndo,
      clearItemHistory,
      clearTripArchive,
      restockState,
      itemHistory,
      shoppingState,
      shoppingExtras,
      shoppingOrder,
      weekPlan,
      toggleResetStep,
      loadDemo,
      resetAll,
      safetyUndo,
      undoSafety,
      getSafetyUndoToken,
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
