import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewMoveLog } from "@/components/review-move-log";
import { ToastProvider } from "@/components/ui/toast";
import { fromDateInputValue, toDateInputValue } from "../lib/dates";
import {
  REVIEW_MOVE_LOG_LIMIT,
  REVIEW_MOVE_LOG_STORAGE_KEY,
  appendReviewMoveLogEntries,
  buildReviewMoveLogEntries,
  clearReviewMoveLog,
  normalizeReviewMoveLog,
  parseReviewMoveLog,
  restoreReviewMoveLog,
  serializeReviewMoveLog,
  type ReviewMoveLogEntry,
} from "../lib/review-log";
import type { Item } from "../lib/types";
import {
  moveOverdueItemsToToday,
  rescheduleOverdueItemsToDateKey,
  reviewShortcutDateKey,
  type ReviewDateShortcut,
} from "../lib/week-review";

// Wednesday, December 23, 2026 at 10:00 local time.
const NOW = new Date(2026, 11, 23, 10, 0, 0);

function date(key: string): string {
  const parsed = fromDateInputValue(key);
  if (!parsed) throw new Error(`Bad test date: ${key}`);
  return parsed.toISOString();
}

function makeItem(id: string, overrides: Partial<Item> = {}): Item {
  return {
    id,
    title: id,
    category: "Home",
    nextAction: "Do the next small step.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 10,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: new Date(2026, 11, 1, 9).toISOString(),
    completedAt: null,
    snoozedUntil: null,
    ...overrides,
  };
}

function logEntry(index: number, movedAt: Date): ReviewMoveLogEntry {
  return {
    id: `move-${index}`,
    movedAt: movedAt.toISOString(),
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
}

describe("week review date shortcuts", () => {
  const expected: Array<[ReviewDateShortcut, string]> = [
    ["tomorrow", "2026-12-24"],
    ["next-monday", "2026-12-28"],
    ["in-a-week", "2026-12-30"],
  ];

  for (const [shortcut, expectedKey] of expected) {
    it(`resolves the ${shortcut} shortcut and moves an overdue card there`, () => {
      expect(reviewShortcutDateKey(shortcut, NOW)).toBe(expectedKey);
      const overdue = makeItem("overdue", { dueAt: date("2026-12-19"), dueTime: "17:00" });
      const other = makeItem("future", { dueAt: date("2026-12-26") });
      const outcome = rescheduleOverdueItemsToDateKey([overdue, other], ["overdue"], expectedKey, NOW);
      expect(outcome).not.toBeNull();
      expect(outcome?.moved).toHaveLength(1);
      expect(toDateInputValue(new Date(outcome?.items[0].dueAt ?? ""))).toBe(expectedKey);
      expect(outcome?.items[0].dueTime).toBe("17:00");
      expect(outcome?.items[1]).toBe(other);
    });
  }

  it("uses the next Monday strictly after today when today is Monday", () => {
    const monday = new Date(2026, 11, 28, 10, 0, 0);
    expect(reviewShortcutDateKey("tomorrow", monday)).toBe("2026-12-29");
    expect(reviewShortcutDateKey("next-monday", monday)).toBe("2027-01-04");
    expect(reviewShortcutDateKey("in-a-week", monday)).toBe("2027-01-04");
    const sunday = new Date(2026, 11, 27, 10, 0, 0);
    expect(reviewShortcutDateKey("next-monday", sunday)).toBe("2026-12-28");
  });
});

describe("review move log", () => {
  it("builds entries with card, from date, and to date from real moves", () => {
    const bill = makeItem("bill", { title: "Electric bill", dueAt: date("2026-12-19") });
    const spinach = makeItem("spinach", {
      title: "Spinach",
      category: "Food",
      expiresAt: date("2026-12-21"),
    });
    const dual = makeItem("dual", {
      title: "Dual date",
      dueAt: date("2026-12-20"),
      expiresAt: date("2026-12-26"),
    });
    const before = [bill, spinach, dual];
    const outcome = moveOverdueItemsToToday(before, ["bill", "spinach", "dual"], NOW);
    let counter = 0;
    const entries = buildReviewMoveLogEntries(before, outcome.items, outcome.moved, NOW.toISOString(), () => {
      counter += 1;
      return `log-${counter}`;
    });
    expect(entries).toHaveLength(3);
    expect(entries.map((entry) => entry.id)).toEqual(["log-1", "log-2", "log-3"]);
    expect(entries.map((entry) => entry.itemTitle)).toEqual(["Electric bill", "Spinach", "Dual date"]);
    expect(entries[0]).toMatchObject({ fromDate: "2026-12-19", toDate: "2026-12-23" });
    expect(entries[1]).toMatchObject({ fromDate: "2026-12-21", toDate: "2026-12-23" });
    // The future expiry on the dual-date card did not move, so the old due date is the "from" date.
    expect(entries[2]).toMatchObject({ fromDate: "2026-12-20", toDate: "2026-12-23" });
    expect(entries.every((entry) => entry.movedAt === NOW.toISOString())).toBe(true);
  });

  it("keeps the last twenty moves newest first", () => {
    let log: ReviewMoveLogEntry[] = [];
    for (let index = 1; index <= 25; index += 1) {
      const movedAt = new Date(NOW.getTime() + index * 60_000);
      log = appendReviewMoveLogEntries(log, [logEntry(index, movedAt)]);
    }
    expect(log).toHaveLength(REVIEW_MOVE_LOG_LIMIT);
    expect(REVIEW_MOVE_LOG_LIMIT).toBe(20);
    expect(log[0].id).toBe("move-25");
    expect(log[1].id).toBe("move-24");
    expect(log[log.length - 1].id).toBe("move-6");
    expect(log.some((entry) => entry.id === "move-5")).toBe(false);

    const empty: ReviewMoveLogEntry[] = [];
    expect(appendReviewMoveLogEntries(empty, [])).toBe(empty);
  });

  it("keeps bulk-move entries in card order at the top of the log", () => {
    const batch = [
      logEntry(1, NOW),
      logEntry(2, NOW),
      logEntry(3, NOW),
    ];
    const older = [logEntry(0, new Date(NOW.getTime() - 60_000))];
    const log = appendReviewMoveLogEntries(older, batch);
    expect(log.map((entry) => entry.id)).toEqual(["move-1", "move-2", "move-3", "move-0"]);
  });

  it("round-trips through storage, sorts, dedupes, and drops bad data", () => {
    const entries = [
      logEntry(1, new Date(NOW.getTime() - 60_000)),
      logEntry(2, NOW),
      logEntry(2, NOW),
    ];
    const normalized = normalizeReviewMoveLog(entries);
    expect(normalized.map((entry) => entry.id)).toEqual(["move-2", "move-1"]);

    const raw = serializeReviewMoveLog(entries);
    const parsed = parseReviewMoveLog(raw);
    expect(parsed.map((entry) => entry.id)).toEqual(["move-2", "move-1"]);
    expect(REVIEW_MOVE_LOG_STORAGE_KEY).toBe("daystack:review-log:v1");
    expect(parseReviewMoveLog(null)).toEqual([]);
    expect(parseReviewMoveLog("not-json")).toEqual([]);
    expect(parseReviewMoveLog(JSON.stringify({ version: 1, entries: [{ id: "", movedAt: "bad" }] }))).toEqual([]);
    expect(
      parseReviewMoveLog(
        JSON.stringify({
          version: 1,
          entries: [{ ...logEntry(1, NOW), toDate: "2026-02-31" }],
        }),
      ),
    ).toEqual([]);
  });

  it("renders log rows with card, from and to date, time, and the clear confirmation", () => {
    const entries = [logEntry(2, NOW), logEntry(1, new Date(NOW.getTime() - 60_000))];
    const markup = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(ReviewMoveLog, {
          entries,
          onClear: () => undefined,
          onUndoClear: () => ({ undone: true }),
          getUndoToken: () => null,
        }),
      ),
    );
    expect(markup).toContain("Card 2");
    expect(markup).toContain("Card 1");
    expect(markup).toContain("Dec 20");
    expect(markup).toContain("Dec 23");
    expect(markup).toContain("10:00 AM");
    expect(markup).toContain("Clear move log");
    expect(markup).toContain("Clear review move log?");
    expect(markup).toContain("Cancel");
    expect(markup).toContain("Clear log");
  });

  it("asks first and keeps every entry when clear is cancelled", () => {
    const entries = [logEntry(2, NOW), logEntry(1, new Date(NOW.getTime() - 60_000))];
    const cancelled = clearReviewMoveLog(entries, false);
    expect(cancelled).toBe(entries);
    expect(cancelled).toHaveLength(2);
    expect(clearReviewMoveLog(entries, true)).toEqual([]);
  });

  it("undoes a clear by putting the cleared moves back", () => {
    const entries = [logEntry(2, NOW), logEntry(1, new Date(NOW.getTime() - 60_000))];
    const cleared = clearReviewMoveLog(entries, true);
    expect(cleared).toEqual([]);
    const restored = restoreReviewMoveLog([], entries);
    expect(restored.map((entry) => entry.id)).toEqual(["move-2", "move-1"]);
    expect(restored).toHaveLength(2);
  });

  it("keeps newer moves made during the undo toast, newest first", () => {
    const entries = [logEntry(2, NOW), logEntry(1, new Date(NOW.getTime() - 60_000))];
    const newer = logEntry(3, new Date(NOW.getTime() + 30_000));
    const restored = restoreReviewMoveLog([newer], entries);
    expect(restored.map((entry) => entry.id)).toEqual(["move-3", "move-2", "move-1"]);
    expect(restored[0]).toEqual(newer);

    const fullCleared: ReviewMoveLogEntry[] = [];
    for (let index = 1; index <= REVIEW_MOVE_LOG_LIMIT; index += 1) {
      fullCleared.push(logEntry(index, new Date(NOW.getTime() - index * 60_000)));
    }
    const lateMoves = [
      logEntry(102, new Date(NOW.getTime() + 60_000)),
      logEntry(101, new Date(NOW.getTime() + 30_000)),
    ];
    const capped = restoreReviewMoveLog(lateMoves, fullCleared);
    expect(capped).toHaveLength(REVIEW_MOVE_LOG_LIMIT);
    expect(capped.slice(0, 2).map((entry) => entry.id)).toEqual(["move-102", "move-101"]);
    expect(capped.some((entry) => entry.id === "move-20")).toBe(false);
    const emptyCleared = restoreReviewMoveLog(lateMoves, []);
    expect(emptyCleared).toBe(lateMoves);
  });
});
