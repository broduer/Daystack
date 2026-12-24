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
import { normalizeItemHistory, resolveImportedItemHistory, type ItemHistoryEntry } from "../lib/item-history";
import { createSeedItems } from "../lib/seed";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const DEC_25 = "2026-12-25T23:59:59.999Z";
const JAN_5 = "2027-01-05T23:59:59.999Z";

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

const HISTORY_ENTRIES: ItemHistoryEntry[] = [
  {
    id: "hist-1",
    itemId: "milk",
    itemTitle: "Milk",
    changedAt: new Date(2026, 11, 22, 9, 0, 0).toISOString(),
    kind: "added",
    quantityAdded: 1,
    quantityBefore: 0,
    quantityAfter: 1,
    unit: "L",
    expiryBefore: null,
    expiryAfter: DEC_25,
  },
  {
    id: "hist-2",
    itemId: "milk",
    itemTitle: "Milk",
    changedAt: new Date(2026, 11, 23, 8, 0, 0).toISOString(),
    kind: "restock",
    quantityAdded: 1,
    quantityBefore: 1,
    quantityAfter: 2,
    unit: "L",
    expiryBefore: DEC_25,
    expiryAfter: JAN_5,
  },
];

const BILLS_SEARCH = makeSavedSearch(
  "Open bills",
  { ...defaultSearchFilters(), query: "bill", status: "active", category: "Money" },
  NOW,
  "saved-open-bills",
);

function versionTwoBackup(items: ReturnType<typeof createSeedItems>): string {
  return JSON.stringify({
    version: 2,
    exportedAt: NOW.toISOString(),
    items,
    reset: { weekKey: "2026-12-21", done: ["bills", "meals"] },
    focusHistory: FOCUS_ENTRIES,
    savedSearches: [BILLS_SEARCH],
  });
}

describe("backup history and saved searches", () => {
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
    expect(parsed?.itemHistory).toBeNull();
  });

  it("still restores a version 2 backup and leaves item history absent", () => {
    const items = createSeedItems(NOW);
    const parsed = parseBackup(versionTwoBackup(items), NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(2);
    expect(parsed?.items).toEqual(items);
    expect(parsed?.reset).toEqual({ weekKey: "2026-12-21", done: ["bills", "meals"] });
    expect(parsed?.focusHistory).toHaveLength(2);
    expect(parsed?.savedSearches).toEqual([BILLS_SEARCH]);
    expect(parsed?.itemHistory).toBeNull();
  });

  it("exports version 3 with item history in a stable shape and parses it back", () => {
    const items = createSeedItems(NOW);
    const reset = { weekKey: "2026-12-21", done: ["bills", "meals"] };
    const raw = serializeBackup({ items, reset }, NOW, {
      focusHistory: FOCUS_ENTRIES,
      savedSearches: [BILLS_SEARCH],
      itemHistory: HISTORY_ENTRIES,
    });
    const json = JSON.parse(raw) as {
      version: number;
      exportedAt: string;
      items: unknown[];
      reset: unknown;
      focusHistory: unknown[];
      savedSearches: unknown[];
      itemHistory: ItemHistoryEntry[];
    };
    expect(BACKUP_VERSION).toBe(3);
    expect(json.version).toBe(3);
    expect(Object.keys(json).sort()).toEqual([
      "exportedAt",
      "focusHistory",
      "itemHistory",
      "items",
      "reset",
      "savedSearches",
      "version",
    ]);
    expect(json.focusHistory).toHaveLength(2);
    expect(json.savedSearches).toHaveLength(1);
    expect(json.itemHistory.map((entry) => entry.id)).toEqual(["hist-2", "hist-1"]);
    expect(json.itemHistory[0]).toMatchObject({
      kind: "restock",
      quantityAdded: 1,
      quantityBefore: 1,
      quantityAfter: 2,
      expiryBefore: DEC_25,
      expiryAfter: JAN_5,
    });

    const parsed = parseBackup(raw, NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(3);
    expect(parsed?.items).toEqual(items);
    expect(parsed?.reset).toEqual(reset);
    expect(parsed?.focusHistory).toHaveLength(2);
    expect(parsed?.focusHistory?.[0].id).toBe("bill:1766000000001");
    expect(parsed?.focusHistory?.[1].id).toBe("milk:1766000000000");
    expect(parsed?.savedSearches).toEqual([BILLS_SEARCH]);
    expect(parsed?.itemHistory).toEqual(normalizeItemHistory(HISTORY_ENTRIES));
  });

  it("imports history from a backup with it and keeps local history for an older backup", () => {
    const items = createSeedItems(NOW);
    const local: ItemHistoryEntry[] = [
      {
        ...HISTORY_ENTRIES[0],
        id: "local-only",
        itemTitle: "Local oats",
        kind: "deleted",
        quantityAdded: 0,
        quantityBefore: 1,
        quantityAfter: 0,
      },
    ];

    const withHistory = parseBackup(
      serializeBackup({ items, reset: emptyReset(NOW) }, NOW, { itemHistory: HISTORY_ENTRIES }),
      NOW,
    );
    expect(withHistory?.itemHistory).not.toBeNull();
    expect(resolveImportedItemHistory(withHistory?.itemHistory ?? null, local)).toEqual(
      normalizeItemHistory(HISTORY_ENTRIES),
    );

    const emptyIncluded = parseBackup(
      serializeBackup({ items, reset: emptyReset(NOW) }, NOW, { itemHistory: [] }),
      NOW,
    );
    expect(resolveImportedItemHistory(emptyIncluded?.itemHistory ?? null, local)).toEqual([]);

    const older = parseBackup(versionTwoBackup(items), NOW);
    expect(older?.itemHistory).toBeNull();
    expect(resolveImportedItemHistory(older?.itemHistory ?? null, local)).toBe(local);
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
    expect(backup?.itemHistory).toEqual([]);
    const persisted = parsePersisted(serializePersisted({ items, reset: emptyReset(NOW) }), NOW);
    expect(persisted?.items[0].repeatPaused).toBe(true);
    expect(persisted?.items[0].repeatPausedBy).toBe("you");
    expect(persisted?.items[0].repeatPausedUntil).toBe("2026-12-31");
    const badUntil = items.map((item, index) =>
      index === 0 ? { ...item, repeatPaused: true, repeatPausedUntil: "2026-02-31" } : item,
    );
    expect(parsePersisted(serializePersisted({ items: badUntil, reset: emptyReset(NOW) }), NOW)).toBeNull();
  });

  it("rejects malformed backup sections, bad item history, or duplicate cards", () => {
    const items = createSeedItems(NOW);
    const duplicate = [items[0], { ...items[1], id: items[0].id }];
    const badItems = serializeBackup({ items: duplicate, reset: emptyReset(NOW) }, NOW, {
      focusHistory: FOCUS_ENTRIES,
      savedSearches: [BILLS_SEARCH],
      itemHistory: HISTORY_ENTRIES,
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

    const badItemHistoryShape = JSON.stringify({
      version: 3,
      items,
      reset: emptyReset(NOW),
      focusHistory: [],
      savedSearches: [],
      itemHistory: "not-an-array",
    });
    expect(parseBackup(badItemHistoryShape, NOW)).toBeNull();

    const badItemHistoryEntry = JSON.stringify({
      version: 3,
      items,
      reset: emptyReset(NOW),
      focusHistory: [],
      savedSearches: [],
      itemHistory: [{ ...HISTORY_ENTRIES[0], kind: "melted" }],
    });
    expect(parseBackup(badItemHistoryEntry, NOW)).toBeNull();

    const missingVersion3History = JSON.stringify({
      version: 3,
      items,
      reset: emptyReset(NOW),
      focusHistory: [],
      savedSearches: [],
    });
    expect(parseBackup(missingVersion3History, NOW)).toBeNull();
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
