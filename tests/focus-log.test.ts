import { describe, expect, it } from "vitest";
import {
  FOCUS_LOG_STORAGE_KEY,
  MAX_FOCUS_LOG_ENTRIES,
  appendFocusLogEntry,
  clearFocusHistory,
  focusLogEntryForSession,
  focusMinutesOnDay,
  focusMinutesThisWeek,
  focusStreaks,
  parseFocusLog,
  recentFocusSessions,
  restoreFocusHistory,
  serializeFocusLog,
  type FocusLogEntry,
} from "../lib/focus-log";

// Wednesday, June 17, 2026. The week runs Mon Jun 15 to Sun Jun 21.
const now = new Date(2026, 5, 17, 10, 0, 0);

function at(day: number, hours: number, minutes = 0): string {
  return new Date(2026, 5, day, hours, minutes).toISOString();
}

function entry(overrides: Partial<FocusLogEntry> & Pick<FocusLogEntry, "id" | "finishedAt">): FocusLogEntry {
  return {
    itemId: "item",
    itemTitle: "Card",
    minutes: 15,
    ...overrides,
  };
}

describe("focus history log", () => {
  it("logs a finished session against its card with a stable id", () => {
    const startedAt = new Date(2026, 5, 17, 9, 0, 0).getTime();
    const completedAt = new Date(2026, 5, 17, 9, 25, 0).getTime();
    const log = focusLogEntryForSession(
      {
        itemId: "electric",
        durationSec: 25 * 60,
        startedAt,
        endsAt: null,
        completedAt,
      },
      "Electric bill",
    );
    expect(log).toEqual({
      id: `electric:${startedAt}`,
      itemId: "electric",
      itemTitle: "Electric bill",
      minutes: 25,
      finishedAt: new Date(completedAt).toISOString(),
    });

    // A session that ran out while the app was closed logs at its real deadline.
    const expired = focusLogEntryForSession(
      { itemId: "milk", durationSec: 5 * 60, startedAt, endsAt: startedAt + 5 * 60_000, completedAt: null },
      null,
    );
    expect(expired.minutes).toBe(5);
    expect(expired.itemTitle).toBe("Removed card");
    expect(expired.finishedAt).toBe(new Date(startedAt + 5 * 60_000).toISOString());
  });

  it("appends a session once, keeps newest first, and caps the log", () => {
    const first = entry({ id: "a:1", itemId: "a", finishedAt: at(17, 9) });
    const second = entry({ id: "b:2", itemId: "b", finishedAt: at(17, 10) });
    let log = appendFocusLogEntry([], first);
    expect(log.map((item) => item.id)).toEqual(["a:1"]);
    log = appendFocusLogEntry(log, second);
    expect(log.map((item) => item.id)).toEqual(["b:2", "a:1"]);
    // Logging the same finished session again keeps the first entry unchanged.
    const again = entry({ id: "a:1", itemId: "a", minutes: 99, finishedAt: at(17, 12) });
    log = appendFocusLogEntry(log, again);
    expect(log.map((item) => item.id)).toEqual(["b:2", "a:1"]);
    expect(log.find((item) => item.id === "a:1")?.minutes).toBe(15);
    expect(log.find((item) => item.id === "a:1")?.finishedAt).toBe(at(17, 9));

    const many = Array.from({ length: MAX_FOCUS_LOG_ENTRIES + 5 }, (_, index) =>
      entry({ id: `s:${index}`, finishedAt: new Date(now.getTime() - index * 60_000).toISOString() }),
    );
    expect(appendFocusLogEntry(many, entry({ id: "extra", finishedAt: now.toISOString() }))).toHaveLength(
      MAX_FOCUS_LOG_ENTRIES,
    );
  });

  it("credits elapsed minutes when a session ends before the timer runs out", () => {
    const startedAt = new Date(2026, 5, 17, 9, 0, 0).getTime();
    const endedAt = new Date(2026, 5, 17, 9, 2, 30).getTime();
    const early = focusLogEntryForSession(
      {
        itemId: "rent",
        durationSec: 15 * 60,
        secondsLeft: 12 * 60 + 30,
        startedAt,
        endsAt: startedAt + 15 * 60_000,
        completedAt: endedAt,
      },
      "Pay rent",
    );
    expect(early.minutes).toBe(3);
    expect(early.finishedAt).toBe(new Date(endedAt).toISOString());
    expect(early.id).toBe(`rent:${startedAt}`);

    const almostDone = focusLogEntryForSession(
      { itemId: "rent", durationSec: 15 * 60, secondsLeft: 1, startedAt, endsAt: null, completedAt: endedAt },
      "Pay rent",
    );
    expect(almostDone.minutes).toBe(15);
  });

  it("round-trips the log through storage and ignores broken data", () => {
    expect(FOCUS_LOG_STORAGE_KEY).toBe("daystack:focus-log:v1");
    const entries = [
      entry({ id: "a:1", itemId: "a", itemTitle: "First", minutes: 10, finishedAt: at(17, 9) }),
      entry({ id: "b:2", itemId: "b", itemTitle: "Second", minutes: 20, finishedAt: at(16, 15) }),
    ];
    const raw = serializeFocusLog(entries);
    expect(parseFocusLog(raw)).toEqual(entries);
    expect(parseFocusLog(JSON.stringify(entries))).toEqual(entries);
    expect(parseFocusLog(null)).toEqual([]);
    expect(parseFocusLog("not json")).toEqual([]);
    expect(parseFocusLog(JSON.stringify({ version: 1, entries: [{ id: "bad" }] }))).toEqual([]);
  });

  it("totals focus minutes for today only", () => {
    const entries = [
      entry({ id: "a", minutes: 10, finishedAt: at(17, 8) }),
      entry({ id: "b", minutes: 25, finishedAt: at(17, 9, 30) }),
      entry({ id: "c", minutes: 30, finishedAt: at(16, 20) }),
      entry({ id: "d", minutes: 15, finishedAt: at(15, 11) }),
    ];
    expect(focusMinutesOnDay(entries, now)).toBe(35);
    expect(focusMinutesOnDay(entries, new Date(2026, 5, 16, 12))).toBe(30);
  });

  it("totals focus minutes for the Monday to Sunday week", () => {
    const entries = [
      entry({ id: "last-sun", minutes: 60, finishedAt: at(14, 23) }),
      entry({ id: "mon", minutes: 15, finishedAt: at(15, 0) }),
      entry({ id: "wed", minutes: 30, finishedAt: at(17, 9) }),
      entry({ id: "sun-early", minutes: 20, finishedAt: at(21, 0) }),
      entry({ id: "next-mon", minutes: 40, finishedAt: at(22, 0) }),
    ];
    expect(focusMinutesThisWeek(entries, now)).toBe(65);
    expect(focusMinutesThisWeek(entries, new Date(2026, 5, 21, 12))).toBe(65);
    expect(focusMinutesThisWeek(entries, new Date(2026, 5, 22, 12))).toBe(40);
  });

  it("returns zero for an empty week and an empty history", () => {
    expect(focusMinutesThisWeek([], now)).toBe(0);
    expect(focusMinutesOnDay([], now)).toBe(0);
    expect(recentFocusSessions([], 10)).toEqual([]);
    const otherWeek = [entry({ id: "old", minutes: 30, finishedAt: at(10, 9) })];
    expect(focusMinutesThisWeek(otherWeek, now)).toBe(0);
    expect(focusMinutesOnDay(otherWeek, now)).toBe(0);
  });

  it("lists the last ten sessions, newest first", () => {
    const entries = Array.from({ length: 14 }, (_, index) =>
      entry({
        id: `s:${index}`,
        itemId: `item-${index}`,
        itemTitle: `Card ${index}`,
        finishedAt: new Date(now.getTime() - index * 3_600_000).toISOString(),
      }),
    );
    const recent = recentFocusSessions(entries, 10);
    expect(recent).toHaveLength(10);
    expect(recent[0].itemTitle).toBe("Card 0");
    expect(recent[9].itemTitle).toBe("Card 9");
    expect(recentFocusSessions(entries)).toHaveLength(10);
  });

  it("counts a clean seven-day week as a 7-day current and longest streak", () => {
    const cleanWeek = [15, 16, 17, 18, 19, 20, 21].flatMap((day) => [
      entry({ id: `day-${day}-am`, finishedAt: at(day, 9) }),
      entry({ id: `day-${day}-pm`, finishedAt: at(day, 15) }),
    ]);
    const sunday = new Date(2026, 5, 21, 18, 0, 0);
    expect(focusStreaks(cleanWeek, sunday)).toEqual({ current: 7, longest: 7 });
    // Monday with no session yet keeps the streak through yesterday.
    expect(focusStreaks(cleanWeek, new Date(2026, 5, 22, 8, 0, 0))).toEqual({ current: 7, longest: 7 });
    // After one full missed day, the current streak is gone but the longest stays.
    expect(focusStreaks(cleanWeek, new Date(2026, 5, 23, 8, 0, 0))).toEqual({ current: 0, longest: 7 });
  });

  it("breaks both the current and longest streak at a missed day", () => {
    const withMissedDay = [
      entry({ id: "mon", finishedAt: at(15, 9) }),
      entry({ id: "tue", finishedAt: at(16, 9) }),
      entry({ id: "wed", finishedAt: at(17, 9) }),
      entry({ id: "fri", finishedAt: at(19, 9) }),
    ];
    // Missed Thursday: Friday starts a new 1-day current streak, longest stays 3.
    expect(focusStreaks(withMissedDay, new Date(2026, 5, 19, 12))).toEqual({ current: 1, longest: 3 });
    // Saturday has no session yet, so Friday keeps the current streak alive.
    expect(focusStreaks(withMissedDay, new Date(2026, 5, 20, 8))).toEqual({ current: 1, longest: 3 });
    // Sunday is a full missed day, so the current streak drops to zero.
    expect(focusStreaks(withMissedDay, new Date(2026, 5, 21, 8))).toEqual({ current: 0, longest: 3 });
    // Two clean days then a missed Wednesday: zero on Thursday, longest stays 2.
    const short = [entry({ id: "mon", finishedAt: at(15, 9) }), entry({ id: "tue", finishedAt: at(16, 9) })];
    expect(focusStreaks(short, new Date(2026, 5, 17, 8))).toEqual({ current: 2, longest: 2 });
    expect(focusStreaks(short, new Date(2026, 5, 18, 8))).toEqual({ current: 0, longest: 2 });
    expect(focusStreaks([], new Date(2026, 5, 17, 8))).toEqual({ current: 0, longest: 0 });
  });

  it("undoes a clear and brings the history back, keeping newer sessions", () => {
    const before = [
      entry({ id: "mon", itemId: "a", finishedAt: at(15, 9) }),
      entry({ id: "wed", itemId: "b", finishedAt: at(17, 11) }),
      entry({ id: "fri", itemId: "c", finishedAt: at(19, 14) }),
    ];
    const cleared = clearFocusHistory(before, true);
    expect(cleared).toEqual([]);
    const restored = restoreFocusHistory([], before);
    expect(restored.map((item) => item.id)).toEqual(["fri", "wed", "mon"]);
    expect(restored).toEqual(parseFocusLog(serializeFocusLog(before)));
    expect(focusStreaks(restored, new Date(2026, 5, 19, 18))).toEqual({ current: 1, longest: 1 });

    const newer = entry({ id: "sat", itemId: "d", finishedAt: at(20, 10) });
    const merged = restoreFocusHistory([newer], before);
    expect(merged.map((item) => item.id)).toEqual(["sat", "fri", "wed", "mon"]);

    const duplicate = entry({ id: "wed", itemId: "b", minutes: 99, finishedAt: at(17, 12) });
    const deduped = restoreFocusHistory([duplicate], before);
    expect(deduped.filter((item) => item.id === "wed")).toHaveLength(1);
    expect(deduped.find((item) => item.id === "wed")?.minutes).toBe(99);
  });
});
