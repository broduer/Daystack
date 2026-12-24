"use client";

import * as React from "react";
import type { CardEditInput, CardEditOutcome } from "@/lib/card-edit";
import { notifyConnectorEvent } from "@/lib/connectors";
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
    (id: string, options?: { keepUndo?: boolean }): CompleteResult | null => {
      const now = new Date();
      const outcome = completePantryItem(readPantryData(), id, now, uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      if (options?.keepUndo !== false) {
        keptUndo?.recordCardComplete({
          completedItem: outcome.result.completedItem,
          spawnedItem: outcome.result.spawnedItem,
          historyEntryId: outcome.result.historyEntryId,
          spawnedHistoryEntryId: outcome.result.spawnedHistoryEntryId,
        });
      }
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
      const until = addDays(startOfDay(now), 1);
      until.setHours(8, 0, 0, 0);
      const items = current.items.map((item) =>
        item.id === id
          ? { ...item, status: "snoozed" as const, snoozedUntil: until.toISOString() }
          : item,
      );
      commit({ ...current, items });
      keptUndo?.pruneStale(readPantryData());
      notifyConnectorEvent("item.snoozed", { ...target, status: "snoozed", snoozedUntil: until.toISOString() }, now);
      return until.toISOString();
    },
    [stateRef, commit, readPantryData, keptUndo],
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
      keptUndo?.pruneStale(readPantryData());
    },
    [stateRef, commit, readPantryData, keptUndo],
  );

  const splitItem = React.useCallback(
    (id: string): SplitResult | null => {
      const outcome = splitPantryItem(readPantryData(), id, new Date(), uid);
      if (!outcome.result) return null;
      applyPantryData(outcome.data);
      const originalAfter = outcome.data.items.find((item) => item.id === id);
      const firstStep = outcome.data.items.find((item) => item.id === outcome.result!.firstStepId);
      if (originalAfter && firstStep) {
        keptUndo?.recordCardSplit({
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
        keptUndo?.recordCardEdit(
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
          keptUndo?.recordRepeat(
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
          keptUndo?.recordRepeat(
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
          keptUndo?.recordRepeat(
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
      wakeItem,
      splitItem,
      undoSplit,
      updateItem,
      restoreItem,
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
      wakeItem,
      splitItem,
      undoSplit,
      updateItem,
      restoreItem,
      quickRepeatAction,
      changeQuickRepeatCycle,
      pauseQuickRepeatUntil,
      adjustQuantity,
    ],
  );
}
