import { describe, expect, it } from "vitest";
import {
  buildVault,
  buildVaultForecast,
  buildVaultPaidTrend,
  VAULT_FORECAST_DAYS,
  VAULT_FORECAST_WEEKS,
  VAULT_PAID_TREND_MONTHS,
} from "../lib/vault";
import { addDays, endOfDay, fromDateInputValue } from "../lib/dates";
import type { Item } from "../lib/types";

// Wednesday, December 23, 2026 at 9:00 local time.
const NOW = new Date(2026, 11, 23, 9, 0, 0);

function item(overrides: Partial<Item>): Item {
  return {
    id: Math.random().toString(36).slice(2),
    title: "Test bill",
    category: "Money",
    nextAction: "Pay it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "none",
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

function dueIn(days: number): string {
  return endOfDay(addDays(NOW, days)).toISOString();
}

describe("vault 30-day forecast", () => {
  it("totals open bills from today through day 30 and buckets them by week", () => {
    const items = [
      item({ id: "today", title: "Today bill", dueAt: dueIn(0), amount: 10 }),
      item({ id: "day6", title: "Day 6 bill", dueAt: dueIn(6), amount: 20 }),
      item({ id: "day7", title: "Day 7 bill", dueAt: dueIn(7), amount: 30 }),
      item({ id: "day27", title: "Day 27 bill", dueAt: dueIn(27), amount: 40 }),
      item({ id: "day30", title: "Day 30 bill", dueAt: dueIn(30), amount: 50 }),
      item({ id: "day31", title: "Day 31 bill", dueAt: dueIn(31), amount: 999 }),
      item({ id: "overdue", title: "Overdue bill", dueAt: dueIn(-1), amount: 77 }),
      item({
        id: "paid",
        title: "Paid bill",
        dueAt: dueIn(3),
        amount: 55,
        status: "done",
        completedAt: NOW.toISOString(),
      }),
      item({
        id: "snoozed",
        title: "Snoozed bill",
        dueAt: dueIn(4),
        amount: 66,
        status: "snoozed",
        snoozedUntil: addDays(NOW, 2).toISOString(),
      }),
      item({ id: "no-date", title: "No date bill", amount: 88 }),
      item({ id: "food", title: "Not a bill", category: "Food", dueAt: dueIn(2), amount: 12 }),
    ];
    const forecast = buildVaultForecast(items, NOW);
    expect(VAULT_FORECAST_DAYS).toBe(30);
    expect(forecast.count).toBe(5);
    expect(forecast.total).toBe(150);
    expect(forecast.items.map((bill) => bill.id)).toEqual([
      "today",
      "day6",
      "day7",
      "day27",
      "day30",
    ]);
    expect(forecast.items[0]).toMatchObject({ title: "Today bill", amount: 10 });
    expect(forecast.items[0].dueAt).toBe(dueIn(0));

    expect(forecast.weeks).toHaveLength(VAULT_FORECAST_WEEKS);
    expect(forecast.weeks.map((week) => week.label)).toEqual([
      "Week 1",
      "Week 2",
      "Week 3",
      "Week 4",
      "Week 5",
    ]);
    expect(forecast.weeks.map((week) => week.total)).toEqual([30, 30, 0, 40, 50]);
    expect(forecast.weeks.map((week) => week.count)).toEqual([2, 1, 0, 1, 1]);
    expect(forecast.weeks[0]).toMatchObject({ startKey: "2026-12-23", endKey: "2026-12-29" });
    expect(forecast.weeks[1]).toMatchObject({ startKey: "2026-12-30", endKey: "2027-01-05" });
    expect(forecast.weeks[4]).toMatchObject({ startKey: "2027-01-20", endKey: "2027-01-22" });
  });

  it("leaves a bill already paid this month out of the forecast and counts it in paid history", () => {
    const paid = item({
      id: "paid",
      title: "Internet",
      dueAt: dueIn(1),
      amount: 80,
      status: "done",
      completedAt: new Date(2026, 11, 10, 12, 0, 0).toISOString(),
    });
    const open = item({ id: "open", title: "Electric bill", dueAt: dueIn(1), amount: 60 });
    const items = [paid, open];
    const forecast = buildVaultForecast(items, NOW);
    expect(forecast.total).toBe(60);
    expect(forecast.count).toBe(1);
    expect(forecast.items.map((bill) => bill.id)).toEqual(["open"]);

    const trend = buildVaultPaidTrend(items, NOW);
    expect(trend).toHaveLength(VAULT_PAID_TREND_MONTHS);
    const december = trend[trend.length - 1];
    expect(december).toMatchObject({ key: "2026-12", label: "Dec", total: 80, count: 1 });
    expect(trend.every((month) => month.total === 80 || month.total === 0)).toBe(true);
  });

  it("totals paid per month for the last six months, oldest first", () => {
    const month = (year: number, monthIndex: number, day = 15) =>
      new Date(year, monthIndex, day, 12, 0, 0).toISOString();
    const items = [
      item({
        id: "jun",
        title: "Too old",
        amount: 500,
        status: "done",
        completedAt: month(2026, 5, 30),
      }),
      item({
        id: "jul",
        title: "July bill",
        amount: 19.99,
        status: "done",
        completedAt: month(2026, 6, 1),
      }),
      item({
        id: "jul2",
        title: "Second July bill",
        amount: 0.1,
        status: "done",
        completedAt: month(2026, 6, 20),
      }),
      item({
        id: "sep",
        title: "September renewal",
        amount: 89,
        status: "done",
        completedAt: month(2026, 8, 5),
      }),
      item({
        id: "dec",
        title: "December bill",
        amount: 142,
        status: "done",
        completedAt: month(2026, 11, 10),
      }),
      item({ id: "open", title: "Still open", amount: 70, status: "open" }),
      item({
        id: "nodone",
        title: "No completion date",
        amount: 40,
        status: "done",
        completedAt: null,
      }),
      item({
        id: "food",
        title: "Food value",
        category: "Food",
        amount: 25,
        status: "done",
        completedAt: month(2026, 11, 11),
      }),
    ];
    const trend = buildVaultPaidTrend(items, NOW);
    expect(trend.map((entry) => entry.key)).toEqual([
      "2026-07",
      "2026-08",
      "2026-09",
      "2026-10",
      "2026-11",
      "2026-12",
    ]);
    expect(trend.map((entry) => entry.label)).toEqual(["Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
    expect(trend.map((entry) => entry.total)).toEqual([20.09, 0, 89, 0, 0, 142]);
    expect(trend.map((entry) => entry.count)).toEqual([2, 0, 1, 0, 0, 1]);
  });

  it("returns zero totals, empty bills, and flat bars for an empty Vault", () => {
    const forecast = buildVaultForecast([], NOW);
    expect(forecast).toEqual({
      total: 0,
      count: 0,
      items: [],
      weeks: expect.any(Array),
    });
    expect(forecast.weeks).toHaveLength(5);
    expect(forecast.weeks.every((week) => week.total === 0 && week.count === 0)).toBe(true);

    const trend = buildVaultPaidTrend([], NOW);
    expect(trend).toHaveLength(6);
    expect(trend.every((month) => month.total === 0 && month.count === 0)).toBe(true);
    expect(buildVault([], NOW)).toMatchObject({ dueThisMonth: 0, overdueCount: 0, items: [] });

    // Non-Vault cards alone still count as an empty forecast and trend.
    const foodOnly = [item({ id: "milk", category: "Food", dueAt: dueIn(2), amount: 4 })];
    expect(buildVaultForecast(foodOnly, NOW).count).toBe(0);
    expect(buildVaultPaidTrend(foodOnly, NOW).every((month) => month.total === 0)).toBe(true);
    expect(fromDateInputValue("2026-12-23")).not.toBeNull();
  });
});
