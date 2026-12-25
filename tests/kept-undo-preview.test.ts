import { describe, expect, it } from "vitest";
import { readLocalBackupState } from "../lib/backup-restore";
import type { BackupPreviewLocal } from "../lib/backup-preview";
import { FOCUS_LOG_STORAGE_KEY, parseFocusLog } from "../lib/focus-log";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { buildKeptUndoPreview } from "../lib/kept-undo-preview";
import {
  loadPantrySections,
  parsePantrySection,
  pantrySectionStorageKey,
} from "../lib/pantry-store";
import {
  parseReminderHistory,
  REMINDER_HISTORY_STORAGE_KEY,
} from "../lib/reminder-history";
import { parseReviewMoveLog, REVIEW_MOVE_LOG_STORAGE_KEY } from "../lib/review-log";
import { parsePersisted, STORAGE_KEY } from "../lib/storage";
import {
  ALL_KEPT_UNDO_KINDS,
  buildKeptUndoScenario,
  makeScenarioItem,
  type KeptUndoScenario,
} from "./helpers/kept-undo-scenarios";

function localFromScenario(scenario: KeptUndoScenario, now: Date): BackupPreviewLocal {
  const read = (key: string): string | null => scenario.storage[key] ?? null;
  const persisted = parsePersisted(read(STORAGE_KEY), now);
  if (!persisted) throw new Error("scenario did not parse");
  const sections = readLocalBackupState(read, {
    pantry: loadPantrySections(read),
    reminderHistory: parseReminderHistory(read(REMINDER_HISTORY_STORAGE_KEY)),
    reviewMoveLog: parseReviewMoveLog(read(REVIEW_MOVE_LOG_STORAGE_KEY)),
  });
  return { items: persisted.items, reset: persisted.reset, sections };
}

function readOnlyStorage(storage: Record<string, string>) {
  return {
    getItem: (key: string) => storage[key] ?? null,
    setItem: () => {
      throw new Error("preview must not write storage");
    },
    removeItem: () => {
      throw new Error("preview must not remove storage");
    },
  };
}

function scenarioEntry(scenario: KeptUndoScenario, now: Date) {
  const readStorage = readOnlyStorage(scenario.storage);
  const entries = loadKeptUndoRecoveryEntries(
    {
      getItem: readStorage.getItem,
      removeItem: () => undefined,
    },
    now,
  );
  const entry = entries.find((item) => item.id === scenario.id);
  if (!entry) throw new Error(`missing entry for ${scenario.id}`);
  return entry;
}

describe("kept Undo read-only preview", () => {
  for (const id of ALL_KEPT_UNDO_KINDS) {
    it(`previews what ${id} Undo restores without changing data`, () => {
      const now = new Date();
      const scenario = buildKeptUndoScenario(id, now);
      const entry = scenarioEntry(scenario, now);
      const storageBefore = JSON.stringify(scenario.storage);
      const result = buildKeptUndoPreview({
        id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        local: localFromScenario(scenario, now),
        readRaw: (key) => scenario.storage[key] ?? null,
        now,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.preview.totals.total).toBeGreaterThan(0);
      expect(result.preview.changedSections).toBeGreaterThan(0);
      expect(result.preview.sections.some((section) => section.total > 0)).toBe(true);
      expect(JSON.stringify(scenario.storage)).toBe(storageBefore);
    });
  }

  it("uses the same restore preview words for cards, logs, shopping marks, and restore snapshots", () => {
    const now = new Date();
    const current = { ...scenarioEntry(buildKeptUndoScenario("deletedItem", now), now) };

    const deleted = buildKeptUndoScenario("deletedItem", now);
    const deletedPreview = buildKeptUndoPreview({
      id: "deletedItem",
      savedAt: current.savedAt,
      fingerprint: current.fingerprint,
      local: localFromScenario(deleted, now),
      readRaw: (key) => deleted.storage[key] ?? null,
      now,
    });
    expect(deletedPreview.ok).toBe(true);
    if (deletedPreview.ok) {
      const cards = deletedPreview.preview.sections.find((section) => section.id === "cards");
      expect(cards?.label).toBe("Cards");
      expect(cards?.groups.find((group) => group.kind === "added")?.items).toEqual([
        { id: "milk", label: "Milk", detail: "Food · open" },
      ]);
    }

    const review = buildKeptUndoScenario("reviewLog", now);
    const reviewEntry = scenarioEntry(review, now);
    const reviewPreview = buildKeptUndoPreview({
      id: "reviewLog",
      savedAt: reviewEntry.savedAt,
      fingerprint: reviewEntry.fingerprint,
      local: localFromScenario(review, now),
      readRaw: (key) => review.storage[key] ?? null,
      now,
    });
    expect(reviewPreview.ok).toBe(true);
    if (reviewPreview.ok) {
      const log = reviewPreview.preview.sections.find((section) => section.id === "reviewMoveLog");
      expect(log?.label).toBe("Review move log");
      expect(log?.groups.find((group) => group.kind === "added")?.items[0]).toMatchObject({
        id: "move-1",
        label: "Card 1",
        detail: "2026-12-20 → 2026-12-23",
      });
    }

    const shopping = buildKeptUndoScenario("shoppingRow", now);
    const shoppingEntry = scenarioEntry(shopping, now);
    const shoppingPreview = buildKeptUndoPreview({
      id: "shoppingRow",
      savedAt: shoppingEntry.savedAt,
      fingerprint: shoppingEntry.fingerprint,
      local: localFromScenario(shopping, now),
      readRaw: (key) => shopping.storage[key] ?? null,
      now,
    });
    expect(shoppingPreview.ok).toBe(true);
    if (shoppingPreview.ok) {
      const marks = shoppingPreview.preview.sections.find(
        (section) => section.id === "shoppingState",
      );
      expect(marks?.label).toBe("Shopping marks");
      expect(marks?.groups.find((group) => group.kind === "removed")?.items[0]).toMatchObject({
        id: "milk",
        label: "Milk",
        detail: "Got it · 1",
      });
    }

    const restore = buildKeptUndoScenario("restore", now);
    const restoreEntry = scenarioEntry(restore, now);
    const restorePreview = buildKeptUndoPreview({
      id: "restore",
      savedAt: restoreEntry.savedAt,
      fingerprint: restoreEntry.fingerprint,
      local: localFromScenario(restore, now),
      readRaw: (key) => restore.storage[key] ?? null,
      now,
    });
    expect(restorePreview.ok).toBe(true);
    if (restorePreview.ok) {
      expect(restorePreview.preview.totals.total).toBeGreaterThan(0);
    }
  });

  it("refuses a changed copy, a replaced copy, a missing copy, and an expired copy", () => {
    const now = new Date();
    const deleted = buildKeptUndoScenario("deletedItem", now);
    const deletedEntry = scenarioEntry(deleted, now);
    const local = localFromScenario(deleted, now);
    local.items = [makeScenarioItem(now)];
    expect(
      buildKeptUndoPreview({
        id: "deletedItem",
        savedAt: deletedEntry.savedAt,
        fingerprint: deletedEntry.fingerprint,
        local,
        readRaw: (key) => deleted.storage[key] ?? null,
        now,
      }),
    ).toEqual({ ok: false, reason: "changed" });

    const review = buildKeptUndoScenario("reviewLog", now);
    const reviewEntry = scenarioEntry(review, now);
    const reviewLocal = localFromScenario(review, now);
    expect(
      buildKeptUndoPreview({
        id: "reviewLog",
        savedAt: new Date(Date.parse(reviewEntry.savedAt) - 1000).toISOString(),
        fingerprint: reviewEntry.fingerprint,
        local: reviewLocal,
        readRaw: (key) => review.storage[key] ?? null,
        now,
      }),
    ).toEqual({ ok: false, reason: "replaced" });
    // Same made time, different content: replaced.
    expect(
      buildKeptUndoPreview({
        id: "reviewLog",
        savedAt: reviewEntry.savedAt,
        fingerprint: "different-content",
        local: reviewLocal,
        readRaw: (key) => review.storage[key] ?? null,
        now,
      }),
    ).toEqual({ ok: false, reason: "replaced" });
    expect(
      buildKeptUndoPreview({
        id: "reviewLog",
        savedAt: reviewEntry.savedAt,
        fingerprint: reviewEntry.fingerprint,
        local: reviewLocal,
        readRaw: () => null,
        now,
      }),
    ).toEqual({ ok: false, reason: "missing" });
    expect(
      buildKeptUndoPreview({
        id: "reviewLog",
        savedAt: reviewEntry.savedAt,
        fingerprint: reviewEntry.fingerprint,
        local: reviewLocal,
        readRaw: (key) => review.storage[key] ?? null,
        now: new Date(now.getTime() + 25 * 60 * 60 * 1000),
      }),
    ).toEqual({ ok: false, reason: "expired" });
  });

  it("refuses an unreadable copy as unavailable and does not remove its keys", () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("cardEdit", now);
    const entry = scenarioEntry(scenario, now);
    expect(
      buildKeptUndoPreview({
        id: "cardEdit",
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        local: localFromScenario(scenario, now),
        readRaw: () => {
          throw new Error("blocked");
        },
        now,
      }),
    ).toEqual({ ok: false, reason: "unavailable" });
    expect(scenario.storage[KEPT_UNDO_KEYS.cardEdit]).toBeDefined();
    expect(scenario.storage[pantrySectionStorageKey("itemHistory")]).toBeDefined();
    expect(
      parsePantrySection(
        "itemHistory",
        scenario.storage[pantrySectionStorageKey("itemHistory")],
      ),
    ).toBeDefined();
    expect(parseFocusLog(scenario.storage[FOCUS_LOG_STORAGE_KEY])).toEqual([]);
  });
});
