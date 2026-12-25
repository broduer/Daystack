import { describe, expect, it } from "vitest";
import { keptUndoSlot, type KeptUndoClearAccess } from "../lib/kept-action-slots";
import { MAX_FOCUS_LOG_ENTRIES, type FocusLogEntry } from "../lib/focus-log";
import { createFocusClearUndoRecord } from "../lib/focus-clear-undo";
import {
  REMINDER_HISTORY_LIMIT,
  reminderOccurrenceId,
  type ReminderHistoryEntry,
} from "../lib/reminder-history";
import { createReminderClearUndoRecord } from "../lib/reminder-clear-undo";
import {
  REVIEW_MOVE_LOG_LIMIT,
  type ReviewMoveLogEntry,
} from "../lib/review-log";
import { createReviewClearUndoRecord } from "../lib/review-clear-undo";

const NOW = new Date(2026, 11, 24, 12, 0, 0).getTime();
const MINUTE = 60_000;
const DUE_AT = new Date(NOW + 3 * 60 * MINUTE).toISOString();


interface ClearLogHarness<T extends { id: string }> {
  id: "reviewLog" | "reminderHistory" | "focusHistory";
  label: string;
  limit: number;
  makeCleared(count: number): T[];
  makeNewer(count: number): T[];
  edit(entry: T): T;
  editOlder(entry: T): T;
  runApply(
    liveInput: T[],
    cleared: T[],
  ): { applied: boolean; live: T[]; setCalls: number };
}

function reviewEntry(id: string, movedAt: number, itemTitle = `Card ${id}`): ReviewMoveLogEntry {
  return {
    id,
    movedAt: new Date(movedAt).toISOString(),
    itemId: `card-${id}`,
    itemTitle,
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
}

const reviewHarness: ClearLogHarness<ReviewMoveLogEntry> = {
  id: "reviewLog",
  label: "review move log",
  limit: REVIEW_MOVE_LOG_LIMIT,
  makeCleared: (count) =>
    Array.from({ length: count }, (_, index) =>
      reviewEntry(`cleared-${index}`, NOW - (index + 1) * MINUTE),
    ),
  makeNewer: (count) =>
    Array.from({ length: count }, (_, index) =>
      reviewEntry(`live-${index}`, NOW + (index + 1) * MINUTE),
    ),
  edit: (entry) => ({
    ...entry,
    movedAt: new Date(NOW + 5 * MINUTE).toISOString(),
    itemTitle: "Edited move",
  }),
  editOlder: (entry) => ({
    ...entry,
    movedAt: new Date(NOW - 15 * MINUTE).toISOString(),
    itemTitle: "Older edited move",
  }),
  runApply: (liveInput, cleared) => {
    const slot = keptUndoSlot("reviewLog");
    if (slot.kind !== "clear") throw new Error("reviewLog must be a clear slot");
    let live = liveInput;
    let setCalls = 0;
    const access: KeptUndoClearAccess = {
      getReviewEntries: () => live,
      setReviewEntries: (next) => {
        setCalls += 1;
        live = next;
      },
    };
    const applied = slot.apply(
      access,
      createReviewClearUndoRecord(cleared, new Date(NOW)),
    );
    return { applied, live, setCalls };
  },
};

function reminderEntry(
  id: string,
  occurredAt: number,
  overrides: Partial<ReminderHistoryEntry> = {},
): ReminderHistoryEntry {
  return {
    id: reminderOccurrenceId(`card-${id}`, DUE_AT),
    itemId: `card-${id}`,
    itemTitle: `Card ${id}`,
    dueAt: DUE_AT,
    outcome: "shown",
    snoozedTo: null,
    occurredAt: new Date(occurredAt).toISOString(),
    ...overrides,
  };
}

const reminderHarness: ClearLogHarness<ReminderHistoryEntry> = {
  id: "reminderHistory",
  label: "reminder history",
  limit: REMINDER_HISTORY_LIMIT,
  makeCleared: (count) =>
    Array.from({ length: count }, (_, index) =>
      reminderEntry(`cleared-${index}`, NOW - (index + 1) * MINUTE),
    ),
  makeNewer: (count) =>
    Array.from({ length: count }, (_, index) =>
      reminderEntry(`live-${index}`, NOW + (index + 1) * MINUTE),
    ),
  edit: (entry) => ({
    ...entry,
    occurredAt: new Date(NOW + 5 * MINUTE).toISOString(),
    outcome: "done",
    itemTitle: "Edited reminder",
  }),
  editOlder: (entry) => ({
    ...entry,
    occurredAt: new Date(NOW - 15 * MINUTE).toISOString(),
    outcome: "done",
    itemTitle: "Older edited reminder",
  }),
  runApply: (liveInput, cleared) => {
    const slot = keptUndoSlot("reminderHistory");
    if (slot.kind !== "clear") throw new Error("reminderHistory must be a clear slot");
    let live = liveInput;
    let setCalls = 0;
    const access: KeptUndoClearAccess = {
      getReminderEntries: () => live,
      setReminderEntries: (next) => {
        setCalls += 1;
        live = next;
      },
    };
    const applied = slot.apply(
      access,
      createReminderClearUndoRecord(cleared, new Date(NOW)),
    );
    return { applied, live, setCalls };
  },
};

function focusEntry(id: string, finishedAt: number): FocusLogEntry {
  return {
    id,
    itemId: `card-${id}`,
    itemTitle: `Card ${id}`,
    minutes: 25,
    finishedAt: new Date(finishedAt).toISOString(),
  };
}

const focusHarness: ClearLogHarness<FocusLogEntry> = {
  id: "focusHistory",
  label: "focus history",
  limit: MAX_FOCUS_LOG_ENTRIES,
  makeCleared: (count) =>
    Array.from({ length: count }, (_, index) =>
      focusEntry(`cleared-${index}`, NOW - (index + 1) * MINUTE),
    ),
  makeNewer: (count) =>
    Array.from({ length: count }, (_, index) =>
      focusEntry(`live-${index}`, NOW + (index + 1) * MINUTE),
    ),
  edit: (entry) => ({
    ...entry,
    finishedAt: new Date(NOW + 5 * MINUTE).toISOString(),
    minutes: entry.minutes + 10,
    itemTitle: "Edited session",
  }),
  editOlder: (entry) => ({
    ...entry,
    finishedAt: new Date(NOW - 15 * MINUTE).toISOString(),
    minutes: entry.minutes + 10,
    itemTitle: "Older edited session",
  }),
  runApply: (liveInput, cleared) => {
    const slot = keptUndoSlot("focusHistory");
    if (slot.kind !== "clear") throw new Error("focusHistory must be a clear slot");
    let live = liveInput;
    let setCalls = 0;
    const access: KeptUndoClearAccess = {
      getFocusEntries: () => live,
      setFocusEntries: (next) => {
        setCalls += 1;
        live = next;
      },
    };
    const applied = slot.apply(
      access,
      createFocusClearUndoRecord(cleared, new Date(NOW)),
    );
    return { applied, live, setCalls };
  },
};

const HARNESSES: readonly ClearLogHarness<{ id: string }>[] = [
  reviewHarness as ClearLogHarness<{ id: string }>,
  reminderHarness as ClearLogHarness<{ id: string }>,
  focusHarness as ClearLogHarness<{ id: string }>,
];

describe.each(HARNESSES.map((harness) => [harness.label, harness] as const))(
  "%s clear-log merge boundaries",
  (_label, harness) => {
    it("restores cleared entries beside newer live entries when the cap has room", () => {
      const cleared = harness.makeCleared(2);
      const live = harness.makeNewer(2);
      const result = harness.runApply(live, cleared);

      expect(result.applied).toBe(true);
      expect(result.setCalls).toBe(1);
      expect(result.live).toHaveLength(4);
      expect(result.live.slice(0, 2).map((entry) => entry.id).sort()).toEqual(
        live.map((entry) => entry.id).sort(),
      );
      expect(result.live.slice(2).map((entry) => entry.id).sort()).toEqual(
        cleared.map((entry) => entry.id).sort(),
      );
    });

    it("restores when newer entries plus cleared entries exactly fill the cap", () => {
      const cleared = harness.makeCleared(2);
      const live = harness.makeNewer(harness.limit - 2);
      const result = harness.runApply(live, cleared);

      expect(result.applied).toBe(true);
      expect(result.setCalls).toBe(1);
      expect(result.live).toHaveLength(harness.limit);
      for (const entry of cleared) {
        expect(result.live.some((restored) => restored.id === entry.id)).toBe(true);
      }
      for (const entry of live) {
        expect(result.live.some((restored) => restored.id === entry.id)).toBe(true);
      }
    });

    it("refuses changed when one extra newer entry would drop a cleared entry", () => {
      const cleared = harness.makeCleared(2);
      const live = harness.makeNewer(harness.limit - 1);
      const result = harness.runApply(live, cleared);

      expect(result.applied).toBe(false);
      expect(result.setCalls).toBe(0);
      expect(result.live).toBe(live);
      expect(result.live).toHaveLength(harness.limit - 1);
      expect(result.live.some((entry) => entry.id.startsWith("cleared-"))).toBe(false);
    });

    it("refuses changed when a same-id live entry has edited content", () => {
      const cleared = harness.makeCleared(2);
      const edited = harness.edit(cleared[0]);
      const live = [edited];
      const result = harness.runApply(live, cleared);

      expect(result.applied).toBe(false);
      expect(result.setCalls).toBe(0);
      expect(result.live).toBe(live);
      expect(result.live).toEqual([edited]);
    });

    it("refuses changed when a same-id live entry has older edited content", () => {
      const cleared = harness.makeCleared(2);
      const edited = harness.editOlder(cleared[0]);
      const live = [edited];
      const result = harness.runApply(live, cleared);

      expect(result.applied).toBe(false);
      expect(result.setCalls).toBe(0);
      expect(result.live).toBe(live);
      expect(result.live).toEqual([edited]);
    });

    it("accepts a same-id live entry with unchanged content and keeps one copy", () => {
      const cleared = harness.makeCleared(1);
      const live = cleared.map((entry) => ({ ...entry }));
      const result = harness.runApply(live, cleared);

      expect(result.applied).toBe(true);
      expect(result.setCalls).toBe(1);
      expect(result.live).toHaveLength(1);
      expect(result.live[0]).toEqual(cleared[0]);
    });
  },
);
