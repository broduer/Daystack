import { describe, expect, it } from "vitest";
import {
  cancelBackupRestore,
  commitBackupRestore,
  createBackupRestoreSession,
  previewBackupRestore,
  setBackupRestoreChoice,
  type BackupRestoreApplyHooks,
} from "../lib/backup-restore-session";
import type { BackupPreviewLocal } from "../lib/backup-preview";
import type { LocalBackupState } from "../lib/backup-restore";
import { emptyPantryWeekPlan } from "../lib/pantry-week-plan";
import { emptyShoppingOrder } from "../lib/shopping-order";
import { emptyReset, parseBackup, serializeBackup } from "../lib/storage";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

function makeItem(id: string, title: string, quantity = 1): Item {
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
    quantity,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
  };
}

const LOCAL_SECTIONS: LocalBackupState = {
  focusHistory: [],
  savedSearches: [],
  itemHistory: [],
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
  const local: BackupPreviewLocal = {
    items: [makeItem("milk", "Milk", 1), makeItem("bread", "Bread", 1)],
    reset: { weekKey: emptyReset(NOW).weekKey, done: ["bills"] },
    sections: JSON.parse(JSON.stringify(LOCAL_SECTIONS)) as LocalBackupState,
  };
  const parsed = parseBackup(
    serializeBackup(
      {
        items: [makeItem("milk", "Milk", 2), makeItem("eggs", "Eggs", 1)],
        reset: emptyReset(NOW),
      },
      NOW,
      { focusGoalMinutes: 45 },
    ),
    NOW,
  );
  if (!parsed) throw new Error("fixture backup did not parse");
  return { parsed, local };
}

function spyHooks() {
  const calls = {
    main: [] as Array<{ items: Item[]; reset: { weekKey: string; done: string[] } }>,
    sections: [] as LocalBackupState[],
    writes: [] as Array<[string, string]>,
  };
  const hooks: BackupRestoreApplyHooks = {
    applyMain: (items, reset) => {
      calls.main.push({ items, reset });
    },
    applySections: (sections) => {
      calls.sections.push(sections);
    },
    writeStorage: (key, value) => {
      calls.writes.push([key, value]);
    },
  };
  return { calls, hooks };
}

describe("backup restore session gate", () => {
  it("uses the frozen snapshot for preview and confirm even after local data changes", () => {
    const { parsed, local } = makeFixture();
    const session = createBackupRestoreSession(parsed, local);
    expect(previewBackupRestore(session).totals).toEqual({
      added: 1,
      removed: 2,
      changed: 2,
      total: 5,
    });

    // Changes made after the file was picked cannot change the preview or the restore.
    local.items.push(makeItem("late", "Late card", 1));
    local.items[0].quantity = 99;
    local.reset.done.push("meals");
    local.sections.focusGoalMinutes = 99;
    local.sections.itemHistory.push({
      id: "late-history",
      itemId: "late",
      itemTitle: "Late card",
      changedAt: NOW.toISOString(),
      kind: "added",
      quantityAdded: 1,
      quantityBefore: 0,
      quantityAfter: 1,
      unit: "L",
      expiryBefore: null,
      expiryAfter: null,
    });

    const preview = previewBackupRestore(session);
    expect(preview.totals.total).toBe(5);
    const focusGoal = preview.sections.find((section) => section.id === "focusGoalMinutes");
    expect(focusGoal?.groups[2].items[0]).toMatchObject({
      label: "Daily focus goal",
      detail: "25 min → 45 min",
    });

    const kept = setBackupRestoreChoice(session, "focusGoalMinutes", "keep");
    expect(previewBackupRestore(kept).totals.total).toBe(4);
    expect(session.choices.focusGoalMinutes).toBeUndefined();

    const { calls, hooks } = spyHooks();
    const result = commitBackupRestore(kept, hooks);
    expect(result?.count).toBe(2);
    expect(result?.plan.statuses.focusGoalMinutes).toBe("kept");
    expect(result?.plan.sections.focusGoalMinutes).toBe(25);
    expect(calls.main).toHaveLength(1);
    expect(calls.main[0].items.map((item) => item.title)).toEqual(["Milk", "Eggs"]);
    expect(calls.main[0].reset).toEqual(emptyReset(NOW));
    expect(calls.sections).toHaveLength(1);
    expect(calls.sections[0].focusGoalMinutes).toBe(25);
    expect(calls.writes).not.toContainEqual(expect.arrayContaining(["daystack:focus-goal:v1"]));
    expect(calls.writes.some(([key]) => key === "daystack:focus-log:v1")).toBe(true);

    // A confirmed session cannot write a second time.
    expect(commitBackupRestore(kept, hooks)).toBeNull();
    expect(calls.main).toHaveLength(1);
    expect(calls.sections).toHaveLength(1);
    expect(calls.writes).toHaveLength(result?.plan.storageWrites.length ?? 0);
  });

  it("writes nothing through the commit gate when a restore is cancelled", () => {
    const { parsed, local } = makeFixture();
    const session = createBackupRestoreSession(parsed, local);
    const preview = previewBackupRestore(session);
    expect(preview.totals.total).toBe(5);

    const before = JSON.stringify(local);
    const { calls, hooks } = spyHooks();
    const cancelled = cancelBackupRestore(session);
    expect(cancelled.status).toBe("cancelled");
    expect(setBackupRestoreChoice(cancelled, "focusGoalMinutes", "keep")).toBe(cancelled);

    // The real dialog cancel path marks the session cancelled. The only write
    // gate then refuses it and calls none of the apply or storage hooks.
    expect(commitBackupRestore(cancelled, hooks)).toBeNull();
    expect(calls).toEqual({ main: [], sections: [], writes: [] });
    expect(JSON.stringify(local)).toBe(before);
  });

  it("applies local sections and writes storage once on confirm", () => {
    const { parsed, local } = makeFixture();
    const session = createBackupRestoreSession(parsed, local);
    const { calls, hooks } = spyHooks();
    const result = commitBackupRestore(session, hooks);
    expect(result?.plan.statuses.focusGoalMinutes).toBe("replaced");
    expect(calls.main).toHaveLength(1);
    expect(calls.main[0].items.map((item) => item.title)).toEqual(["Milk", "Eggs"]);
    expect(calls.sections).toHaveLength(1);
    expect(calls.sections[0].focusGoalMinutes).toBe(45);
    expect(calls.writes.some(([key, value]) => key === "daystack:focus-goal:v1" && value.includes("45"))).toBe(true);
    expect(calls.sections[0].reviewMoveLog).toEqual([]);
    expect(calls.sections[0].reminderHistory).toEqual([]);
    expect(calls.sections[0].itemHistory).toEqual([]);
  });
});
