import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewMoveLog } from "../components/review-move-log";
import { ToastProvider } from "../components/ui/toast";
import { KEPT_UNDO_TTL_MS } from "../lib/kept-undo";
import {
  REMINDER_CLEAR_UNDO_STORAGE_KEY,
  clearStoredReminderClearUndo,
  createReminderClearUndoRecord,
  isReminderClearUndoActive,
  loadStoredReminderClearUndo,
  parseReminderClearUndo,
  persistStoredReminderClearUndo,
  serializeReminderClearUndo,
} from "../lib/reminder-clear-undo";
import {
  clearReminderHistory,
  reminderOccurrenceId,
  restoreReminderHistory,
  type ReminderHistoryEntry,
} from "../lib/reminder-history";
import {
  REVIEW_CLEAR_UNDO_STORAGE_KEY,
  clearStoredReviewClearUndo,
  createReviewClearUndoRecord,
  isReviewClearUndoActive,
  loadStoredReviewClearUndo,
  parseReviewClearUndo,
  persistStoredReviewClearUndo,
  serializeReviewClearUndo,
} from "../lib/review-clear-undo";
import {
  clearReviewMoveLog,
  restoreReviewMoveLog,
  type ReviewMoveLogEntry,
} from "../lib/review-log";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function logEntry(index: number, movedAt: Date): ReviewMoveLogEntry {
  return {
    id: `move-${index}`,
    movedAt: movedAt.toISOString(),
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
}

const DUE_AT = new Date(2026, 11, 24, 17, 0, 0).toISOString();

function reminderEntry(index: number, occurredAt: Date): ReminderHistoryEntry {
  return {
    id: reminderOccurrenceId(`card-${index}`, DUE_AT),
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    dueAt: DUE_AT,
    outcome: "shown",
    snoozedTo: null,
    occurredAt: occurredAt.toISOString(),
  };
}

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

describe("kept Undo for clears", () => {
  it("keeps a cleared review move log across a reload and restores it later", () => {
    const entries = [
      logEntry(2, NOW),
      logEntry(1, new Date(NOW.getTime() - 60_000)),
    ];
    const cancelled = clearReviewMoveLog(entries, false);
    expect(cancelled).toBe(entries);

    const cleared = clearReviewMoveLog(entries, true);
    expect(cleared).toEqual([]);
    const record = createReviewClearUndoRecord(entries, NOW);
    const storage = fakeStorage();
    persistStoredReviewClearUndo(storage, record);
    expect(storage.data.has(REVIEW_CLEAR_UNDO_STORAGE_KEY)).toBe(true);

    // A reload reads the snapshot again from storage and still offers Undo.
    const reloaded = loadStoredReviewClearUndo(storage, new Date(NOW.getTime() + 60 * 60 * 1000));
    expect(reloaded).not.toBeNull();
    expect(reloaded?.clearedAt).toBe(NOW.toISOString());
    expect(isReviewClearUndoActive(reloaded!, new Date(NOW.getTime() + 60 * 60 * 1000))).toBe(true);

    const newer = logEntry(3, new Date(NOW.getTime() + 30_000));
    const restored = restoreReviewMoveLog([newer], reloaded!.entries);
    expect(restored.map((entry) => entry.id)).toEqual(["move-3", "move-2", "move-1"]);
    clearStoredReviewClearUndo(storage);
    expect(storage.data.has(REVIEW_CLEAR_UNDO_STORAGE_KEY)).toBe(false);
  });

  it("keeps a cleared reminder history across a reload and restores it later", () => {
    const entries = [
      reminderEntry(2, NOW),
      reminderEntry(1, new Date(NOW.getTime() - 60_000)),
    ];
    const cancelled = clearReminderHistory(entries, false);
    expect(cancelled).toBe(entries);

    const cleared = clearReminderHistory(entries, true);
    expect(cleared).toEqual([]);
    const record = createReminderClearUndoRecord(entries, NOW);
    const storage = fakeStorage();
    persistStoredReminderClearUndo(storage, record);
    expect(storage.data.has(REMINDER_CLEAR_UNDO_STORAGE_KEY)).toBe(true);

    const reloaded = loadStoredReminderClearUndo(storage, new Date(NOW.getTime() + 60 * 60 * 1000));
    expect(reloaded).not.toBeNull();
    expect(reloaded?.entries.map((entry) => entry.itemId)).toEqual(["card-2", "card-1"]);
    expect(isReminderClearUndoActive(reloaded!, new Date(NOW.getTime() + 60 * 60 * 1000))).toBe(true);

    const newer = reminderEntry(3, new Date(NOW.getTime() + 30_000));
    const restored = restoreReminderHistory([newer], reloaded!.entries);
    expect(restored.map((entry) => entry.itemId)).toEqual(["card-3", "card-2", "card-1"]);
    clearStoredReminderClearUndo(storage);
    expect(storage.data.has(REMINDER_CLEAR_UNDO_STORAGE_KEY)).toBe(false);
  });

  it("expires the review clear snapshot at 24 hours and rejects bad or future values", () => {
    const entries = [logEntry(1, NOW)];
    const record = createReviewClearUndoRecord(entries, NOW);
    const storage = fakeStorage();
    persistStoredReviewClearUndo(storage, record);
    const exactExpiry = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);

    expect(
      loadStoredReviewClearUndo(storage, new Date(NOW.getTime() + KEPT_UNDO_TTL_MS - 1)),
    ).not.toBeNull();
    expect(loadStoredReviewClearUndo(storage, exactExpiry)).toBeNull();
    expect(storage.data.has(REVIEW_CLEAR_UNDO_STORAGE_KEY)).toBe(false);
    expect(
      parseReviewClearUndo(
        serializeReviewClearUndo(record),
        new Date(NOW.getTime() - 10 * 60 * 1000),
      ),
    ).toBeNull();
    expect(isReviewClearUndoActive(record, exactExpiry)).toBe(false);

    storage.data.set(REVIEW_CLEAR_UNDO_STORAGE_KEY, "{broken");
    expect(loadStoredReviewClearUndo(storage, NOW)).toBeNull();
    expect(storage.data.has(REVIEW_CLEAR_UNDO_STORAGE_KEY)).toBe(false);
  });

  it("expires the reminder clear snapshot at 24 hours and rejects bad or future values", () => {
    const entries = [reminderEntry(1, NOW)];
    const record = createReminderClearUndoRecord(entries, NOW);
    const storage = fakeStorage();
    persistStoredReminderClearUndo(storage, record);
    const exactExpiry = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);

    expect(
      loadStoredReminderClearUndo(storage, new Date(NOW.getTime() + KEPT_UNDO_TTL_MS - 1)),
    ).not.toBeNull();
    expect(loadStoredReminderClearUndo(storage, exactExpiry)).toBeNull();
    expect(storage.data.has(REMINDER_CLEAR_UNDO_STORAGE_KEY)).toBe(false);
    expect(
      parseReminderClearUndo(
        serializeReminderClearUndo(record),
        new Date(NOW.getTime() - 10 * 60 * 1000),
      ),
    ).toBeNull();
    expect(isReminderClearUndoActive(record, exactExpiry)).toBe(false);

    storage.data.set(REMINDER_CLEAR_UNDO_STORAGE_KEY, "{broken");
    expect(loadStoredReminderClearUndo(storage, NOW)).toBeNull();
    expect(storage.data.has(REMINDER_CLEAR_UNDO_STORAGE_KEY)).toBe(false);
  });

  it("shows cleared move log text in an empty move log without a local notice", () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(ReviewMoveLog, {
          entries: [],
          keptUndo: { count: 2, clearedAt: NOW.toISOString(), expiresAt: NOW.getTime() + KEPT_UNDO_TTL_MS },
          onClear: () => undefined,
          onUndoClear: () => ({ undone: true }),
          getUndoToken: () => null,
        }),
      ),
    );
    expect(markup).toContain("Move log cleared. The last clear is kept for Undo for 24 hours.");
    // The shared kept notice now sits above every screen, so this panel has no duplicate.
    expect(markup).not.toContain("2 cleared moves are kept for Undo for 24 hours.");
    expect(markup).not.toContain("Undo clear");
  });
});
