import { describe, expect, it } from "vitest";
import {
  CALENDAR_STORAGE_KEY,
  serializeCalendarSettings,
} from "../lib/ics-settings";
import { FOCUS_GOAL_STORAGE_KEY, serializeFocusGoal } from "../lib/focus-goal";
import { FOCUS_HEATMAP_STORAGE_KEY, serializeFocusHeatmapRange } from "../lib/focus-heatmap";
import { FOCUS_LOG_STORAGE_KEY, serializeFocusLog, type FocusLogEntry } from "../lib/focus-log";
import { SAVED_SEARCHES_STORAGE_KEY, makeSavedSearch, serializeSavedSearches } from "../lib/saved-searches";
import { defaultSearchFilters } from "../lib/search";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import {
  backupExtrasFromLocal,
  backupSectionSummaries,
  readLocalBackupState,
  resolveBackupRestore,
  type LocalBackupState,
  type RestoreChoices,
} from "../lib/backup-restore";
import { emptyPantryWeekPlan } from "../lib/pantry-week-plan";
import { buildBackupRestorePreview } from "../lib/backup-preview";
import { buildWeekDigest } from "../lib/week-digest";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY, emptyWeekDigestArchive, saveWeekDigestToArchive } from "../lib/week-digest-archive";
import { emptyShoppingOrder } from "../lib/shopping-order";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, emptyShoppingTripArchive, serializeShoppingTripArchive } from "../lib/shopping-trip-archive";
import { normalizeShoppingState } from "../lib/shopping";
import { normalizeRestockState } from "../lib/pantry";
import type { ItemHistoryEntry } from "../lib/item-history";
import type { ReminderHistoryEntry } from "../lib/reminder-history";
import type { ReviewMoveLogEntry } from "../lib/review-log";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

const FOCUS_ENTRIES: FocusLogEntry[] = [
  {
    id: "milk:1",
    itemId: "milk",
    itemTitle: "Milk",
    minutes: 15,
    finishedAt: new Date(2026, 11, 22, 10, 30, 0).toISOString(),
  },
  {
    id: "bill:2",
    itemId: "bill",
    itemTitle: "Electric bill",
    minutes: 25,
    finishedAt: new Date(2026, 11, 23, 8, 0, 0).toISOString(),
  },
];

const HISTORY: ItemHistoryEntry[] = [
  {
    id: "hist-1",
    itemId: "milk",
    itemTitle: "Milk",
    changedAt: NOW.toISOString(),
    kind: "added",
    quantityAdded: 1,
    quantityBefore: 0,
    quantityAfter: 1,
    unit: "L",
    expiryBefore: null,
    expiryAfter: null,
  },
];

const REMINDERS: ReminderHistoryEntry[] = [
  {
    id: "milk:rem-1",
    itemId: "milk",
    itemTitle: "Milk",
    dueAt: NOW.toISOString(),
    outcome: "shown",
    snoozedTo: null,
    occurredAt: NOW.toISOString(),
  },
];

const MOVES: ReviewMoveLogEntry[] = [
  {
    id: "move-1",
    movedAt: NOW.toISOString(),
    itemId: "bill",
    itemTitle: "Electric bill",
    fromDate: "2026-12-19",
    toDate: "2026-12-23",
  },
  {
    id: "move-2",
    movedAt: new Date(NOW.getTime() - 60_000).toISOString(),
    itemId: "spinach",
    itemTitle: "Spinach",
    fromDate: "2026-12-20",
    toDate: "2026-12-22",
  },
];

const RESTOCK = normalizeRestockState({
  hiddenUntil: {},
  purchases: [
    {
      id: "buy-milk",
      itemId: "milk",
      title: "Milk",
      quantity: 2,
      unit: "L",
      newExpiry: "2027-01-05",
      stockAtPurchase: 1,
      createdAt: NOW.toISOString(),
    },
  ],
});
const SHOPPING = normalizeShoppingState({
  rows: {
    milk: { quantity: 1, expiresAt: null, notFoundAt: NOW.toISOString() },
    pasta: { quantity: 0, expiresAt: null, notFoundAt: NOW.toISOString() },
  },
});
const SEARCHES = [
  makeSavedSearch("Open bills", { ...defaultSearchFilters(), query: "bill" }, NOW, "saved-bills"),
];

describe("archive backup safety", () => {
  it("reads a damaged trip archive as empty, but never hides a blocked read", () => {
    const live = { pantry: { itemHistory: [], restockState: normalizeRestockState({ hiddenUntil: {}, purchases: [] }), shoppingState: { rows: {} }, shoppingExtras: { extras: [] } }, reminderHistory: [], reviewMoveLog: [] };
    expect(readLocalBackupState((key) => key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY ? "not json" : null, live).shoppingTripArchive?.entries).toEqual([]);
    expect(() => readLocalBackupState((key) => {
      if (key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY) throw new Error("Blocked");
      return null;
    }, live)).toThrow("Blocked");
  });
});

function makeLocal(): LocalBackupState {
  return {
    focusHistory: [],
    savedSearches: [],
    itemHistory: [{ ...HISTORY[0], id: "local-hist", itemTitle: "Local oats" }],
    reminderHistory: [],
    restockState: normalizeRestockState({ hiddenUntil: {}, purchases: [] }),
    shoppingState: { rows: {} }, shoppingExtras: { extras: [] },
    reviewMoveLog: [
      {
        id: "local-move",
        movedAt: new Date(NOW.getTime() - 120_000).toISOString(),
        itemId: "local",
        itemTitle: "Local card",
        fromDate: "2026-12-18",
        toDate: "2026-12-23",
      },
    ],
    focusGoalMinutes: 25,
    heatmapRange: 7,
    calendarReminderMinutes: 60,
    weekPlan: emptyPantryWeekPlan(),
    shoppingOrder: emptyShoppingOrder(),
  };
}

function makeV5Parsed() {
  const raw = serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, {
    focusHistory: FOCUS_ENTRIES,
    savedSearches: SEARCHES,
    itemHistory: HISTORY,
    reminderHistory: REMINDERS,
    restockState: RESTOCK,
    shoppingState: SHOPPING,
    reviewMoveLog: MOVES,
    focusGoalMinutes: 45,
    heatmapRange: 90,
    calendarReminderMinutes: 1440,
  });
  return parseBackup(raw, NOW)!;
}

function makeVersionFourRaw(): string {
  return JSON.stringify({
    version: 4,
    exportedAt: NOW.toISOString(),
    items: [],
    reset: emptyReset(NOW),
    focusHistory: FOCUS_ENTRIES,
    savedSearches: SEARCHES,
    itemHistory: HISTORY,
    reminderHistory: REMINDERS,
    restockState: RESTOCK,
    shoppingState: SHOPPING,
  });
}

describe("backup restore choices", () => {
  it("exports, previews and restores trip archives, while older backups keep them", () => {
    const archive = { version: 1 as const, entries: [{ id: "trip-1", completedAt: NOW.toISOString(), count: 1, totalQuantity: 2, added: [{ itemId: "milk", title: "Milk", unit: "L", quantityAdded: 2 }], clearedExtras: [] }] };
    const local = { ...makeLocal(), shoppingTripArchive: archive };
    const raw = serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, backupExtrasFromLocal(local));
    const parsed = parseBackup(raw, NOW)!;
    expect(parsed.shoppingTripArchive).toEqual(archive);
    expect(backupSectionSummaries(parsed).find((section) => section.id === "shoppingTripArchive")?.count).toBe(1);
    const emptyLocal = { ...makeLocal(), shoppingTripArchive: emptyShoppingTripArchive() };
    const plan = resolveBackupRestore(parsed, emptyLocal);
    expect(plan.statuses.shoppingTripArchive).toBe("replaced");
    expect(plan.storageWrites.find((write) => write.key === SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)?.value).toBe(serializeShoppingTripArchive(archive));
    expect(resolveBackupRestore(parsed, emptyLocal, { shoppingTripArchive: "keep" }).sections.shoppingTripArchive).toEqual(emptyShoppingTripArchive());
    expect(buildBackupRestorePreview(parsed, { items: [], reset: emptyReset(NOW), sections: emptyLocal }).sections.find((section) => section.id === "shoppingTripArchive")?.total).toBe(1);
    const old = JSON.parse(raw); delete old.shoppingTripArchive;
    expect(resolveBackupRestore(parseBackup(JSON.stringify(old), NOW)!, local).statuses.shoppingTripArchive).toBe("absent");
    expect(resolveBackupRestore(parseBackup(JSON.stringify(old), NOW)!, local).sections.shoppingTripArchive).toEqual(archive);
    const invalid = JSON.parse(raw); invalid.shoppingTripArchive.entries[0].count = 2;
    expect(parseBackup(JSON.stringify(invalid), NOW)).toBeNull();
  });
  it("exports, previews and restores saved digests while older files keep local digests", () => {
    const archive = saveWeekDigestToArchive(emptyWeekDigestArchive(), buildWeekDigest([], [], NOW), NOW, "saved-1").archive;
    const local = { ...makeLocal(), weekDigestArchive: archive };
    const raw = serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, backupExtrasFromLocal(local));
    const parsed = parseBackup(raw, NOW)!;
    expect(parsed.weekDigestArchive).toEqual(archive);
    const other = { ...makeLocal(), weekDigestArchive: emptyWeekDigestArchive() };
    const plan = resolveBackupRestore(parsed, other);
    expect(plan.statuses.weekDigestArchive).toBe("replaced");
    expect(plan.storageWrites.find((write) => write.key === WEEK_DIGEST_ARCHIVE_STORAGE_KEY)?.value).toBe(JSON.stringify(archive));
    expect(backupSectionSummaries(parsed).find((section) => section.id === "weekDigestArchive")?.count).toBe(1);
    const preview = buildBackupRestorePreview(parsed, { items: [], reset: emptyReset(NOW), sections: other });
    expect(preview.sections.find((section) => section.id === "weekDigestArchive")).toMatchObject({ status: "changed", total: 1 });
    expect(resolveBackupRestore(parsed, other, { weekDigestArchive: "keep" }).sections.weekDigestArchive).toEqual(emptyWeekDigestArchive());
    const old = JSON.parse(raw);
    delete old.weekDigestArchive;
    const older = parseBackup(JSON.stringify(old), NOW)!;
    expect(older.weekDigestArchive).toBeNull();
    expect(resolveBackupRestore(older, local).sections.weekDigestArchive).toEqual(archive);
    expect(resolveBackupRestore(older, local).statuses.weekDigestArchive).toBe("absent");
  });

  it("rejects malformed digest archive entries instead of silently discarding them", () => {
    const raw = JSON.parse(serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW));
    raw.weekDigestArchive = { version: 1, entries: [{ id: "bad" }] };
    expect(parseBackup(JSON.stringify(raw), NOW)).toBeNull();
  });
  it("reads live state and settings from storage for export", () => {
    const values = new Map<string, string>([
      [FOCUS_LOG_STORAGE_KEY, serializeFocusLog(FOCUS_ENTRIES)],
      [SAVED_SEARCHES_STORAGE_KEY, serializeSavedSearches(SEARCHES)],
      [FOCUS_GOAL_STORAGE_KEY, serializeFocusGoal(45)],
      [FOCUS_HEATMAP_STORAGE_KEY, serializeFocusHeatmapRange(90)],
      [CALENDAR_STORAGE_KEY, serializeCalendarSettings({ version: 1, reminderMinutes: 1440 })],
    ]);
    const live = {
      pantry: { itemHistory: HISTORY, restockState: RESTOCK, shoppingState: SHOPPING, shoppingExtras: { extras: [] } },
      reminderHistory: REMINDERS,
      reviewMoveLog: MOVES,
    };
    const local = readLocalBackupState((key) => values.get(key) ?? null, live);
    expect(local.focusHistory).toHaveLength(2);
    expect(local.savedSearches).toEqual(SEARCHES);
    expect(local.itemHistory).toEqual(HISTORY);
    expect(local.reminderHistory).toEqual(REMINDERS);
    expect(local.restockState).toEqual(RESTOCK);
    expect(local.shoppingState).toEqual(SHOPPING);
    expect(local.reviewMoveLog).toEqual(MOVES);
    expect(local.focusGoalMinutes).toBe(45);
    expect(local.heatmapRange).toBe(90);
    expect(local.calendarReminderMinutes).toBe(1440);
    expect(backupExtrasFromLocal(local)).toMatchObject({
      reviewMoveLog: MOVES,
      focusGoalMinutes: 45,
      heatmapRange: 90,
      calendarReminderMinutes: 1440,
    });
  });

  it("shows counts and values for every version 6 section", () => {
    const summaries = backupSectionSummaries(makeV5Parsed());
    const byId = new Map(summaries.map((summary) => [summary.id, summary]));
    expect(summaries).toHaveLength(15);
    expect(byId.get("focusHistory")).toMatchObject({ count: 2, countLabel: "2 sessions" });
    expect(byId.get("savedSearches")).toMatchObject({ count: 1, countLabel: "1 search" });
    expect(byId.get("itemHistory")).toMatchObject({ count: 1, countLabel: "1 entry" });
    expect(byId.get("reminderHistory")).toMatchObject({ count: 1, countLabel: "1 entry" });
    expect(byId.get("restockState")).toMatchObject({ count: 1, countLabel: "1 card" });
    expect(byId.get("shoppingState")).toMatchObject({ count: 2, countLabel: "2 marks" });
    expect(byId.get("shoppingExtras")).toMatchObject({ count: 0, countLabel: "0 extras" });
    expect(byId.get("reviewMoveLog")).toMatchObject({ count: 2, countLabel: "2 moves" });
    expect(byId.get("focusGoalMinutes")).toMatchObject({
      count: 1,
      countLabel: "1 goal",
      detail: "45 min a day",
    });
    expect(byId.get("heatmapRange")).toMatchObject({
      count: 1,
      countLabel: "1 range",
      detail: "90 days",
    });
    expect(byId.get("calendarReminderMinutes")).toMatchObject({
      count: 1,
      countLabel: "1 setting",
      detail: "1 day before",
    });
    expect(byId.get("weekPlan")).toMatchObject({ count: 0, countLabel: "0 rows" });
    expect(byId.get("shoppingOrder")).toMatchObject({ count: 0, countLabel: "0 changes" });
  });

  it("counts hidden restock cards as well as bought restock rows", () => {
    const raw = serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, {
      restockState: normalizeRestockState({
        hiddenUntil: {
          milk: new Date(NOW.getTime() + 86_400_000).toISOString(),
          oats: new Date(NOW.getTime() + 172_800_000).toISOString(),
        },
        purchases: RESTOCK.purchases,
      }),
    });
    const parsed = parseBackup(raw, NOW)!;
    const summary = backupSectionSummaries(parsed).find((entry) => entry.id === "restockState");
    expect(summary).toMatchObject({
      count: 3,
      countLabel: "3 cards",
      detail: "1 bought restock row · 2 hidden",
    });
  });

  it("replaces one section and keeps another from a version 5 file", () => {
    const parsed = makeV5Parsed();
    const local = makeLocal();
    const choices: RestoreChoices = {
      focusHistory: "keep",
      savedSearches: "keep",
      itemHistory: "keep",
      reminderHistory: "keep",
      restockState: "keep",
      shoppingState: "keep",
      shoppingExtras: "keep",
      reviewMoveLog: "replace",
      focusGoalMinutes: "keep",
      heatmapRange: "keep",
      calendarReminderMinutes: "keep",
      weekPlan: "keep",
      shoppingOrder: "keep",
    };
    const plan = resolveBackupRestore(parsed, local, choices);
    expect(plan.replaced).toEqual(["reviewMoveLog"]);
    expect(plan.kept).toHaveLength(12);
    expect(plan.kept).toContain("heatmapRange");
    expect(plan.absent).toEqual(["weekDigestArchive", "shoppingTripArchive"]);
    expect(plan.sections.reviewMoveLog).toEqual(MOVES);
    expect(plan.sections.heatmapRange).toBe(local.heatmapRange);
    expect(plan.sections.focusGoalMinutes).toBe(local.focusGoalMinutes);
    expect(plan.sections.calendarReminderMinutes).toBe(local.calendarReminderMinutes);
    expect(plan.sections.focusHistory).toBe(local.focusHistory);
    expect(plan.sections.weekPlan).toBe(local.weekPlan);
    expect(plan.sections.shoppingOrder).toBe(local.shoppingOrder);
    expect(plan.storageWrites).toEqual([]);
  });

  it("writes only replaced settings to storage and defaults to replace for present sections", () => {
    const parsed = makeV5Parsed();
    const local = makeLocal();
    const plan = resolveBackupRestore(parsed, local, {
      heatmapRange: "keep",
      weekPlan: "replace",
      shoppingOrder: "replace",
    });
    expect(plan.statuses.heatmapRange).toBe("kept");
    expect(plan.statuses.weekPlan).toBe("replaced");
    expect(plan.statuses.shoppingOrder).toBe("replaced");
    expect(plan.sections.weekPlan).toEqual(emptyPantryWeekPlan());
    expect(plan.sections.shoppingOrder).toEqual(emptyShoppingOrder());
    expect(plan.sections.heatmapRange).toBe(7);
    expect(plan.sections.focusGoalMinutes).toBe(45);
    expect(plan.sections.calendarReminderMinutes).toBe(1440);
    expect(plan.sections.reviewMoveLog).toEqual(MOVES);
    expect(plan.storageWrites.map((write) => write.key).sort()).toEqual(
      [CALENDAR_STORAGE_KEY, FOCUS_GOAL_STORAGE_KEY, FOCUS_LOG_STORAGE_KEY, SAVED_SEARCHES_STORAGE_KEY].sort(),
    );
    const writes = new Map(plan.storageWrites.map((write) => [write.key, write.value]));
    expect(writes.has(FOCUS_HEATMAP_STORAGE_KEY)).toBe(false);
    expect(JSON.parse(writes.get(FOCUS_GOAL_STORAGE_KEY) ?? "null")).toEqual({
      version: 1,
      goalMinutes: 45,
    });
    expect(JSON.parse(writes.get(CALENDAR_STORAGE_KEY) ?? "null")).toEqual({
      version: 1,
      reminderMinutes: 1440,
    });
    expect(writes.has(FOCUS_LOG_STORAGE_KEY)).toBe(true);
    expect(writes.has(SAVED_SEARCHES_STORAGE_KEY)).toBe(true);
  });

  it("still imports a version 4 file and keeps local copies of the new sections", () => {
    const parsed = parseBackup(makeVersionFourRaw(), NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(4);
    expect(parsed?.reviewMoveLog).toBeNull();
    expect(parsed?.focusGoalMinutes).toBeNull();
    expect(parsed?.heatmapRange).toBeNull();
    expect(parsed?.calendarReminderMinutes).toBeNull();

    const local = makeLocal();
    const plan = resolveBackupRestore(parsed!, local, {
      reviewMoveLog: "replace",
      focusGoalMinutes: "replace",
      heatmapRange: "replace",
      calendarReminderMinutes: "replace",
    });
    expect(plan.statuses.reviewMoveLog).toBe("absent");
    expect(plan.statuses.focusGoalMinutes).toBe("absent");
    expect(plan.statuses.heatmapRange).toBe("absent");
    expect(plan.statuses.calendarReminderMinutes).toBe("absent");
    expect(plan.statuses.weekPlan).toBe("absent");
    expect(plan.statuses.shoppingOrder).toBe("absent");
    expect(plan.sections.weekPlan).toBe(local.weekPlan);
    expect(plan.sections.shoppingOrder).toBe(local.shoppingOrder);
    expect(plan.sections.reviewMoveLog).toBe(local.reviewMoveLog);
    expect(plan.sections.focusGoalMinutes).toBe(local.focusGoalMinutes);
    expect(plan.sections.heatmapRange).toBe(local.heatmapRange);
    expect(plan.sections.calendarReminderMinutes).toBe(local.calendarReminderMinutes);
    expect(plan.replaced).toEqual([
      "focusHistory",
      "savedSearches",
      "itemHistory",
      "reminderHistory",
      "restockState",
      "shoppingState",
    ]);
    expect(plan.storageWrites.map((write) => write.key).sort()).toEqual(
      [FOCUS_LOG_STORAGE_KEY, SAVED_SEARCHES_STORAGE_KEY].sort(),
    );

    const summaries = backupSectionSummaries(parsed!);
    expect(
      summaries
        .filter((summary) => summary.count === null)
        .map((summary) => summary.id),
    ).toEqual([
      "shoppingExtras",
      "reviewMoveLog",
      "focusGoalMinutes",
      "heatmapRange",
      "calendarReminderMinutes",
      "weekPlan",
      "shoppingTripArchive",
      "weekDigestArchive",
      "shoppingOrder",
    ]);
  });
});
