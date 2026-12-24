import { describe, expect, it } from "vitest";
import { fromDateInputValue, toDateInputValue } from "../lib/dates";
import { isOverdue } from "../lib/stack";
import {
  buildWeekReview,
  dueThisWeekLabel,
  moveOverdueItemsToToday,
  moveOverdueToToday,
  overdueReason,
  rescheduleDateError,
  rescheduleOverdueItemToDateKey,
  rescheduleOverdueItemsToDateKey,
  restoreReviewDates,
} from "../lib/week-review";
import type { Item } from "../lib/types";

// Wednesday, December 23, 2026. The week runs Mon Dec 21 to Sun Dec 27.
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

function ids(items: Item[]): string[] {
  return items.map((item) => item.id);
}

describe("week review", () => {
  it("lists what is overdue, what is due this week, and what was done", () => {
    const items: Item[] = [
      makeItem("overdue-due", { title: "Overdue bill", dueAt: date("2026-12-20"), amount: 40 }),
      makeItem("overdue-expiry", {
        title: "Expired milk",
        category: "Food",
        expiresAt: date("2026-12-21"),
      }),
      makeItem("overdue-both", {
        title: "Overdue and expired",
        dueAt: date("2026-12-19"),
        expiresAt: date("2026-12-22"),
      }),
      makeItem("snoozed-future", {
        title: "Snoozed until later",
        status: "snoozed",
        snoozedUntil: "2026-12-25T13:00:00.000Z",
        dueAt: date("2026-12-20"),
      }),
      makeItem("woken-snoozed", {
        title: "Snooze has woken",
        status: "snoozed",
        snoozedUntil: "2026-12-22T13:00:00.000Z",
        dueAt: date("2026-12-27"),
      }),
      makeItem("dual-date", {
        title: "Dual date card",
        dueAt: date("2026-12-20"),
        expiresAt: date("2026-12-26"),
      }),
      makeItem("due-today", { title: "Call the plumber", dueAt: date("2026-12-23") }),
      makeItem("expiring-thu", { title: "Use the spinach", category: "Food", expiresAt: date("2026-12-24") }),
      makeItem("due-fri", { title: "Pay the electric bill", dueAt: date("2026-12-25"), amount: 142 }),
      makeItem("due-sun", { title: "Water the plants", dueAt: date("2026-12-27") }),
      makeItem("next-week", { title: "Renew registration", dueAt: date("2026-12-28") }),
      makeItem("dateless", { title: "Think about the garden" }),
      makeItem("done-this-week-newer", {
        title: "Done on Tuesday",
        status: "done",
        completedAt: new Date(2026, 11, 22, 15, 0).toISOString(),
        dueAt: date("2026-12-20"),
      }),
      makeItem("done-this-week-older", {
        title: "Done on Monday",
        category: "Food",
        status: "done",
        completedAt: new Date(2026, 11, 21, 9, 0).toISOString(),
        expiresAt: date("2026-12-22"),
        estimatedValue: 6,
      }),
      makeItem("done-old", {
        title: "Done last week",
        status: "done",
        completedAt: new Date(2026, 11, 18, 9, 0).toISOString(),
      }),
    ];

    const review = buildWeekReview(items, NOW);
    expect(ids(review.overdue)).toEqual(["overdue-both", "dual-date", "overdue-due", "overdue-expiry"]);
    expect(ids(review.dueThisWeek)).toEqual([
      "due-today",
      "expiring-thu",
      "due-fri",
      "dual-date",
      "woken-snoozed",
      "due-sun",
    ]);
    expect(ids(review.done)).toEqual(["done-this-week-newer", "done-this-week-older"]);

    expect(overdueReason(review.overdue[0], NOW)).toBe("Overdue by 4 days · Expired yesterday");
    expect(dueThisWeekLabel(review.dueThisWeek[0], NOW)).toBe("Due today");
    expect(dueThisWeekLabel(items.find((item) => item.id === "expiring-thu")!, NOW)).toBe("Expires tomorrow");
    expect(dueThisWeekLabel(items.find((item) => item.id === "dual-date")!, NOW)).toBe("Expires Saturday");

    expect(buildWeekReview([], NOW)).toEqual({ overdue: [], dueThisWeek: [], done: [] });
  });

  it("moves an overdue card to today without changing other fields", () => {
    const overdue = makeItem("overdue", {
      title: "Overdue bill",
      dueAt: date("2026-12-20"),
      dueTime: "17:00",
      expiresAt: date("2026-12-21"),
      amount: 40,
      repeatCycle: "monthly",
    });
    const moved = moveOverdueToToday(overdue, NOW);
    expect(toDateInputValue(new Date(moved.dueAt ?? ""))).toBe("2026-12-23");
    expect(toDateInputValue(new Date(moved.expiresAt ?? ""))).toBe("2026-12-23");
    expect(moved.dueTime).toBe("17:00");
    expect(moved.amount).toBe(40);
    expect(moved.repeatCycle).toBe("monthly");
    expect(isOverdue(moved, NOW)).toBe(false);

    const expiredOnly = makeItem("expired", {
      category: "Food",
      expiresAt: date("2026-12-21"),
    });
    const movedExpired = moveOverdueToToday(expiredOnly, NOW);
    expect(movedExpired.dueAt).toBeNull();
    expect(toDateInputValue(new Date(movedExpired.expiresAt ?? ""))).toBe("2026-12-23");
    expect(isOverdue(movedExpired, NOW)).toBe(false);

    const woken = makeItem("woken", {
      status: "snoozed",
      snoozedUntil: "2026-12-22T13:00:00.000Z",
      dueAt: date("2026-12-20"),
    });
    const movedWoken = moveOverdueToToday(woken, NOW);
    expect(movedWoken.status).toBe("open");
    expect(movedWoken.snoozedUntil).toBeNull();

    const dualDate = makeItem("dual-date", {
      dueAt: date("2026-12-20"),
      expiresAt: date("2026-12-26"),
    });
    const movedDual = moveOverdueToToday(dualDate, NOW);
    expect(toDateInputValue(new Date(movedDual.dueAt ?? ""))).toBe("2026-12-23");
    expect(toDateInputValue(new Date(movedDual.expiresAt ?? ""))).toBe("2026-12-26");
    expect(isOverdue(movedDual, NOW)).toBe(false);

    const future = makeItem("future", { dueAt: date("2026-12-25") });
    expect(moveOverdueToToday(future, NOW)).toBe(future);
    const done = makeItem("done", { status: "done", completedAt: NOW.toISOString(), dueAt: date("2026-12-20") });
    expect(moveOverdueToToday(done, NOW)).toBe(done);
  });

  it("picks a new date for an overdue card and rejects bad or past dates", () => {
    const overdue = makeItem("overdue", {
      dueAt: date("2026-12-19"),
      dueTime: "09:00",
      expiresAt: date("2026-12-21"),
    });
    const moved = rescheduleOverdueItemToDateKey(overdue, "2026-12-30", NOW);
    expect(moved).not.toBeNull();
    expect(toDateInputValue(new Date(moved?.dueAt ?? ""))).toBe("2026-12-30");
    expect(toDateInputValue(new Date(moved?.expiresAt ?? ""))).toBe("2026-12-30");
    expect(moved?.dueTime).toBe("09:00");
    expect(isOverdue(moved!, NOW)).toBe(false);

    const expiredOnly = makeItem("expired", { expiresAt: date("2026-12-21") });
    const movedExpired = rescheduleOverdueItemToDateKey(expiredOnly, "2026-12-31", NOW);
    expect(movedExpired?.dueAt).toBeNull();
    expect(toDateInputValue(new Date(movedExpired?.expiresAt ?? ""))).toBe("2026-12-31");

    const rescheduledToday = rescheduleOverdueItemToDateKey(overdue, "2026-12-23", NOW);
    expect(toDateInputValue(new Date(rescheduledToday?.dueAt ?? ""))).toBe("2026-12-23");

    expect(rescheduleDateError("2026-12-23", NOW)).toBeNull();
    expect(rescheduleDateError("2026-12-30", NOW)).toBeNull();
    expect(rescheduleDateError("2026-12-22", NOW)).toContain("today or a later date");
    expect(rescheduleDateError("2026-02-31", NOW)).toContain("valid date");
    expect(rescheduleDateError("", NOW)).toContain("valid date");
    expect(rescheduleOverdueItemToDateKey(overdue, "2026-12-22", NOW)).toBeNull();
    expect(rescheduleOverdueItemToDateKey(overdue, "not-a-date", NOW)).toBeNull();
  });

  it("undoes a review move and puts the card back on its old date", () => {
    const overdue = makeItem("overdue", {
      title: "Overdue bill",
      dueAt: date("2026-12-19"),
      expiresAt: date("2026-12-21"),
    });
    const other = makeItem("other", { dueAt: date("2026-12-25") });
    const initial = [overdue, other];

    const move = moveOverdueItemsToToday(initial, ["overdue"], NOW);
    expect(move.moved).toEqual([{ id: "overdue", dueAt: date("2026-12-19"), expiresAt: date("2026-12-21") }]);
    const movedCard = move.items[0];
    expect(toDateInputValue(new Date(movedCard.dueAt ?? ""))).toBe("2026-12-23");
    expect(isOverdue(movedCard, NOW)).toBe(false);

    // A later title edit must not be erased by undoing the date move.
    const laterEdit = { ...movedCard, title: "Overdue bill, renamed" };
    const restored = restoreReviewDates([laterEdit, other], move.moved);
    expect(restored[0].title).toBe("Overdue bill, renamed");
    expect(restored[0].dueAt).toBe(date("2026-12-19"));
    expect(restored[0].expiresAt).toBe(date("2026-12-21"));
    expect(restored[1]).toBe(other);
    expect(isOverdue(restored[0], NOW)).toBe(true);

    const untouched = [overdue];
    expect(restoreReviewDates(untouched, [])).toBe(untouched);
    expect(restoreReviewDates(untouched, [{ id: "missing", dueAt: null, expiresAt: null }])).toBe(untouched);
  });

  it("moves three picked overdue cards to today or to one new date", () => {
    const first = makeItem("first", { dueAt: date("2026-12-18") });
    const second = makeItem("second", { expiresAt: date("2026-12-20") });
    const third = makeItem("third", { dueAt: date("2026-12-19"), expiresAt: date("2026-12-21") });
    const future = makeItem("future", { dueAt: date("2026-12-26") });
    const items = [first, second, third, future];

    const toToday = moveOverdueItemsToToday(items, ["first", "second", "third"], NOW);
    expect(toToday.moved.map((entry) => entry.id)).toEqual(["first", "second", "third"]);
    expect(toDateInputValue(new Date(toToday.items[0].dueAt ?? ""))).toBe("2026-12-23");
    expect(toDateInputValue(new Date(toToday.items[1].expiresAt ?? ""))).toBe("2026-12-23");
    expect(toDateInputValue(new Date(toToday.items[2].dueAt ?? ""))).toBe("2026-12-23");
    expect(toDateInputValue(new Date(toToday.items[2].expiresAt ?? ""))).toBe("2026-12-23");
    expect(toToday.items[3]).toBe(future);
    for (const entry of toToday.items.slice(0, 3)) expect(isOverdue(entry, NOW)).toBe(false);

    const toNewDate = rescheduleOverdueItemsToDateKey(items, ["first", "second", "third"], "2026-12-30", NOW);
    expect(toNewDate).not.toBeNull();
    expect(toNewDate?.moved).toHaveLength(3);
    expect(toDateInputValue(new Date(toNewDate?.items[0].dueAt ?? ""))).toBe("2026-12-30");
    expect(toDateInputValue(new Date(toNewDate?.items[1].expiresAt ?? ""))).toBe("2026-12-30");
    expect(toDateInputValue(new Date(toNewDate?.items[2].dueAt ?? ""))).toBe("2026-12-30");
    expect(toDateInputValue(new Date(toNewDate?.items[2].expiresAt ?? ""))).toBe("2026-12-30");
    expect(toNewDate?.items[3]).toBe(future);

    const restored = restoreReviewDates(toNewDate?.items ?? [], toNewDate?.moved ?? []);
    expect(restored[0].dueAt).toBe(date("2026-12-18"));
    expect(restored[1].expiresAt).toBe(date("2026-12-20"));
    expect(restored[2].dueAt).toBe(date("2026-12-19"));
    expect(restored[2].expiresAt).toBe(date("2026-12-21"));
    expect(rescheduleOverdueItemsToDateKey(items, ["first", "second", "third"], "2026-12-22", NOW)).toBeNull();
  });

  it("does nothing when a bulk move has no cards picked", () => {
    const items = [makeItem("first", { dueAt: date("2026-12-18") })];
    const today = moveOverdueItemsToToday(items, [], NOW);
    expect(today.moved).toEqual([]);
    expect(today.items).toBe(items);
    expect(today.items[0]).toBe(items[0]);

    const dated = rescheduleOverdueItemsToDateKey(items, [], "2026-12-30", NOW);
    expect(dated).not.toBeNull();
    expect(dated?.moved).toEqual([]);
    expect(dated?.items).toBe(items);

    const alreadyFuture = [makeItem("future", { dueAt: date("2026-12-26") })];
    const skipped = moveOverdueItemsToToday(alreadyFuture, ["future"], NOW);
    expect(skipped.moved).toEqual([]);
    expect(skipped.items).toBe(alreadyFuture);
  });
});
