"use client";

import * as React from "react";
import type { CardEditInput, CardEditOutcome } from "@/lib/card-edit";
import { notifyConnectorEvent } from "@/lib/connectors";
import type {
  BulkCardsUndoPayload,
  BulkCloseUndoEntry,
  BulkDeleteUndoEntry,
  BulkSnoozeUndoEntry,
} from "@/lib/kept-action-undo";
import { addDays, startOfDay } from "@/lib/dates";
import {
  DUE_REMINDER_ACTION_SNOOZE,
  snoozeDueReminderItem,
  type DueReminderSnoozeAction,
} from "@/lib/due-reminders";
import {
  adjustPantryQuantity,
  changePantryQuickRepeatCycle,
  completePantryItem,
  deletePantryItem,
  pausePantryQuickRepeat,
  quickRepeatPantryItem,
  recordAddedFoodHistory,
  restorePantryItem,
  splitPantryItem,
  undoCompletePantryItem,
  undoSplitPantryItem,
  updatePantryItem,
  type CompleteResult,
  type SplitResult,
} from "@/lib/pantry-actions";
import { normalizeDrafts } from "@/lib/parser";
import type {
  QuickRepeatAction,
  QuickRepeatCycleResult,
  QuickRepeatPauseResult,
  QuickRepeatResult,
} from "@/lib/repeat-actions";
import type { Item, ItemDraft, ItemSource, RepeatCycle } from "@/lib/types";
import { uid } from "@/lib/utils";
import {
  restorePantryItemFromHistory,
  type ItemHistoryRestoreOutcome,
} from "@/lib/item-history-restore";
import type { PantryActionDeps } from "@/components/pantry-action-types";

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

/** Card, Dump, quick-repeat, and stock edits for Pantry and Today. */
export function usePantryCoreActions({
  stateRef,
  commit,
  getPantrySections,
  setPantrySections,
  readPantryData,
  applyPantryData,
  keptUndo,
}: PantryActionDeps) {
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
    [stateRef, commit, getPantrySections, setPantrySections],
  );

  const completeItem = React.useCallback(
    (id: string): CompleteResult | null => {
      const now = new Date();
      const outcome = completePantryItem(readPantryData(), id, now, uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      keptUndo?.record("cardComplete", {
        completedItem: outcome.result.completedItem,
        spawnedItem: outcome.result.spawnedItem,
        historyEntryId: outcome.result.historyEntryId,
        spawnedHistoryEntryId: outcome.result.spawnedHistoryEntryId,
      });
      notifyConnectorEvent("item.completed", outcome.result.completedItem, now);
      return {
        title: outcome.result.title,
        spawnedId: outcome.result.spawnedId,
        nextDate: outcome.result.nextDate,
        historyEntryId: outcome.result.historyEntryId,
        spawnedHistoryEntryId: outcome.result.spawnedHistoryEntryId,
      };
    },
    [applyPantryData, readPantryData, keptUndo],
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
      keptUndo?.pruneStale(readPantryData());
      notifyConnectorEvent("item.snoozed", updated, now);
      return updated;
    },
    [stateRef, commit, readPantryData, keptUndo],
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
      const previous: Item = { ...target };
      const until = addDays(startOfDay(now), 1);
      until.setHours(8, 0, 0, 0);
      const after: Item = { ...target, status: "snoozed", snoozedUntil: until.toISOString() };
      const items = current.items.map((item) => (item.id === id ? after : item));
      commit({ ...current, items });
      keptUndo?.pruneStale(readPantryData());
      keptUndo?.record("cardSnooze", { kind: "snooze", itemId: id, previous, after });
      notifyConnectorEvent("item.snoozed", after, now);
      return until.toISOString();
    },
    [stateRef, commit, readPantryData, keptUndo],
  );

  const bulkCloseItems = React.useCallback(
    (ids: string[]): BulkCardsUndoPayload | null => {
      const now = new Date();
      let data = readPantryData();
      const entries: BulkCloseUndoEntry[] = [];
      const seen = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const outcome = completePantryItem(data, id, now, uid);
        if (!outcome.result) continue;
        data = outcome.data;
        entries.push({
          completedItem: outcome.result.completedItem,
          spawnedItem: outcome.result.spawnedItem,
          historyEntryId: outcome.result.historyEntryId,
          spawnedHistoryEntryId: outcome.result.spawnedHistoryEntryId,
        });
        notifyConnectorEvent("item.completed", outcome.result.completedItem, now);
      }
      if (entries.length === 0) return null;
      applyPantryData(data);
      const payload: BulkCardsUndoPayload = { kind: "close", entries };
      keptUndo?.record("bulkCards", payload);
      return payload;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const bulkSnoozeItems = React.useCallback(
    (ids: string[]): BulkCardsUndoPayload | null => {
      const current = stateRef.current;
      const now = new Date();
      const until = addDays(startOfDay(now), 1);
      until.setHours(8, 0, 0, 0);
      const untilIso = until.toISOString();
      let items = current.items;
      const entries: BulkSnoozeUndoEntry[] = [];
      const seen = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const before = items.find((item) => item.id === id);
        if (!before || before.status === "done") continue;
        const after: Item = { ...before, status: "snoozed", snoozedUntil: untilIso };
        items = items.map((item) => (item.id === id ? after : item));
        entries.push({ before, after });
        notifyConnectorEvent("item.snoozed", after, now);
      }
      if (entries.length === 0) return null;
      applyPantryData({ ...readPantryData(), items });
      const payload: BulkCardsUndoPayload = { kind: "snooze", entries };
      keptUndo?.record("bulkCards", payload);
      return payload;
    },
    [stateRef, applyPantryData, readPantryData, keptUndo],
  );

  const wakeItem = React.useCallback(
    (id: string): boolean => {
      const current = stateRef.current;
      const target = current.items.find((item) => item.id === id && item.status === "snoozed");
      if (!target) return false;
      const previous: Item = { ...target };
      const after: Item = { ...target, status: "open", snoozedUntil: null };
      const items = current.items.map((item) => (item.id === id ? after : item));
      commit({ ...current, items });
      keptUndo?.pruneStale(readPantryData());
      keptUndo?.record("cardSnooze", { kind: "wake", itemId: id, previous, after });
      return true;
    },
    [stateRef, commit, readPantryData, keptUndo],
  );

  const bulkDeleteItems = React.useCallback(
    (ids: string[]): BulkCardsUndoPayload | null => {
      const now = new Date();
      const before = readPantryData();
      const originalItems = before.items;
      let data = before;
      const entries: BulkDeleteUndoEntry[] = [];
      const seen = new Set<string>();
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        const target = originalItems.find((item) => item.id === id);
        if (!target) continue;
        const index = originalItems.findIndex((item) => item.id === id);
        const restockPurchases = before.restockState.purchases
          .filter((purchase) => purchase.itemId === id)
          .map((purchase) => ({ ...purchase }));
        const outcome = deletePantryItem(data, id, now, uid);
        if (!outcome.deleted) continue;
        data = outcome.data;
        entries.push({
          item: { ...target },
          index: Math.max(0, index),
          historyEntryId: outcome.historyEntryId,
          restockPurchases,
        });
      }
      if (entries.length === 0) return null;
      applyPantryData(data);
      const payload: BulkCardsUndoPayload = { kind: "delete", entries };
      keptUndo?.record("bulkCards", payload);
      return payload;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const splitItem = React.useCallback(
    (id: string): SplitResult | null => {
      const outcome = splitPantryItem(readPantryData(), id, new Date(), uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      const originalAfter = outcome.data.items.find((item) => item.id === id);
      const firstStep = outcome.data.items.find((item) => item.id === outcome.result!.firstStepId);
      if (originalAfter && firstStep) {
        keptUndo?.record("cardSplit", {
          originalId: id,
          firstStepId: outcome.result.firstStepId,
          previousEffort: outcome.result.previousEffort,
          historyEntryId: outcome.result.historyEntryId,
          originalAfter,
          firstStep,
        });
      }
      return outcome.result;
    },
    [applyPantryData, readPantryData, keptUndo],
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
      if (outcome.outcome.ok) {
        applyPantryData(outcome.data);
        keptUndo?.record(
          "cardEdit",
          {
            itemId: id,
            previous: outcome.outcome.previous,
            after: outcome.outcome.item,
            historyEntryIds: outcome.outcome.historyEntryIds ?? [],
          },
          outcome.outcome.item.title,
        );
      }
      return outcome.outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const restoreItem = React.useCallback(
    (previous: Item, historyEntryIds: string[] = []) => {
      applyPantryData(restorePantryItem(readPantryData(), previous, historyEntryIds, new Date()));
    },
    [applyPantryData, readPantryData],
  );

  const restoreItemFromHistory = React.useCallback(
    (entryId: string): ItemHistoryRestoreOutcome => {
      const outcome = restorePantryItemFromHistory(readPantryData(), entryId, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("itemHistoryRestore", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const quickRepeatAction = React.useCallback(
    (id: string, action: QuickRepeatAction): QuickRepeatResult | null => {
      const before = readPantryData();
      const previous = before.items.find((item) => item.id === id);
      const outcome = quickRepeatPantryItem(before, id, action, new Date(), uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      if (previous && outcome.result.changed) {
        const after = outcome.data.items.find((item) => item.id === id);
        if (after) {
          keptUndo?.record(
            "repeat",
            { kind: action, previous, after, historyEntryIds: outcome.historyEntryIds },
            previous.title,
          );
        }
      }
      return outcome.result;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const changeQuickRepeatCycle = React.useCallback(
    (id: string, cycle: RepeatCycle): (QuickRepeatCycleResult & { historyEntryIds: string[] }) | null => {
      const before = readPantryData();
      const previous = before.items.find((item) => item.id === id);
      const outcome = changePantryQuickRepeatCycle(before, id, cycle, new Date(), uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      if (previous && outcome.result.changed) {
        const after = outcome.data.items.find((item) => item.id === id);
        if (after) {
          keptUndo?.record(
            "repeat",
            {
              kind: "cycle",
              previous,
              after,
              historyEntryIds: outcome.result.historyEntryIds,
            },
            previous.title,
          );
        }
      }
      return outcome.result;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const pauseQuickRepeatUntil = React.useCallback(
    (id: string, dateKey: string): QuickRepeatPauseResult | null => {
      const before = readPantryData();
      const previous = before.items.find((item) => item.id === id);
      const outcome = pausePantryQuickRepeat(before, id, dateKey, new Date());
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      if (previous && outcome.result.changed) {
        const after = outcome.data.items.find((item) => item.id === id);
        if (after) {
          keptUndo?.record(
            "repeat",
            { kind: "pause-until", previous, after, historyEntryIds: [] },
            previous.title,
          );
        }
      }
      return outcome.result;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const adjustQuantity = React.useCallback(
    (id: string, delta: number) => {
      applyPantryData(adjustPantryQuantity(readPantryData(), id, delta, new Date(), uid));
    },
    [applyPantryData, readPantryData],
  );

  return React.useMemo(
    () => ({
      addItems,
      completeItem,
      snoozeDueReminder,
      undoComplete,
      snoozeItem,
      bulkCloseItems,
      bulkSnoozeItems,
      bulkDeleteItems,
      wakeItem,
      splitItem,
      undoSplit,
      updateItem,
      restoreItem,
      restoreItemFromHistory,
      quickRepeatAction,
      changeQuickRepeatCycle,
      pauseQuickRepeatUntil,
      adjustQuantity,
    }),
    [
      addItems,
      completeItem,
      snoozeDueReminder,
      undoComplete,
      snoozeItem,
      bulkCloseItems,
      bulkSnoozeItems,
      bulkDeleteItems,
      wakeItem,
      splitItem,
      undoSplit,
      updateItem,
      restoreItem,
      restoreItemFromHistory,
      quickRepeatAction,
      changeQuickRepeatCycle,
      pauseQuickRepeatUntil,
      adjustQuantity,
    ],
  );
}
