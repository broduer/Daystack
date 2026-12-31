import { describe, expect, it } from "vitest";
import { formatShortDate, fromDateInputValue } from "../lib/dates";
import { buildNextRepeatOccurrence } from "../lib/repeat";
import {
  applyQuickRepeatAction,
  repeatLastDoneDate,
  repeatStatusLine,
  repeatSummaryLine,
} from "../lib/repeat-actions";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 30, 9, 0, 0);
const LATER = new Date(2027, 0, 6, 10, 30, 0);

function date(key: string): string {
  const parsed = fromDateInputValue(key);
  if (!parsed) throw new Error(`Bad test date: ${key}`);
  return parsed.toISOString();
}

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "repeat-card",
    title: "Water the plants",
    category: "Home",
    nextAction: "Fill the watering can.",
    dueAt: date("2026-12-31"),
    dueTime: "17:00",
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "weekly",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    ...overrides,
  };
}

describe("recurring card last-done and next-due lines", () => {
  it("marks the spawned repeating copy with the finish time", () => {
    const item = makeItem();
    const spawned = buildNextRepeatOccurrence(item, NOW, "spawned-card");
    expect(spawned).not.toBeNull();
    expect(spawned?.lastDoneAt).toBe(NOW.toISOString());
    expect(spawned?.status).toBe("open");
    expect(spawned?.completedAt).toBeNull();
    expect(spawned?.dueTime).toBe("17:00");
    expect(item.lastDoneAt).toBeUndefined();

    const pausedUntil = applyQuickRepeatAction(
      { ...item, repeatPaused: true, repeatPausedUntil: "2027-01-05" },
      "resume",
      NOW,
    );
    expect(pausedUntil.item.repeatPaused).toBe(false);
    const plainPaused = applyQuickRepeatAction(item, "pause", NOW).item;
    expect(buildNextRepeatOccurrence(plainPaused, NOW, "paused-card")).toBeNull();
  });

  it("reads the last finish from lastDoneAt or from a done card's completion time", () => {
    const done = makeItem({
      id: "done-card",
      status: "done",
      completedAt: LATER.toISOString(),
      lastDoneAt: undefined,
    });
    expect(repeatLastDoneDate(done)?.toISOString()).toBe(LATER.toISOString());
    const doneMarkup = repeatSummaryLine(done, LATER);
    expect(doneMarkup).toBe(
      `Last done: ${formatShortDate(LATER)} · ${repeatStatusLine(done, LATER)}`,
    );

    // A done card's own completion time wins over the previous cycle's lastDoneAt.
    const doneWithHistory = { ...done, lastDoneAt: NOW.toISOString() };
    expect(repeatLastDoneDate(doneWithHistory)?.toISOString()).toBe(LATER.toISOString());
    expect(repeatSummaryLine(doneWithHistory, LATER)).toBe(
      `Last done: ${formatShortDate(LATER)} · ${repeatStatusLine(doneWithHistory, LATER)}`,
    );
    const doneWithoutCompleted = { ...done, completedAt: null, lastDoneAt: NOW.toISOString() };
    expect(repeatLastDoneDate(doneWithoutCompleted)?.toISOString()).toBe(NOW.toISOString());
    expect(repeatLastDoneDate({ ...done, completedAt: "not-a-date", lastDoneAt: NOW.toISOString() })?.toISOString()).toBe(
      NOW.toISOString(),
    );

    const spawned = buildNextRepeatOccurrence(makeItem({ status: "done", completedAt: NOW.toISOString() }), LATER, "next")!;
    expect(spawned.lastDoneAt).toBe(LATER.toISOString());
    expect(repeatLastDoneDate(spawned)?.toISOString()).toBe(LATER.toISOString());
    expect(repeatSummaryLine(spawned, LATER)).toBe(
      `Last done: ${formatShortDate(LATER)} · Next date: ${formatShortDate(fromDateInputValue("2027-01-14")!)}`,
    );

    // Finishing a spawned copy shows the new completion time, not the older spawn time.
    const finishedLater = new Date(2027, 0, 8, 11, 45, 0);
    const doneAfterSpawn = { ...spawned, status: "done" as const, completedAt: finishedLater.toISOString() };
    expect(doneAfterSpawn.lastDoneAt).toBe(LATER.toISOString());
    expect(repeatSummaryLine(doneAfterSpawn, finishedLater)).toBe(
      `Last done: ${formatShortDate(finishedLater)} · ${repeatStatusLine(doneAfterSpawn, finishedLater)}`,
    );

    expect(repeatLastDoneDate(makeItem())).toBeNull();
    expect(repeatSummaryLine(makeItem(), NOW)).toBe(repeatStatusLine(makeItem(), NOW));
    expect(repeatLastDoneDate(makeItem({ lastDoneAt: "not-a-date" }))).toBeNull();
    expect(repeatLastDoneDate({ ...done, completedAt: "not-a-date" })).toBeNull();
    expect(repeatSummaryLine(makeItem({ repeatCycle: "none", lastDoneAt: NOW.toISOString() }), NOW)).toBeNull();
  });

  it("keeps the last-done line when the cycle is skipped and shows the new next due date", () => {
    const spawned = buildNextRepeatOccurrence(makeItem(), NOW, "spawned-card")!;
    const before = repeatSummaryLine(spawned, NOW);
    expect(before).toBe(
      `Last done: ${formatShortDate(NOW)} · Next date: ${formatShortDate(fromDateInputValue("2027-01-14")!)}`,
    );

    const skipped = applyQuickRepeatAction(spawned, "skip", NOW);
    expect(skipped.changed).toBe(true);
    expect(skipped.item.lastDoneAt).toBe(NOW.toISOString());
    expect(skipped.item.dueAt).toBe(date("2027-01-14"));
    const after = repeatSummaryLine(skipped.item, NOW);
    expect(after).toBe(
      `Last done: ${formatShortDate(NOW)} · Next date: ${formatShortDate(fromDateInputValue("2027-01-21")!)}`,
    );

    const paused = applyQuickRepeatAction(skipped.item, "pause", NOW).item;
    expect(repeatSummaryLine(paused, NOW)).toBe(
      `Last done: ${formatShortDate(NOW)} · Paused by you · Next date: ${formatShortDate(fromDateInputValue("2027-01-21")!)}`,
    );
    const skippedWhilePaused = applyQuickRepeatAction(paused, "skip", NOW);
    expect(skippedWhilePaused.changed).toBe(false);
    expect(skippedWhilePaused.item.lastDoneAt).toBe(NOW.toISOString());
    expect(skippedWhilePaused.item.dueAt).toBe(skipped.item.dueAt);
  });
});
