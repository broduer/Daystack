import { describe, expect, it } from "vitest";
import type { BackupPreviewLocal } from "../lib/backup-preview";
import { backupSectionSummaries } from "../lib/backup-restore";
import { emptyParsedBackup, originalFilePlanText, planOriginalFileRestore, readOriginalFile } from "../lib/original-data-file";
import { emptyRestockState } from "../lib/pantry";
import { emptyPantryWeekPlan } from "../lib/pantry-week-plan";
import { makeSavedSearch } from "../lib/saved-searches";
import { defaultSearchFilters } from "../lib/search";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { emptyShoppingOrder } from "../lib/shopping-order";
import { emptyReset } from "../lib/storage";
import { buildWeekDigest } from "../lib/week-digest";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date();
const reset = emptyReset(NOW);
const milk = makeScenarioItem(NOW, { id: "milk", title: "Milk" });
const soup = makeScenarioItem(NOW, { id: "soup", title: "Soup" });
const focus = (id: string) => ({ id, itemId: "milk", itemTitle: "Tricky \"[{\" title", minutes: 15, finishedAt: NOW.toISOString() });
const trip = (id: string, minutesAgo = 0) => ({ id, completedAt: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Soap"] });

function makeLocal(sections: Partial<BackupPreviewLocal["sections"]> = {}): BackupPreviewLocal {
  return {
    items: [milk],
    reset,
    sections: {
      focusHistory: [], savedSearches: [], itemHistory: [], reminderHistory: [], reviewMoveLog: [],
      restockState: emptyRestockState(), shoppingState: emptyShoppingState(), shoppingExtras: emptyShoppingExtras(),
      focusGoalMinutes: 0, heatmapRange: 30, calendarReminderMinutes: 0, weekPlan: emptyPantryWeekPlan(), shoppingOrder: emptyShoppingOrder(),
      ...sections,
    },
  };
}

describe("reading an original data file", () => {
  it("finds cards and skips broken ones", () => {
    const found = readOriginalFile(JSON.stringify({ version: 1, items: [milk, { id: "bad" }, soup, milk] }));
    expect(found).toMatchObject({ id: "cards" });
    const plan = planOriginalFileRestore(found!, makeLocal());
    expect(plan.parsed.items.map((item) => item.id)).toEqual(["milk", "soup"]);
    expect(plan).toMatchObject({ added: 1, already: 1, noRoom: 0 });
    expect(originalFilePlanText(plan)).toBe("2 readable rows of saved cards found. 1 can be added. 1 is already here.");
    expect(backupSectionSummaries(plan.parsed).every((summary) => summary.count === null)).toBe(true);
  });

  it("finds the whole rows in text that was cut off or broken inside a row", () => {
    const text = JSON.stringify({ version: 1, entries: [focus("a"), focus("b"), focus("c")] });
    for (const cut of [text.length - 1, text.length - 2, text.length - 12]) {
      const found = readOriginalFile(text.slice(0, cut));
      expect(found).toMatchObject({ id: "focusHistory", rowIds: cut > text.length - 3 ? ["a", "b", "c"] : ["a", "b"] });
    }
    const broken = text.replace('"id":"b","itemId"', '"id":"b",,"itemId"');
    expect(readOriginalFile(broken)).toMatchObject({ rowIds: ["a", "c"] });
  });

  it("knows each kind of list from its rows, whatever the file is called", () => {
    const search = makeSavedSearch("Bills", defaultSearchFilters(), NOW, "s");
    expect(readOriginalFile(JSON.stringify({ version: 1, searches: [search, 4] }), "renamed.txt")).toMatchObject({ id: "savedSearches", rowIds: ["s"] });
    expect(readOriginalFile(JSON.stringify([search, {}]))).toMatchObject({ id: "savedSearches" });
    expect(readOriginalFile(JSON.stringify({ version: 1, entries: [trip("t"), {}] }))).toMatchObject({ id: "shoppingTripArchive", rowIds: ["t"] });
  });

  it("refuses files with nothing readable", () => {
    for (const text of ["", "hello", "{}", "[]", "null", "[1,2", '{"items":[{"id":"x"}]}', '{"entries":[', '{"version":1,"goalMinutes":"x"}']) {
      expect(readOriginalFile(text)).toBeNull();
    }
  });
});

describe("adding rows from an original data file", () => {
  it("keeps the device copy when both have the same row", () => {
    const device = { ...focus("a"), minutes: 40 };
    const found = readOriginalFile(JSON.stringify({ version: 1, entries: [focus("a"), focus("b")] }))!;
    const plan = planOriginalFileRestore(found, makeLocal({ focusHistory: [device] }));
    expect(plan.parsed.focusHistory?.find((entry) => entry.id === "a")?.minutes).toBe(40);
    expect(plan).toMatchObject({ id: "focusHistory", added: 1, already: 1 });
    expect(plan.parsed.items).toEqual([milk]);
  });

  it("says how many rows do not fit", () => {
    const found = readOriginalFile(JSON.stringify({ version: 1, entries: [trip("old", 90), trip("older", 99)] }))!;
    const entries = [1, 2, 3, 4].map((n) => trip(`d${n}`, n));
    const plan = planOriginalFileRestore(found, makeLocal({ shoppingTripArchive: { version: 1, entries } }));
    expect(plan).toMatchObject({ added: 1, already: 0, noRoom: 1 });
    expect(originalFilePlanText(plan)).toContain("1 does not fit in the saved list.");
  });

  it("does not replace this device's digest for the same week", () => {
    const digest = buildWeekDigest([], [], NOW);
    const entry = (id: string, savedAt: Date) => ({ id, savedAt: savedAt.toISOString(), digest });
    const device = { version: 1 as const, entries: [entry("device", new Date(NOW.getTime() - 60_000))] };
    const found = readOriginalFile(JSON.stringify({ version: 1, entries: [entry("file", NOW)] }))!;
    const plan = planOriginalFileRestore(found, makeLocal({ weekDigestArchive: device }));
    expect(plan.parsed.weekDigestArchive?.entries.map((row) => row.id)).toEqual(["device"]);
    expect(plan).toMatchObject({ added: 0, already: 1, noRoom: 0 });
  });

  it("starts from a backup that changes nothing", () => {
    expect(backupSectionSummaries(emptyParsedBackup([milk], reset)).filter((summary) => summary.count !== null)).toEqual([]);
  });
});
