import { describe, expect, it } from "vitest";
import {
  buildBackupRestorePreview,
  type BackupPreviewLocal,
  type BackupRestorePreview,
} from "../lib/backup-preview";
import type { LocalBackupState } from "../lib/backup-restore";
import { emptyPantryWeekPlan } from "../lib/pantry-week-plan";
import { emptyShoppingOrder } from "../lib/shopping-order";
import type { ItemHistoryEntry } from "../lib/item-history";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 12 - 1, 23, 9, 0, 0);

function makeItem(id: string, title: string, overrides: Partial<Item> = {}): Item {
  return {
    id,
    title,
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: "Kitchen",
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
    ...overrides,
  };
}

const HISTORY_LOCAL_REMOVED: ItemHistoryEntry = {
  id: "hist-3",
  itemId: "bread",
  itemTitle: "Bread",
  changedAt: NOW.toISOString(),
  kind: "added",
  quantityAdded: 1,
  quantityBefore: 0,
  quantityAfter: 1,
  unit: "loaf",
  expiryBefore: null,
  expiryAfter: null,
};

const HISTORY_SHARED_BEFORE: ItemHistoryEntry = {
  id: "hist-1",
  itemId: "milk",
  itemTitle: "Milk",
  changedAt: NOW.toISOString(),
  kind: "stock-edit",
  quantityAdded: 0,
  quantityBefore: 1,
  quantityAfter: 2,
  unit: "L",
  expiryBefore: null,
  expiryAfter: null,
};

const HISTORY_SHARED_AFTER: ItemHistoryEntry = {
  ...HISTORY_SHARED_BEFORE,
  quantityAfter: 4,
};

const HISTORY_BACKUP_ADDED: ItemHistoryEntry = {
  ...HISTORY_LOCAL_REMOVED,
  id: "hist-2",
  itemId: "eggs",
  itemTitle: "Eggs",
  unit: "box",
};

const LOCAL_SECTIONS: LocalBackupState = {
  focusHistory: [],
  savedSearches: [],
  itemHistory: [HISTORY_SHARED_BEFORE, HISTORY_LOCAL_REMOVED],
  reminderHistory: [],
  restockState: { hiddenUntil: {}, purchases: [] },
  shoppingState: { rows: {} }, shoppingExtras: { extras: [] },
  reviewMoveLog: [],
  focusGoalMinutes: 25,
  heatmapRange: 30,
  calendarReminderMinutes: 0,
  weekPlan: emptyPantryWeekPlan(),
  shoppingOrder: emptyShoppingOrder(),
};

function makeFixture() {
  const localItems = [
    makeItem("milk", "Milk", { quantity: 1, expiresAt: new Date(2026, 11, 25).toISOString() }),
    makeItem("bread", "Bread", { quantity: 1, unit: "loaf" }),
  ];
  const backupItems = [
    makeItem("milk", "Milk", { quantity: 2, expiresAt: new Date(2026, 11, 25).toISOString() }),
    makeItem("eggs", "Eggs", { quantity: 1, unit: "box" }),
  ];
  const parsed = parseBackup(
    serializeBackup({ items: backupItems, reset: emptyReset(NOW) }, NOW, {
      itemHistory: [HISTORY_SHARED_AFTER, HISTORY_BACKUP_ADDED],
      focusGoalMinutes: 45,
      heatmapRange: 90,
      calendarReminderMinutes: 1440,
    }),
    NOW,
  );
  if (!parsed) throw new Error("fixture backup did not parse");
  const local: BackupPreviewLocal = {
    items: localItems,
    reset: { weekKey: emptyReset(NOW).weekKey, done: ["bills"] },
    sections: LOCAL_SECTIONS,
  };
  return { parsed, local };
}

function sectionById(preview: BackupRestorePreview, id: string) {
  const section = preview.sections.find((entry) => entry.id === id);
  if (!section) throw new Error(`missing section ${id}`);
  return section;
}

function groupCounts(section: ReturnType<typeof sectionById>) {
  return Object.fromEntries(section.groups.map((group) => [group.kind, group.count]));
}

describe("backup restore preview", () => {
  it("shows adds, removes, and changes grouped by section with a number for each group", () => {
    const { parsed, local } = makeFixture();
    const preview = buildBackupRestorePreview(parsed, local);

    const cards = sectionById(preview, "cards");
    expect(cards.status).toBe("changed");
    expect(cards.total).toBe(3);
    expect(groupCounts(cards)).toEqual({ added: 1, removed: 1, changed: 1 });
    expect(cards.groups.find((group) => group.kind === "added")?.items).toEqual([
      { id: "eggs", label: "Eggs", detail: "Food · open" },
    ]);
    expect(cards.groups.find((group) => group.kind === "removed")?.items).toEqual([
      { id: "bread", label: "Bread", detail: "Food · open" },
    ]);
    expect(cards.groups.find((group) => group.kind === "changed")?.items).toMatchObject([
      { id: "milk", label: "Milk", detail: "Changed quantity" },
    ]);

    // One section with its own added, removed, and changed groups.
    const itemHistory = sectionById(preview, "itemHistory");
    expect(itemHistory.label).toBe("Item history");
    expect(itemHistory.total).toBe(3);
    expect(itemHistory.groups.map((group) => [group.kind, group.count])).toEqual([
      ["added", 1],
      ["removed", 1],
      ["changed", 1],
    ]);
    expect(itemHistory.groups.find((group) => group.kind === "added")?.items[0]).toMatchObject({
      id: "hist-2",
      label: "Eggs",
      detail: "Added",
    });
    expect(itemHistory.groups.find((group) => group.kind === "removed")?.items[0]).toMatchObject({
      id: "hist-3",
      label: "Bread",
      detail: "Added",
    });
    expect(itemHistory.groups.find((group) => group.kind === "changed")?.items[0]).toMatchObject({
      id: "hist-1",
      label: "Milk",
      detail: "Stock edited",
    });

    // Settings and the reset checklist appear as their own sections.
    expect(groupCounts(sectionById(preview, "focusGoalMinutes"))).toEqual({
      added: 0,
      removed: 0,
      changed: 1,
    });
    expect(sectionById(preview, "focusGoalMinutes").groups[2].items[0]).toMatchObject({
      label: "Daily focus goal",
      detail: "25 min → 45 min",
    });
    expect(sectionById(preview, "heatmapRange").groups[2].items[0]).toMatchObject({
      label: "Heatmap range",
      detail: "30 days → 90 days",
    });
    expect(sectionById(preview, "calendarReminderMinutes").groups[2].items[0]).toMatchObject({
      label: "Calendar reminder",
      detail: "No reminder → 1 day before",
    });
    const reset = sectionById(preview, "reset");
    expect(groupCounts(reset)).toEqual({ added: 0, removed: 1, changed: 0 });
    expect(reset.groups[1].items[0]).toMatchObject({
      id: "bills",
      label: "Glance at bills due this week",
    });

    expect(preview.totals).toEqual({ added: 2, removed: 3, changed: 5, total: 10 });
    expect(preview.changedSections).toBe(6);
    expect(preview.sections).toHaveLength(16);
  });

  it("reduces changes when a section is kept and leaves missing sections empty", () => {
    const { parsed, local } = makeFixture();
    const kept = buildBackupRestorePreview(parsed, local, { itemHistory: "keep" });
    const keptHistory = sectionById(kept, "itemHistory");
    expect(keptHistory.status).toBe("kept");
    expect(keptHistory.total).toBe(0);
    expect(keptHistory.groups.every((group) => group.count === 0)).toBe(true);
    expect(sectionById(kept, "cards").total).toBe(3);
    expect(kept.totals.total).toBe(7);

    const oldParsed = parseBackup(
      JSON.stringify({
        version: 1,
        items: parsed.items,
        reset: emptyReset(NOW),
      }),
      NOW,
    );
    if (!oldParsed) throw new Error("old fixture backup did not parse");
    const oldPreview = buildBackupRestorePreview(oldParsed, local);
    for (const id of [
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
      const section = sectionById(oldPreview, id);
      expect(section.status).toBe("absent");
      expect(section.total).toBe(0);
    }
    expect(sectionById(oldPreview, "cards").total).toBe(3);
  });

  it("leaves local data unchanged while building the preview", () => {
    const { parsed, local } = makeFixture();
    const beforeLocal = JSON.stringify(local);

    const preview = buildBackupRestorePreview(parsed, local);
    expect(preview.totals.total).toBe(10);
    expect(JSON.stringify(local)).toBe(beforeLocal);
    // The dialog cancel path and its write gate are tested in
    // backup-restore-session.test.ts.
  });
});
