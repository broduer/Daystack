import { describe, expect, it } from "vitest";
import { readLocalBackupForExport } from "../lib/backup-restore";
import {
  DAMAGED_CARDS_STORAGE_KEY,
  captureDamagedRawValues,
  damagedOriginalWrites,
  damagedDataText,
  findDamagedData,
  normalizeDamagedRawValues,
} from "../lib/damaged-data";
import { FOCUS_GOAL_STORAGE_KEY, serializeFocusGoal } from "../lib/focus-goal";
import { FOCUS_HEATMAP_STORAGE_KEY, serializeFocusHeatmapRange } from "../lib/focus-heatmap";
import { FOCUS_LOG_STORAGE_KEY, serializeFocusLog } from "../lib/focus-log";
import { CALENDAR_STORAGE_KEY, serializeCalendarSettings } from "../lib/ics-settings";
import { ITEM_HISTORY_STORAGE_KEY, buildPantryHistoryEntry, serializeItemHistory } from "../lib/item-history";
import { RESTOCK_STATE_STORAGE_KEY, emptyRestockState, serializeRestockState } from "../lib/pantry";
import { PANTRY_WEEK_PLAN_STORAGE_KEY, emptyPantryWeekPlan, serializePantryWeekPlan } from "../lib/pantry-week-plan";
import { REMINDER_HISTORY_STORAGE_KEY, serializeReminderHistory } from "../lib/reminder-history";
import { REVIEW_MOVE_LOG_STORAGE_KEY, serializeReviewMoveLog } from "../lib/review-log";
import { SAVED_SEARCHES_STORAGE_KEY, makeSavedSearch, serializeSavedSearches } from "../lib/saved-searches";
import { defaultSearchFilters } from "../lib/search";
import { SHOPPING_STATE_STORAGE_KEY, emptyShoppingState, serializeShoppingState } from "../lib/shopping";
import { SHOPPING_EXTRAS_STORAGE_KEY, emptyShoppingExtras, serializeShoppingExtras } from "../lib/shopping-extras";
import { SHOPPING_ORDER_STORAGE_KEY, emptyShoppingOrder, serializeShoppingOrder } from "../lib/shopping-order";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, emptyShoppingTripArchive, serializeShoppingTripArchive } from "../lib/shopping-trip-archive";
import { STORAGE_KEY, emptyReset, parseBackup, parsePersisted, serializeBackup, serializePersisted } from "../lib/storage";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY, emptyWeekDigestArchive, serializeWeekDigestArchive } from "../lib/week-digest-archive";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date();
const milk = makeScenarioItem(NOW, { id: "milk", title: "Milk" });
const soup = makeScenarioItem(NOW, { id: "soup", title: "Soup" });
const session = (id: string) => ({ id, itemId: "milk", itemTitle: "Milk", minutes: 15, finishedAt: NOW.toISOString() });
const live: Parameters<typeof readLocalBackupForExport>[1] = {
  pantry: { itemHistory: [], restockState: emptyRestockState(), shoppingState: emptyShoppingState(), shoppingExtras: emptyShoppingExtras() },
  reminderHistory: [],
  reviewMoveLog: [],
};

const HEALTHY: Record<string, string> = {
  [STORAGE_KEY]: serializePersisted({ items: [milk], reset: emptyReset(NOW) }),
  [FOCUS_LOG_STORAGE_KEY]: serializeFocusLog([session("a")]),
  [SAVED_SEARCHES_STORAGE_KEY]: serializeSavedSearches([makeSavedSearch("Bills", defaultSearchFilters(), NOW, "s")]),
  [ITEM_HISTORY_STORAGE_KEY]: serializeItemHistory([buildPantryHistoryEntry("added", null, milk, NOW.toISOString(), "h")]),
  [REMINDER_HISTORY_STORAGE_KEY]: serializeReminderHistory([]),
  [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([]),
  [SHOPPING_EXTRAS_STORAGE_KEY]: serializeShoppingExtras(emptyShoppingExtras()),
  [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: serializeShoppingTripArchive(emptyShoppingTripArchive()),
  [WEEK_DIGEST_ARCHIVE_STORAGE_KEY]: serializeWeekDigestArchive(emptyWeekDigestArchive()),
  [RESTOCK_STATE_STORAGE_KEY]: serializeRestockState(emptyRestockState()),
  [SHOPPING_STATE_STORAGE_KEY]: serializeShoppingState(emptyShoppingState()),
  [PANTRY_WEEK_PLAN_STORAGE_KEY]: serializePantryWeekPlan(emptyPantryWeekPlan()),
  [SHOPPING_ORDER_STORAGE_KEY]: serializeShoppingOrder(emptyShoppingOrder()),
  [FOCUS_GOAL_STORAGE_KEY]: serializeFocusGoal(45),
  [FOCUS_HEATMAP_STORAGE_KEY]: serializeFocusHeatmapRange(30),
  [CALENDAR_STORAGE_KEY]: serializeCalendarSettings({ version: 1, reminderMinutes: 60 }),
};
const from = (values: Record<string, string>) => (key: string) => values[key] ?? null;

describe("finding damaged saved data", () => {
  it("reports nothing for missing or normal data", () => {
    expect(findDamagedData(() => null)).toEqual([]);
    expect(findDamagedData(from(HEALTHY))).toEqual([]);
    expect(findDamagedData(from({ [FOCUS_LOG_STORAGE_KEY]: JSON.stringify([session("old")]) }))).toEqual([]);
  });

  it("finds unreadable text in every saved section and keeps it exactly", () => {
    const broken = Object.fromEntries(Object.keys(HEALTHY).map((key) => [key, `{broken ${key}`]));
    const found = findDamagedData(from(broken));
    expect(found).toHaveLength(Object.keys(HEALTHY).length);
    expect(found.every((section) => section.missing === null && section.repaired === null)).toBe(true);
    const captured = captureDamagedRawValues(from(broken));
    expect(captured[FOCUS_GOAL_STORAGE_KEY]).toBe(broken[FOCUS_GOAL_STORAGE_KEY]);
    expect(captured[DAMAGED_CARDS_STORAGE_KEY]).toBe(broken[STORAGE_KEY]);
    expect(normalizeDamagedRawValues({ ...captured, other: "x" }).damagedRaw).toEqual(captured);
  });

  it("keeps the good rows when one row stops a whole section from loading", () => {
    const raw = JSON.stringify({ version: 1, entries: [session("a"), { id: "bad" }, session("b")] });
    const [section] = findDamagedData(from({ [FOCUS_LOG_STORAGE_KEY]: raw }));
    expect(section).toMatchObject({ id: "focusHistory", readable: 2, missing: 1, raw });
    expect(findDamagedData(from({ [FOCUS_LOG_STORAGE_KEY]: section!.repaired! }))).toEqual([]);
    expect(damagedDataText(section!, "device")).toBe("1 saved focus session could not be read. The other 2 are fine.");
  });

  it("recovers readable cards and repairs the main copy", () => {
    const raw = JSON.stringify({ version: 1, items: [milk, { ...soup, category: "Nope" }], reset: emptyReset(NOW) });
    expect(parsePersisted(raw, NOW)).toBeNull();
    const [cards] = findDamagedData(from({ [STORAGE_KEY]: raw }));
    expect(cards).toMatchObject({ id: "cards", readable: 1, missing: 1, raw });
    const main = cards!.repairWrites.find((write) => write.key === STORAGE_KEY)!;
    expect(parsePersisted(main.value, NOW)?.items.map((item) => item.id)).toEqual(["milk"]);
  });

  it("refuses an Undo copy when the browser blocks a read", () => {
    expect(() => captureDamagedRawValues((key) => {
      if (key === FOCUS_LOG_STORAGE_KEY) throw new Error("Blocked");
      return null;
    })).toThrow();
  });
});

describe("keeping originals", () => {
  const apply = (values: Record<string, string>) => {
    const next = { ...values };
    for (const { key, value } of damagedOriginalWrites(from(values)).flat()) {
      if (value === null) delete next[key];
      else next[key] = value;
    }
    return next;
  };

  it("sets aside every damaged section and leaves the rest alone", () => {
    expect(damagedOriginalWrites(from(HEALTHY))).toEqual([]);
    const broken = Object.fromEntries(Object.keys(HEALTHY).filter((key) => key !== STORAGE_KEY).map((key) => [key, `{broken ${key}`]));
    const next = apply(broken);
    const found = findDamagedData(from(next));
    expect(found).toHaveLength(Object.keys(broken).length);
    expect(found.every((section) => section.stashed && broken[section.sectionKey] === section.raw && next[section.sectionKey] === undefined)).toBe(true);
    expect(damagedOriginalWrites(from(next))).toEqual([]);
    expect(Object.values(captureDamagedRawValues(from(next))).sort()).toEqual(Object.values(broken).sort());
  });

  it("exports the rows in use and names only what is missing", () => {
    const raw = JSON.stringify({ version: 1, entries: [session("a"), { id: "bad" }] });
    const next = apply({ [FOCUS_LOG_STORAGE_KEY]: raw, [FOCUS_GOAL_STORAGE_KEY]: "nope", [SHOPPING_TRIP_ARCHIVE_STORAGE_KEY]: "nope" });
    const { extras, problems } = readLocalBackupForExport(from(next), live);
    expect(extras.focusHistory).toHaveLength(1);
    expect(extras.unreadableSections).toEqual(["shoppingTripArchive", "focusGoalMinutes"]);
    expect(problems.map((problem) => damagedDataText(problem, "file"))).toEqual([
      "1 saved focus session could not be read and is not in the file.",
      "Saved shopping trips could not be read, so none are in the file.",
      "The focus goal could not be read and is not in the file.",
    ]);
    // A goal set after the damage is normal data again.
    const later = readLocalBackupForExport(from({ ...next, [FOCUS_GOAL_STORAGE_KEY]: serializeFocusGoal(60) }), live);
    expect(later.extras.focusGoalMinutes).toBe(60);
    expect(later.extras.unreadableSections).toEqual(["shoppingTripArchive"]);
  });
});

describe("exporting every damaged section", () => {
  const exported = (values: Record<string, string>, liveState = live) => {
    const { extras, problems } = readLocalBackupForExport(from(values), liveState);
    return { parsed: parseBackup(serializeBackup({ items: [], reset: emptyReset(NOW) }, NOW, extras), NOW)!, problems };
  };

  it("marks unreadable sections as not in the file, so a restore keeps the device copy", () => {
    const { parsed, problems } = exported({ ...HEALTHY, [FOCUS_GOAL_STORAGE_KEY]: "nope", [PANTRY_WEEK_PLAN_STORAGE_KEY]: "nope" });
    expect(parsed.focusGoalMinutes).toBeNull();
    expect(parsed.weekPlan).toBeNull();
    expect(parsed.heatmapRange).toBe(30);
    expect(parsed.focusHistory).toHaveLength(1);
    expect(problems.map((problem) => damagedDataText(problem, "file"))).toEqual([
      "The week plan could not be read and is not in the file.",
      "The focus goal could not be read and is not in the file.",
    ]);
  });

  it("puts the readable rows of live sections in the file", () => {
    const good = buildPantryHistoryEntry("added", null, milk, NOW.toISOString(), "h");
    const raw = JSON.stringify({ version: 1, entries: [good, { id: "bad" }] });
    const { parsed, problems } = exported({ [ITEM_HISTORY_STORAGE_KEY]: raw });
    expect(parsed.itemHistory?.map((entry) => entry.id)).toEqual(["h"]);
    expect(problems).toEqual([{ id: "itemHistory", readable: 1, missing: 1 }]);
    const newer = { ...live, pantry: { ...live.pantry, itemHistory: [{ ...good, id: "live" }] } };
    const fromLive = exported({ [ITEM_HISTORY_STORAGE_KEY]: raw }, newer);
    expect(fromLive.parsed.itemHistory?.map((entry) => entry.id)).toEqual(["live"]);
    expect(fromLive.problems).toEqual([]);
  });

  it("ignores unknown names in the unreadable list", () => {
    const file = JSON.parse(serializeBackup({ items: [milk], reset: emptyReset(NOW) }, NOW));
    file.unreadableSections = ["items", "version", "__proto__", "toString", "savedSearches"];
    const parsed = parseBackup(JSON.stringify(file), NOW)!;
    expect(parsed.items).toHaveLength(1);
    expect(parsed.version).toBe(6);
    expect(parsed.savedSearches).toBeNull();
  });
});
