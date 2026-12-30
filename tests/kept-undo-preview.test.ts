import { describe, expect, it } from "vitest";
import { readLocalBackupState } from "../lib/backup-restore";
import type { BackupPreviewLocal } from "../lib/backup-preview";
import { FOCUS_LOG_STORAGE_KEY, parseFocusLog } from "../lib/focus-log";
import { loadKeptUndoRecoveryEntries } from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import {
  buildKeptUndoBatchPreview,
  buildKeptUndoPreview,
  preflightKeptUndoBatch,
} from "../lib/kept-undo-preview";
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
import {
  createSafetyUndoRecord,
  parseSafetyUndo,
  serializeSafetyUndo,
} from "../lib/safety-undo";
import { emptyShoppingOrder, normalizeShoppingOrder } from "../lib/shopping-order";
import { parsePersisted, STORAGE_KEY } from "../lib/storage";
import {
  ALL_KEPT_UNDO_KINDS,
  buildKeptUndoScenario,
  makeScenarioItem,
  type KeptUndoScenario,
} from "./helpers/kept-undo-scenarios";

function localFromScenario(
  scenario: Pick<KeptUndoScenario, "storage">,
  now: Date,
): BackupPreviewLocal {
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

  it("previews shop order section order and item section changes", () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("shoppingOrder", now);
    const entry = scenarioEntry(scenario, now);
    const result = buildKeptUndoPreview({
      id: "shoppingOrder",
      savedAt: entry.savedAt,
      fingerprint: entry.fingerprint,
      local: localFromScenario(scenario, now),
      readRaw: (key) => scenario.storage[key] ?? null,
      now,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const section = result.preview.sections.find((item) => item.id === "shoppingOrder");
    expect(section?.label).toBe("Shop order");
    expect(section?.total).toBe(2);
    const order = section?.groups.find((group) => group.kind === "changed")?.items[0];
    expect(order?.label).toBe("Section order");
    expect(order?.detail).toContain("Sections on: Dairy · Produce · Frozen · Bakery …");
    expect(order?.detail).toContain("Sections off: Produce · Dairy · Frozen · Bakery …");
    const assignment = section?.groups.find((group) => group.kind === "removed")?.items[0];
    expect(assignment).toMatchObject({
      id: "section:milk",
      label: "Milk",
      detail: "Dairy → Automatic",
    });
  });

  it("previews the saved shop order restored by a safety copy", () => {
    const now = new Date();
    const scenario = buildKeptUndoScenario("safety", now);
    const original = parseSafetyUndo(scenario.storage[scenario.copyKey] ?? null, now);
    if (!original) throw new Error("safety scenario did not parse");
    const order = normalizeShoppingOrder({
      ...emptyShoppingOrder(),
      enabled: true,
      sections: ["dairy", "produce", "frozen", "bakery", "pantry", "drinks", "household", "other"],
      assignments: { milk: "dairy" },
    });
    const record = createSafetyUndoRecord(
      original.kind,
      { items: original.snapshot.items, reset: original.snapshot.reset },
      original.snapshot.sections,
      original.snapshot.weekPlan,
      new Date(original.savedAt),
      original.keptUndos,
      order,
    );
    const storage = {
      ...scenario.storage,
      [scenario.copyKey]: serializeSafetyUndo(record),
    };
    const modified = { ...scenario, storage };
    const entry = scenarioEntry(modified, now);
    const result = buildKeptUndoPreview({
      id: "safety",
      savedAt: entry.savedAt,
      fingerprint: entry.fingerprint,
      local: localFromScenario(modified, now),
      readRaw: (key) => storage[key] ?? null,
      now,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const section = result.preview.sections.find((item) => item.id === "shoppingOrder");
    expect(section?.label).toBe("Shop order");
    expect(section?.total).toBe(2);
    expect(section?.groups.find((group) => group.kind === "added")?.items[0]).toMatchObject({
      id: "section:milk",
      detail: "Automatic → Dairy",
    });
  });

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

function combinedBatchFixture(now: Date) {
  const deleted = buildKeptUndoScenario("deletedItem", now);
  const review = buildKeptUndoScenario("reviewLog", now);
  const storage: Record<string, string> = {
    ...deleted.storage,
    [KEPT_UNDO_KEYS.reviewLog]: review.storage[review.copyKey]!,
  };
  const entries = loadKeptUndoRecoveryEntries(
    {
      getItem: (key) => storage[key] ?? null,
      removeItem: () => undefined,
    },
    now,
  );
  return { storage, entries };
}

describe("kept Undo batch read-only preview", () => {
  it("combines every copy in a full batch without changing data", () => {
    const now = new Date();
    const { storage, entries } = combinedBatchFixture(now);
    const storageBefore = JSON.stringify(storage);
    const read = readOnlyStorage(storage);
    const result = buildKeptUndoBatchPreview({
      entries: entries.map((entry) => ({
        id: entry.id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        label: entry.label,
      })),
      local: localFromScenario({ storage }, now),
      readRaw: read.getItem,
      now,
    });
    expect(result.restoredCount).toBe(2);
    expect(result.stopped).toBeUndefined();
    expect(result.skipped).toEqual([]);
    expect(result.preview.totals.total).toBe(2);
    expect(result.preview.changedSections).toBe(2);
    const cards = result.preview.sections.find((section) => section.id === "cards");
    expect(cards?.groups.find((group) => group.kind === "added")?.items).toEqual([
      { id: "milk", label: "Milk", detail: "Food · open" },
    ]);
    const log = result.preview.sections.find((section) => section.id === "reviewMoveLog");
    expect(log?.groups.find((group) => group.kind === "added")?.items[0]).toMatchObject({
      id: "move-1",
      label: "Card 1",
      detail: "2026-12-20 → 2026-12-23",
    });
    expect(JSON.stringify(storage)).toBe(storageBefore);
  });

  it("names skipped copies and leaves them out of the combined preview", () => {
    const now = new Date();
    const { storage, entries } = combinedBatchFixture(now);
    const read = readOnlyStorage(storage);
    const eligible = entries.filter((entry) => entry.id !== "reviewLog");
    const result = buildKeptUndoBatchPreview({
      entries: eligible.map((entry) => ({
        id: entry.id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        label: entry.label,
      })),
      skipped: ["Review move log clear"],
      local: localFromScenario({ storage }, now),
      readRaw: read.getItem,
      now,
    });
    expect(result.restoredCount).toBe(1);
    expect(result.skipped).toEqual(["Review move log clear"]);
    expect(result.preview.totals.total).toBe(1);
    const cards = result.preview.sections.find((section) => section.id === "cards");
    expect(cards?.groups.find((group) => group.kind === "added")?.items[0]).toMatchObject({
      id: "milk",
      label: "Milk",
    });
    const log = result.preview.sections.find((section) => section.id === "reviewMoveLog");
    expect(log?.total ?? 0).toBe(0);
  });

  it("returns an empty preview for an empty batch and keeps the skipped names", () => {
    const now = new Date();
    const { storage } = combinedBatchFixture(now);
    const read = readOnlyStorage(storage);
    const result = buildKeptUndoBatchPreview({
      entries: [],
      skipped: ["Review move log clear", "Review move log clear"],
      local: localFromScenario({ storage }, now),
      readRaw: read.getItem,
      now,
    });
    expect(result.restoredCount).toBe(0);
    expect(result.stopped).toBeUndefined();
    expect(result.skipped).toEqual(["Review move log clear"]);
    expect(result.preview.totals.total).toBe(0);
    expect(result.preview.changedSections).toBe(0);
  });

  it("preflights a batch, drops a changed copy with a plain reason, and still previews ready copies", () => {
    const now = new Date();
    const { storage, entries } = combinedBatchFixture(now);
    const read = readOnlyStorage(storage);
    const changedRaw = (() => {
      const parsed = JSON.parse(storage[KEPT_UNDO_KEYS.reviewLog]!) as { clearedAt: string };
      parsed.clearedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
      return JSON.stringify(parsed);
    })();
    const storageBefore = JSON.stringify(storage);
    const result = preflightKeptUndoBatch({
      entries: entries.map((entry) => ({
        id: entry.id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        label: entry.label,
        failureChanged: entry.copy.failureChanged,
      })),
      local: localFromScenario({ storage }, now),
      readRaw: (key) =>
        key === KEPT_UNDO_KEYS.reviewLog ? changedRaw : read.getItem(key),
      now,
    });
    expect(result.ready.map((entry) => entry.id)).toEqual(["deletedItem"]);
    expect(result.dropped).toEqual([
      {
        id: "reviewLog",
        savedAt: entries.find((entry) => entry.id === "reviewLog")!.savedAt,
        label: "Review move log clear",
        reason: "replaced",
        description: "A newer change replaced this copy. Nothing changed.",
      },
    ]);
    expect(result.restoredCount).toBe(1);
    expect(result.preview.totals.total).toBe(1);
    expect(result.preview.sections.find((section) => section.id === "cards")?.total).toBe(1);
    expect(result.preview.sections.find((section) => section.id === "reviewMoveLog")?.total ?? 0).toBe(
      0,
    );
    expect(JSON.stringify(storage)).toBe(storageBefore);
  });

  it("preflights an expired copy with its own plain reason", () => {
    const now = new Date();
    const { storage, entries } = combinedBatchFixture(now);
    const read = readOnlyStorage(storage);
    const review = entries.find((entry) => entry.id === "reviewLog");
    if (!review) throw new Error("missing review copy");
    const result = preflightKeptUndoBatch({
      entries: [
        {
          id: review.id,
          savedAt: review.savedAt,
          fingerprint: review.fingerprint,
          label: review.label,
          failureChanged: review.copy.failureChanged,
        },
      ],
      local: localFromScenario({ storage }, now),
      readRaw: read.getItem,
      now: new Date(Date.parse(review.savedAt) + 24 * 60 * 60 * 1000 + 1000),
    });
    expect(result.ready).toEqual([]);
    expect(result.dropped).toEqual([
      {
        id: "reviewLog",
        savedAt: review.savedAt,
        label: "Review move log clear",
        reason: "expired",
        description: "The 24-hour Undo copy has expired. Nothing changed.",
      },
    ]);
    expect(result.restoredCount).toBe(0);
    expect(result.preview.totals.total).toBe(0);
  });

  it("stops at the first copy that cannot restore and previews only earlier copies", () => {
    const now = new Date();
    const { storage, entries } = combinedBatchFixture(now);
    const read = readOnlyStorage(storage);
    const result = buildKeptUndoBatchPreview({
      entries: entries.map((entry) => ({
        id: entry.id,
        savedAt: entry.savedAt,
        fingerprint: entry.fingerprint,
        label: entry.label,
      })),
      local: localFromScenario({ storage }, now),
      readRaw: (key) => (key === KEPT_UNDO_KEYS.reviewLog ? null : read.getItem(key)),
      now,
    });
    expect(result.restoredCount).toBe(1);
    expect(result.stopped).toEqual({
      id: "reviewLog",
      label: "Review move log clear",
      reason: "missing",
    });
    expect(result.preview.totals.total).toBe(1);
    expect(result.preview.sections.find((section) => section.id === "reviewMoveLog")?.total ?? 0).toBe(
      0,
    );
  });
});
