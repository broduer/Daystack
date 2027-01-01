import { describe, expect, it } from "vitest";
import {
  BACKUP_VERSION,
  emptyReset,
  parseBackup,
  parsePersisted,
  resolveImportedPantryState,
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
import { normalizeReminderHistory, type ReminderHistoryEntry } from "../lib/reminder-history";
import { normalizeRestockState, type RestockState } from "../lib/pantry";
import { normalizeShoppingState, type ShoppingState } from "../lib/shopping";
import type { ReviewMoveLogEntry } from "../lib/review-log";
import { addDays } from "../lib/dates";
import { createSeedItems } from "../lib/seed";
import { normalizePantryWeekPlan, type PantryWeekPlan } from "../lib/pantry-week-plan";
import { normalizeShoppingOrder, type ShoppingOrderState } from "../lib/shopping-order";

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

const REMINDER_ENTRIES: ReminderHistoryEntry[] = [
  {
    id: "milk:1766476800000",
    itemId: "milk",
    itemTitle: "Milk",
    dueAt: new Date(2026, 11, 23, 8, 0, 0).toISOString(),
    outcome: "snoozed",
    snoozedTo: new Date(2026, 11, 23, 8, 15, 0).toISOString(),
    occurredAt: new Date(2026, 11, 23, 8, 0, 10).toISOString(),
  },
  {
    id: "milk:1766563200000",
    itemId: "milk",
    itemTitle: "Milk",
    dueAt: new Date(2026, 11, 24, 8, 0, 0).toISOString(),
    outcome: "shown",
    snoozedTo: null,
    occurredAt: new Date(2026, 11, 24, 8, 0, 5).toISOString(),
  },
];

const RESTOCK_STATE: RestockState = normalizeRestockState({
  hiddenUntil: { spinach: addDays(NOW, 2).toISOString() },
  purchases: [
    {
      id: "buy-pasta",
      itemId: "pasta",
      title: "Pasta",
      quantity: 3,
      unit: "box",
      newExpiry: "2027-01-05",
      stockAtPurchase: 0,
      createdAt: NOW.toISOString(),
    },
  ],
});

const SHOPPING_STATE: ShoppingState = normalizeShoppingState({
  rows: {
    milk: {
      quantity: 1,
      expiresAt: DEC_25,
      gotAt: NOW.toISOString(),
      pantryAddedAt: NOW.toISOString(),
    },
    pasta: {
      quantity: 0,
      expiresAt: null,
      notFoundAt: NOW.toISOString(),
    },
  },
});

const REVIEW_MOVES: ReviewMoveLogEntry[] = [
  {
    id: "move-2",
    movedAt: new Date(2026, 11, 23, 8, 0, 0).toISOString(),
    itemId: "bill",
    itemTitle: "Electric bill",
    fromDate: "2026-12-19",
    toDate: "2026-12-23",
  },
  {
    id: "move-1",
    movedAt: new Date(2026, 11, 22, 8, 0, 0).toISOString(),
    itemId: "spinach",
    itemTitle: "Spinach",
    fromDate: "2026-12-20",
    toDate: "2026-12-22",
  },
];
const FOCUS_GOAL_MINUTES = 45;
const HEATMAP_RANGE = 90 as const;
const CALENDAR_REMINDER_MINUTES = 1440 as const;

const WEEK_PLAN: PantryWeekPlan = {
  version: 1,
  startKey: "2026-12-21",
  days: { "2026-12-23": ["milk"], "2026-12-24": ["milk", "pasta"] },
  servings: { "2026-12-24": 2 },
  addedExtras: ["extra-pasta-sauce"],
};
const SHOP_ORDER: ShoppingOrderState = normalizeShoppingOrder({
  version: 1,
  enabled: true,
  sections: ["dairy", "produce", "frozen", "bakery", "pantry", "drinks", "household", "other"],
  assignments: { milk: "dairy" },
  rowOrder: { dairy: ["milk"] },
});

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

function versionThreeBackup(items: ReturnType<typeof createSeedItems>): string {
  return JSON.stringify({
    version: 3,
    exportedAt: NOW.toISOString(),
    items,
    reset: { weekKey: "2026-12-21", done: ["bills", "meals"] },
    focusHistory: FOCUS_ENTRIES,
    savedSearches: [BILLS_SEARCH],
    itemHistory: HISTORY_ENTRIES,
  });
}

function versionFourBackup(items: ReturnType<typeof createSeedItems>): string {
  return JSON.stringify({
    version: 4,
    exportedAt: NOW.toISOString(),
    items,
    reset: { weekKey: "2026-12-21", done: ["bills", "meals"] },
    focusHistory: FOCUS_ENTRIES,
    savedSearches: [BILLS_SEARCH],
    itemHistory: HISTORY_ENTRIES,
    reminderHistory: REMINDER_ENTRIES,
    restockState: RESTOCK_STATE,
    shoppingState: SHOPPING_STATE,
  });
}

describe("backup history and saved searches", () => {
  it("restores an older version 1 backup and marks the newer sections as absent", () => {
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
    expect(parsed?.reminderHistory).toBeNull();
    expect(parsed?.restockState).toBeNull();
    expect(parsed?.shoppingState).toBeNull();
    expect(parsed?.reviewMoveLog).toBeNull();
    expect(parsed?.focusGoalMinutes).toBeNull();
    expect(parsed?.heatmapRange).toBeNull();
    expect(parsed?.calendarReminderMinutes).toBeNull();
    expect(parsed?.weekPlan).toBeNull();
    expect(parsed?.shoppingOrder).toBeNull();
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
    expect(parsed?.reminderHistory).toBeNull();
    expect(parsed?.restockState).toBeNull();
    expect(parsed?.shoppingState).toBeNull();
    expect(parsed?.reviewMoveLog).toBeNull();
    expect(parsed?.focusGoalMinutes).toBeNull();
    expect(parsed?.heatmapRange).toBeNull();
    expect(parsed?.calendarReminderMinutes).toBeNull();
    expect(parsed?.weekPlan).toBeNull();
    expect(parsed?.shoppingOrder).toBeNull();
  });

  it("exports version 6 with all saved sections and round-trips it", () => {
    const items = createSeedItems(NOW);
    const reset = { weekKey: "2026-12-21", done: ["bills", "meals"] };
    const raw = serializeBackup({ items, reset }, NOW, {
      focusHistory: FOCUS_ENTRIES,
      savedSearches: [BILLS_SEARCH],
      itemHistory: HISTORY_ENTRIES,
      reminderHistory: REMINDER_ENTRIES,
      restockState: RESTOCK_STATE,
      shoppingState: SHOPPING_STATE,
      reviewMoveLog: REVIEW_MOVES,
      focusGoalMinutes: FOCUS_GOAL_MINUTES,
      heatmapRange: HEATMAP_RANGE,
      calendarReminderMinutes: CALENDAR_REMINDER_MINUTES,
      weekPlan: WEEK_PLAN,
      shoppingOrder: SHOP_ORDER,
    });
    const json = JSON.parse(raw) as {
      version: number;
      exportedAt: string;
      items: unknown[];
      reset: unknown;
      focusHistory: unknown[];
      savedSearches: unknown[];
      itemHistory: ItemHistoryEntry[];
      reminderHistory: ReminderHistoryEntry[];
      restockState: RestockState;
      shoppingState: ShoppingState;
      reviewMoveLog: ReviewMoveLogEntry[];
      focusGoalMinutes: number;
      heatmapRange: number;
      calendarReminderMinutes: number;
      weekPlan: PantryWeekPlan;
      shoppingOrder: ShoppingOrderState;
    };
    expect(BACKUP_VERSION).toBe(6);
    expect(json.version).toBe(6);
    expect(Object.keys(json).sort()).toEqual([
      "calendarReminderMinutes",
      "exportedAt",
      "focusGoalMinutes",
      "focusHistory",
      "heatmapRange",
      "itemHistory",
      "items",
      "reminderHistory",
      "reset",
      "restockState",
      "reviewMoveLog",
      "savedSearches",
      "shoppingExtras",
      "shoppingOrder",
      "shoppingState",
      "version",
      "weekPlan",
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
    expect(json.reminderHistory).toEqual(normalizeReminderHistory(REMINDER_ENTRIES));
    expect(json.restockState).toEqual(RESTOCK_STATE);
    expect(json.shoppingState).toEqual(SHOPPING_STATE);
    expect(json.reviewMoveLog.map((entry) => entry.id)).toEqual(["move-2", "move-1"]);
    expect(json.focusGoalMinutes).toBe(45);
    expect(json.heatmapRange).toBe(90);
    expect(json.calendarReminderMinutes).toBe(1440);
    expect(json.weekPlan).toEqual(normalizePantryWeekPlan(WEEK_PLAN));
    expect(json.shoppingOrder).toEqual(SHOP_ORDER);

    const parsed = parseBackup(raw, NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(6);
    expect(parsed?.items).toEqual(items);
    expect(parsed?.reset).toEqual(reset);
    expect(parsed?.focusHistory).toHaveLength(2);
    expect(parsed?.focusHistory?.[0].id).toBe("bill:1766000000001");
    expect(parsed?.focusHistory?.[1].id).toBe("milk:1766000000000");
    expect(parsed?.savedSearches).toEqual([BILLS_SEARCH]);
    expect(parsed?.itemHistory).toEqual(normalizeItemHistory(HISTORY_ENTRIES));
    expect(parsed?.reminderHistory).toEqual(normalizeReminderHistory(REMINDER_ENTRIES));
    expect(parsed?.restockState).toEqual(RESTOCK_STATE);
    expect(parsed?.shoppingState).toEqual(SHOPPING_STATE);
    expect(parsed?.reviewMoveLog?.map((entry) => entry.id)).toEqual(["move-2", "move-1"]);
    expect(parsed?.focusGoalMinutes).toBe(45);
    expect(parsed?.heatmapRange).toBe(90);
    expect(parsed?.calendarReminderMinutes).toBe(1440);
    expect(parsed?.weekPlan).toEqual(normalizePantryWeekPlan(WEEK_PLAN));
    expect(parsed?.shoppingOrder).toEqual(SHOP_ORDER);
  });

  it("still imports a version 5 file and marks the week plan and shop order as absent", () => {
    const items = createSeedItems(NOW);
    const parsed = parseBackup(
      JSON.stringify({
        version: 5,
        exportedAt: NOW.toISOString(),
        items,
        reset: emptyReset(NOW),
        focusHistory: FOCUS_ENTRIES,
        savedSearches: [BILLS_SEARCH],
        itemHistory: HISTORY_ENTRIES,
        reminderHistory: REMINDER_ENTRIES,
        restockState: RESTOCK_STATE,
        shoppingState: SHOPPING_STATE,
        shoppingExtras: { extras: [] },
        reviewMoveLog: REVIEW_MOVES,
        focusGoalMinutes: FOCUS_GOAL_MINUTES,
        heatmapRange: HEATMAP_RANGE,
        calendarReminderMinutes: CALENDAR_REMINDER_MINUTES,
      }),
      NOW,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(5);
    expect(parsed?.weekPlan).toBeNull();
    expect(parsed?.shoppingOrder).toBeNull();
    expect(parsed?.reviewMoveLog?.map((entry) => entry.id)).toEqual(["move-2", "move-1"]);
  });

  it("still imports a version 3 file and keeps local reminder, restock, and shopping state", () => {
    const items = createSeedItems(NOW);
    const parsed = parseBackup(versionThreeBackup(items), NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(3);
    expect(parsed?.items).toEqual(items);
    expect(parsed?.reset).toEqual({ weekKey: "2026-12-21", done: ["bills", "meals"] });
    expect(parsed?.focusHistory).toHaveLength(2);
    expect(parsed?.savedSearches).toEqual([BILLS_SEARCH]);
    expect(parsed?.itemHistory).toEqual(normalizeItemHistory(HISTORY_ENTRIES));
    expect(parsed?.reminderHistory).toBeNull();
    expect(parsed?.restockState).toBeNull();
    expect(parsed?.shoppingState).toBeNull();
    expect(parsed?.reviewMoveLog).toBeNull();
    expect(parsed?.focusGoalMinutes).toBeNull();
    expect(parsed?.heatmapRange).toBeNull();
    expect(parsed?.calendarReminderMinutes).toBeNull();

    const localHistory: ItemHistoryEntry[] = [
      { ...HISTORY_ENTRIES[0], id: "local-only", itemTitle: "Local oats" },
    ];
    const local = {
      itemHistory: localHistory,
      reminderHistory: REMINDER_ENTRIES,
      restockState: RESTOCK_STATE,
      shoppingState: SHOPPING_STATE,
      shoppingExtras: { extras: [] },
    };
    const resolved = resolveImportedPantryState(parsed!, local);
    expect(resolved.itemHistory).toEqual(normalizeItemHistory(HISTORY_ENTRIES));
    expect(resolved.reminderHistory).toBe(local.reminderHistory);
    expect(resolved.restockState).toBe(local.restockState);
    expect(resolved.shoppingState).toBe(local.shoppingState);

    // Version 4 includes all sections. Even empty ones replace the local copy.
    const versionFour = parseBackup(
      serializeBackup({ items, reset: emptyReset(NOW) }, NOW, {
        itemHistory: [],
        reminderHistory: REMINDER_ENTRIES,
        restockState: RESTOCK_STATE,
        shoppingState: SHOPPING_STATE,
        shoppingExtras: { extras: [] },
      }),
      NOW,
    );
    const resolvedFour = resolveImportedPantryState(versionFour!, local);
    expect(resolvedFour.itemHistory).toEqual([]);
    expect(resolvedFour.reminderHistory).toEqual(normalizeReminderHistory(REMINDER_ENTRIES));
    expect(resolvedFour.restockState).toEqual(RESTOCK_STATE);
    expect(resolvedFour.shoppingState).toEqual(SHOPPING_STATE);

    const emptyFour = parseBackup(
      serializeBackup(
        { items, reset: emptyReset(NOW) },
        NOW,
        { reminderHistory: [], restockState: { hiddenUntil: {}, purchases: [] }, shoppingState: { rows: {} }, shoppingExtras: { extras: [] } },
      ),
      NOW,
    );
    const resolvedEmpty = resolveImportedPantryState(emptyFour!, local);
    expect(resolvedEmpty.reminderHistory).toEqual([]);
    expect(resolvedEmpty.restockState).toEqual({ hiddenUntil: {}, purchases: [] });
    expect(resolvedEmpty.shoppingState).toEqual({ rows: {} });
  });

  it("still imports a version 4 file and marks the version 5 sections as absent", () => {
    const items = createSeedItems(NOW);
    const parsed = parseBackup(versionFourBackup(items), NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(4);
    expect(parsed?.items).toEqual(items);
    expect(parsed?.focusHistory).toHaveLength(2);
    expect(parsed?.savedSearches).toEqual([BILLS_SEARCH]);
    expect(parsed?.itemHistory).toEqual(normalizeItemHistory(HISTORY_ENTRIES));
    expect(parsed?.reminderHistory).toEqual(normalizeReminderHistory(REMINDER_ENTRIES));
    expect(parsed?.restockState).toEqual(RESTOCK_STATE);
    expect(parsed?.shoppingState).toEqual(SHOPPING_STATE);
    expect(parsed?.reviewMoveLog).toBeNull();
    expect(parsed?.focusGoalMinutes).toBeNull();
    expect(parsed?.heatmapRange).toBeNull();
    expect(parsed?.calendarReminderMinutes).toBeNull();
    expect(parsed?.weekPlan).toBeNull();
    expect(parsed?.shoppingOrder).toBeNull();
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

  it("rejects malformed backup sections, bad history data, missing version 4 sections, or duplicate cards", () => {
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

    const base = JSON.parse(
      serializeBackup({ items, reset: emptyReset(NOW) }, NOW, {
        focusHistory: FOCUS_ENTRIES,
        savedSearches: [BILLS_SEARCH],
        itemHistory: HISTORY_ENTRIES,
        reminderHistory: REMINDER_ENTRIES,
        restockState: RESTOCK_STATE,
        shoppingState: SHOPPING_STATE,
        shoppingExtras: { extras: [] },
      }),
    ) as Record<string, unknown>;
    expect(parseBackup(JSON.stringify(base), NOW)).not.toBeNull();
    for (const key of [
      "focusHistory",
      "savedSearches",
      "itemHistory",
      "reminderHistory",
      "restockState",
      "shoppingState",
      "reviewMoveLog",
      "focusGoalMinutes",
      "heatmapRange",
      "calendarReminderMinutes",
      "weekPlan",
      "shoppingOrder",
    ]) {
      const missing = { ...base };
      delete missing[key];
      expect(parseBackup(JSON.stringify(missing), NOW)).toBeNull();
    }

    expect(
      parseBackup(
        JSON.stringify({ ...base, reviewMoveLog: [{ ...REVIEW_MOVES[0], fromDate: "2026-02-31" }] }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseBackup(
        JSON.stringify({ ...base, reviewMoveLog: [{ ...REVIEW_MOVES[0], itemTitle: "" }] }),
        NOW,
      ),
    ).toBeNull();
    expect(parseBackup(JSON.stringify({ ...base, focusGoalMinutes: 0 }), NOW)).toBeNull();
    expect(parseBackup(JSON.stringify({ ...base, focusGoalMinutes: 9999 }), NOW)).toBeNull();
    expect(parseBackup(JSON.stringify({ ...base, focusGoalMinutes: 12.5 }), NOW)).toBeNull();
    expect(parseBackup(JSON.stringify({ ...base, heatmapRange: 14 }), NOW)).toBeNull();
    expect(parseBackup(JSON.stringify({ ...base, calendarReminderMinutes: 30 }), NOW)).toBeNull();
    expect(
      parseBackup(JSON.stringify({ ...base, weekPlan: { ...WEEK_PLAN, version: 2 } }), NOW),
    ).toBeNull();
    expect(
      parseBackup(JSON.stringify({ ...base, weekPlan: { ...WEEK_PLAN, days: "bad" } }), NOW),
    ).toBeNull();
    expect(
      parseBackup(
        JSON.stringify({ ...base, shoppingOrder: { ...SHOP_ORDER, enabled: "yes" } }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseBackup(
        JSON.stringify({ ...base, shoppingOrder: { ...SHOP_ORDER, sections: "bad" } }),
        NOW,
      ),
    ).toBeNull();

    expect(
      parseBackup(
        JSON.stringify({ ...base, reminderHistory: [{ ...REMINDER_ENTRIES[0], outcome: "melted" }] }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseBackup(
        JSON.stringify({ ...base, reminderHistory: [{ ...REMINDER_ENTRIES[0], itemTitle: "" }] }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseBackup(
        JSON.stringify({ ...base, restockState: { hiddenUntil: { milk: "bad-date" }, purchases: [] } }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseBackup(
        JSON.stringify({
          ...base,
          restockState: {
            hiddenUntil: {},
            purchases: [{ ...RESTOCK_STATE.purchases[0], quantity: 0 }],
          },
        }),
        NOW,
      ),
    ).toBeNull();
    expect(
      parseBackup(JSON.stringify({ ...base, shoppingState: { rows: "not-a-record" } }), NOW),
    ).toBeNull();
    expect(
      parseBackup(
        JSON.stringify({
          ...base,
          shoppingState: { rows: { milk: { quantity: "bad", expiresAt: null } } },
        }),
        NOW,
      ),
    ).toBeNull();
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
