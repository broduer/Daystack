import { describe, expect, it } from "vitest";
import type { BackupPreviewLocal } from "../lib/backup-preview";
import { buildRecoveredRestore, defaultRecoveredChoices, planRecoveredSection, readBrokenBackup, type RecoveredBackup } from "../lib/broken-backup";
import { buildPantryHistoryEntry } from "../lib/item-history";
import { emptyRestockState } from "../lib/pantry";
import { emptyPantryWeekPlan, weekPlanDayKeys, weekPlanStartKey } from "../lib/pantry-week-plan";
import { makeSavedSearch } from "../lib/saved-searches";
import { defaultSearchFilters } from "../lib/search";
import { emptyShoppingState } from "../lib/shopping";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { emptyShoppingOrder } from "../lib/shopping-order";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import { buildWeekDigest } from "../lib/week-digest";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date();
// Titles that look like backup structure must never be taken for it.
const TRICKY = 'Say "focusHistory": [ { or \\ "items": [';
const milk = makeScenarioItem(NOW, { id: "milk", title: TRICKY });
const soup = makeScenarioItem(NOW, { id: "soup", title: "Soup" });
const focus = (id: string) => ({ id, itemId: "milk", itemTitle: TRICKY, minutes: 15, finishedAt: NOW.toISOString() });
const trip = { id: "t", completedAt: NOW.toISOString(), count: 1, totalQuantity: 1, added: [], clearedExtras: ["Soap"] };
const digest = { ...buildWeekDigest([milk], [], NOW), weekPlan: { days: [], missingIngredients: [], cookedCount: null, cookedDate: null } };
const weekPlan = { version: 1 as const, startKey: weekPlanStartKey(NOW), days: { [weekPlanDayKeys(NOW)[0]!]: ["milk"] } };
const FULL = serializeBackup({ items: [milk, soup], reset: emptyReset(NOW) }, NOW, {
  focusHistory: [focus("a"), focus("b")],
  savedSearches: [makeSavedSearch("Bills", defaultSearchFilters(), NOW, "s")],
  itemHistory: [buildPantryHistoryEntry("added", null, milk, NOW.toISOString(), "h")],
  focusGoalMinutes: 60,
  heatmapRange: 90,
  weekPlan,
  weekDigestArchive: { version: 1, entries: [{ id: "d", savedAt: NOW.toISOString(), digest }] },
  shoppingTripArchive: { version: 1, entries: [trip] },
});

function makeLocal(sections: Partial<BackupPreviewLocal["sections"]> = {}): BackupPreviewLocal {
  return {
    items: [milk],
    reset: emptyReset(NOW),
    sections: {
      focusHistory: [], savedSearches: [], itemHistory: [], reminderHistory: [], reviewMoveLog: [],
      restockState: emptyRestockState(), shoppingState: emptyShoppingState(), shoppingExtras: emptyShoppingExtras(),
      focusGoalMinutes: 30, heatmapRange: 30, calendarReminderMinutes: 0, weekPlan: emptyPantryWeekPlan(), shoppingOrder: emptyShoppingOrder(),
      ...sections,
    },
  };
}
const counts = (found: RecoveredBackup | null) => Object.fromEntries((found?.sections ?? []).map((section) => [section.id, section.kind === "rows" ? section.count : "whole"]));
const ALL = {
  cards: 2, focusHistory: 2, savedSearches: 1, itemHistory: 1, weekDigestArchive: 1, shoppingTripArchive: 1,
  restockState: "whole", shoppingState: "whole", focusGoalMinutes: "whole", heatmapRange: "whole", calendarReminderMinutes: "whole", weekPlan: "whole", shoppingOrder: "whole",
};

describe("reading a broken backup", () => {
  it("reads every section when only one row is bad", () => {
    const file = JSON.parse(FULL);
    file.itemHistory.push({ id: "bad" });
    for (const text of [JSON.stringify(file, null, 2), JSON.stringify(file), JSON.stringify(file, null, 2).replace(/\n/g, "\r\n")]) {
      expect(parseBackup(text, NOW)).toBeNull();
      const found = readBrokenBackup(text, NOW);
      expect(counts(found)).toEqual(ALL);
      expect(found?.sections.find((section) => section.id === "itemHistory")).toMatchObject({ broken: 1, cutOff: false });
      expect(found?.unreadable).toEqual([]);
    }
  });

  it("keeps damage inside one section", () => {
    // A missing quote in the first focus row.
    const at = FULL.indexOf('"itemId"', FULL.indexOf('"focusHistory": ['));
    const found = readBrokenBackup(FULL.slice(0, at) + FULL.slice(at + 1), NOW);
    expect(counts(found)).toEqual({ ...ALL, focusHistory: 1 });
    expect(found?.sections.find((section) => section.id === "focusHistory")).toMatchObject({ broken: 1 });
    const plan = readBrokenBackup(FULL.replace('"startKey"', '"startKey'), NOW);
    expect(plan?.unreadable).toEqual(["weekPlan"]);
    expect(counts(plan).shoppingTripArchive).toBe(1);
  });

  it("only ever returns rows that were in the file, wherever it is cut off", () => {
    let last = -1;
    for (let cut = 0; cut < FULL.length; cut += 7) {
      const found = readBrokenBackup(FULL.slice(0, cut), NOW);
      const total = (found?.sections ?? []).reduce((sum, section) => sum + (section.kind === "rows" ? section.count : 0), 0);
      // A longer file never gives back less.
      expect(total).toBeGreaterThanOrEqual(Math.max(0, last));
      last = total;
      for (const [id, count] of Object.entries(counts(found))) {
        const most = (ALL as Record<string, number | string>)[id];
        if (typeof count === "number") expect(count).toBeLessThanOrEqual(most as number);
        else expect(most).toBe("whole");
      }
      const goal = found?.sections.find((section) => section.id === "focusGoalMinutes");
      if (goal?.kind === "whole") expect(goal.value.focusGoalMinutes).toBe(60);
    }
    expect(last).toBe(8);
  }, 20_000);

  it("survives one wrong character at any place without inventing rows", () => {
    for (let at = 0; at < FULL.length; at += 11) {
      const text = `${FULL.slice(0, at)}#${FULL.slice(at + 1)}`;
      if (parseBackup(text, NOW)) continue;
      const found = counts(readBrokenBackup(text, NOW));
      for (const [id, count] of Object.entries(found)) if (typeof count === "number") expect(count).toBeLessThanOrEqual((ALL as Record<string, number | string>)[id] as number);
      // One wrong character can cost one row, one key, or one value, never the rest of the file.
      expect(Object.keys(found).length).toBeGreaterThanOrEqual(Object.keys(ALL).length - 1);
    }
  }, 20_000);

  it("says what is missing from a cut-off file", () => {
    const found = readBrokenBackup(FULL.slice(0, FULL.indexOf('"id": "b"')), NOW);
    expect(counts(found)).toEqual({ cards: 2, focusHistory: 1 });
    expect(found?.sections[1]).toMatchObject({ cutOff: true });
    expect(found?.absent).toContain("weekPlan");
  });

  it("does not offer placeholders for sections the export could not read", () => {
    const text = serializeBackup({ items: [milk], reset: emptyReset(NOW) }, NOW, { unreadableSections: ["weekPlan", "focusGoalMinutes"] });
    const found = readBrokenBackup(text.slice(0, -4), NOW);
    expect(found?.absent).toEqual(expect.arrayContaining(["weekPlan", "focusGoalMinutes"]));
    expect(counts(found).weekPlan).toBeUndefined();
  });

  it("leaves other files alone", () => {
    for (const text of ["", "hello", "{}", "[]", "null", JSON.stringify({ version: 1, items: [milk, {}] }), JSON.stringify({ version: 1, entries: [{ id: "d", savedAt: NOW.toISOString(), digest }, {}] })]) {
      expect(readBrokenBackup(text, NOW)).toBeNull();
    }
  });
});

describe("choosing what to restore", () => {
  const recovered = readBrokenBackup(FULL.slice(0, -3), NOW)!;
  const plansFor = (local: BackupPreviewLocal) => recovered.sections.map((section) => planRecoveredSection(section, local));

  it("starts with safe additions on and replacements off", () => {
    const local = makeLocal({ focusGoalMinutes: 45 });
    const plans = plansFor(local);
    const chosen = defaultRecoveredChoices(plans);
    expect(chosen.has("cards") && chosen.has("weekPlan") && chosen.has("heatmapRange")).toBe(true);
    expect(chosen.has("focusGoalMinutes")).toBe(false);
    expect(plans.find((plan) => plan.section.id === "focusGoalMinutes")).toMatchObject({ replaces: true, text: "Replaces what is on this device." });
    expect(plans[0]?.text).toBe("2 rows found. 1 can be added. 1 already here.");
  });

  it("changes only what was chosen", () => {
    const local = makeLocal();
    const { parsed, choices } = buildRecoveredRestore(recovered, new Set(["focusHistory", "weekPlan"]), local);
    expect(parsed.items).toEqual(local.items);
    expect(parsed.focusHistory).toHaveLength(2);
    expect(parsed.weekPlan?.days).toEqual(weekPlan.days);
    expect(choices).toEqual({ focusHistory: "replace", weekPlan: "replace" });
    expect([parsed.itemHistory, parsed.savedSearches, parsed.heatmapRange, parsed.shoppingTripArchive]).toEqual([null, null, null, null]);
  });
});
