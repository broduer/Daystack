import { describe, expect, it } from "vitest";
import {
  BACKUP_VERSION,
  emptyReset,
  parseBackup,
  parsePersisted,
  serializeBackup,
  serializePersisted,
} from "../lib/storage";
import {
  SAVED_SEARCHES_STORAGE_KEY,
  makeSavedSearch,
  savedSearchesFromStorageEvent,
  serializeSavedSearches,
} from "../lib/saved-searches";
import { defaultSearchFilters } from "../lib/search";
import type { FocusLogEntry } from "../lib/focus-log";
import { createSeedItems } from "../lib/seed";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

const FOCUS_ENTRIES: FocusLogEntry[] = [
  {
    id: "milk:1766000000000",
    itemId: "milk",
    itemTitle: "Milk",
    minutes: 15,
    finishedAt: new Date(2026, 11, 22, 10, 30, 0).toISOString(),
  },
  {
    id: "bill:1766000000001",
    itemId: "bill",
    itemTitle: "Electric bill",
    minutes: 25,
    finishedAt: new Date(2026, 11, 23, 8, 0, 0).toISOString(),
  },
];

const BILLS_SEARCH = makeSavedSearch(
  "Open bills",
  { ...defaultSearchFilters(), query: "bill", status: "active", category: "Money" },
  NOW,
  "saved-open-bills",
);

describe("backup version 2 with focus history and saved searches", () => {
  it("restores an older version 1 backup and marks the new sections as absent", () => {
    const items = createSeedItems(NOW);
    const reset = { weekKey: "2026-12-21", done: ["bills"] };
    const oldRaw = JSON.stringify({
      version: 1,
      exportedAt: NOW.toISOString(),
      items,
      reset,
    });
    const parsed = parseBackup(oldRaw, NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(1);
    expect(parsed?.items).toHaveLength(items.length);
    expect(parsed?.reset).toEqual(reset);
    expect(parsed?.focusHistory).toBeNull();
    expect(parsed?.savedSearches).toBeNull();
  });

  it("round-trips cards, focus history, and saved searches in a version 2 backup", () => {
    const items = createSeedItems(NOW);
    const reset = { weekKey: "2026-12-21", done: ["bills", "meals"] };
    const raw = serializeBackup({ items, reset }, NOW, {
      focusHistory: FOCUS_ENTRIES,
      savedSearches: [BILLS_SEARCH],
    });
    const json = JSON.parse(raw) as { version: number; focusHistory: unknown[]; savedSearches: unknown[] };
    expect(json.version).toBe(BACKUP_VERSION);
    expect(json.version).toBe(2);
    expect(json.focusHistory).toHaveLength(2);
    expect(json.savedSearches).toHaveLength(1);

    const parsed = parseBackup(raw, NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(2);
    expect(parsed?.items).toEqual(items);
    expect(parsed?.reset).toEqual(reset);
    expect(parsed?.focusHistory).toHaveLength(2);
    expect(parsed?.focusHistory?.[0].id).toBe("bill:1766000000001");
    expect(parsed?.focusHistory?.[1].id).toBe("milk:1766000000000");
    expect(parsed?.savedSearches).toEqual([BILLS_SEARCH]);
  });

  it("keeps a paused repeat and who paused it through saved storage and backups", () => {
    const items = createSeedItems(NOW).map((item, index) =>
      index === 0
        ? {
            ...item,
            repeatCycle: "weekly" as const,
            repeatPaused: true,
            repeatPausedBy: "you",
            repeatPausedUntil: "2026-12-31",
          }
        : item,
    );
    const backup = parseBackup(serializeBackup({ items, reset: emptyReset(NOW) }, NOW), NOW);
    expect(backup?.items[0].repeatPaused).toBe(true);
    expect(backup?.items[0].repeatPausedBy).toBe("you");
    expect(backup?.items[0].repeatPausedUntil).toBe("2026-12-31");
    const persisted = parsePersisted(serializePersisted({ items, reset: emptyReset(NOW) }), NOW);
    expect(persisted?.items[0].repeatPaused).toBe(true);
    expect(persisted?.items[0].repeatPausedBy).toBe("you");
    expect(persisted?.items[0].repeatPausedUntil).toBe("2026-12-31");
    const badUntil = items.map((item, index) =>
      index === 0 ? { ...item, repeatPaused: true, repeatPausedUntil: "2026-02-31" } : item,
    );
    expect(parsePersisted(serializePersisted({ items: badUntil, reset: emptyReset(NOW) }), NOW)).toBeNull();
  });

  it("rejects a version 2 file with malformed new sections or duplicate cards", () => {
    const items = createSeedItems(NOW);
    const duplicate = [items[0], { ...items[1], id: items[0].id }];
    const badItems = serializeBackup({ items: duplicate, reset: emptyReset(NOW) }, NOW, {
      focusHistory: FOCUS_ENTRIES,
      savedSearches: [BILLS_SEARCH],
    });
    expect(parseBackup(badItems, NOW)).toBeNull();

    const badHistory = JSON.stringify({
      version: 2,
      items,
      reset: emptyReset(NOW),
      focusHistory: "not-an-array",
      savedSearches: [],
    });
    expect(parseBackup(badHistory, NOW)).toBeNull();

    const badSearches = JSON.stringify({
      version: 2,
      items,
      reset: emptyReset(NOW),
      focusHistory: [],
      savedSearches: "not-an-array",
    });
    expect(parseBackup(badSearches, NOW)).toBeNull();

    const badHistoryEntry = JSON.stringify({
      version: 2,
      items,
      reset: emptyReset(NOW),
      focusHistory: [{ id: "", itemId: "milk", itemTitle: "Milk", minutes: -5, finishedAt: "bad" }],
      savedSearches: [],
    });
    expect(parseBackup(badHistoryEntry, NOW)).toBeNull();

    const badSearchEntry = JSON.stringify({
      version: 2,
      items,
      reset: emptyReset(NOW),
      focusHistory: [],
      savedSearches: [{ id: "saved-1", name: "", query: 42, createdAt: "not-a-date" }],
    });
    expect(parseBackup(badSearchEntry, NOW)).toBeNull();
  });

  it("updates saved searches from a cross-tab storage event", () => {
    const current = [BILLS_SEARCH];
    const pantrySearch = makeSavedSearch(
      "Use soon",
      { ...defaultSearchFilters(), query: "milk", status: "active" },
      NOW,
      "saved-use-soon",
    );
    const nextValue = serializeSavedSearches([pantrySearch, BILLS_SEARCH]);
    const updated = savedSearchesFromStorageEvent(SAVED_SEARCHES_STORAGE_KEY, nextValue, current);
    expect(updated.map((entry) => entry.id)).toEqual(["saved-use-soon", "saved-open-bills"]);
    expect(updated[0].name).toBe("Use soon");

    const unchanged = savedSearchesFromStorageEvent("daystack:other-key", nextValue, current);
    expect(unchanged).toBe(current);

    const cleared = savedSearchesFromStorageEvent(SAVED_SEARCHES_STORAGE_KEY, null, updated);
    expect(cleared).toEqual([]);
  });
});
