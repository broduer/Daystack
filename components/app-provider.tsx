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
import { finishDueReminderItem, snoozeDueReminderItem } from "@/lib/due-reminders";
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

interface AppContextValue {
  items: Item[];
  reset: ResetState;
  hydrated: boolean;
  addItems: (drafts: ItemDraft[], source: ItemSource) => Item[];
  completeItem: (id: string) => CompleteResult | null;
  undoComplete: (id: string, spawnedId: string | null) => void;
  snoozeDueReminder: (id: string) => Item | null;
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
  const stateRef = React.useRef<PersistedState>(state);
  const reviewLogRef = React.useRef<ReviewMoveLogEntry[]>([]);
  const lastClearedReviewLogRef = React.useRef<ReviewMoveLogEntry[]>([]);

  const commit = React.useCallback((next: PersistedState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const replaceReviewLog = React.useCallback((next: ReviewMoveLogEntry[]) => {
    reviewLogRef.current = next;
    setReviewLog(next);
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
    setHydrated(true);
  }, [replaceReviewLog]);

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

  // Keep multiple tabs in sync.
  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === REVIEW_MOVE_LOG_STORAGE_KEY) {
        replaceReviewLog(parseReviewMoveLog(event.newValue));
        return;
      }
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      const parsed = parsePersisted(event.newValue, new Date());
      if (parsed) commit(parsed);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [commit, replaceReviewLog]);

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
      notifyConnectorEvent("item.completed", outcome.completed, now);
      return {
        title: target.title,
        spawnedId: outcome.next?.id ?? null,
        nextDate: outcome.next?.dueAt ?? outcome.next?.expiresAt ?? null,
      };
    },
    [commit],
  );

  const snoozeDueReminder = React.useCallback(
    (id: string): Item | null => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id);
      if (!target) return null;
      const now = new Date();
      const updated = snoozeDueReminderItem(target, now);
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
      const outcome = applyCardEdit(target, input, new Date());
      if (!outcome.ok) return outcome;
      const items = current.items.map((item) => (item.id === id ? outcome.item : item));
      commit({ ...current, items });
      return outcome;
    },
    [commit],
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

  const adjustQuantity = React.useCallback(
    (id: string, delta: number) => {
      const current = stateRef.current;
      const items = current.items.map((item) =>
        item.id === id
          ? { ...item, quantity: Math.min(999, Math.max(0, Math.round((item.quantity + delta) * 100) / 100)) }
          : item,
      );
      commit({ ...current, items });
    },
    [commit],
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

  const loadDemo = React.useCallback((): number => {
    const now = new Date();
    const items = createSeedItems(now);
    commit({ items, reset: emptyReset(now) });
    lastClearedReviewLogRef.current = [];
    replaceReviewLog([]);
    return items.length;
  }, [commit, replaceReviewLog]);

  const resetAll = React.useCallback(() => {
    const now = new Date();
    commit({ items: [], reset: emptyReset(now) });
    lastClearedReviewLogRef.current = [];
    replaceReviewLog([]);
  }, [commit, replaceReviewLog]);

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
      lastClearedReviewLogRef.current = [];
      replaceReviewLog([]);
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
    [commit, replaceReviewLog],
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
