import type { Item } from "./types";
import { isItemActive, isOverdue } from "./stack";
import {
  addDays,
  addMonths,
  calendarDayDiff,
  endOfDay,
  isSameMonth,
  parseIso,
  startOfDay,
  toDateInputValue,
} from "./dates";

export const VAULT_FORECAST_DAYS = 30;
export const VAULT_FORECAST_WEEKS = 5;
export const VAULT_PAID_TREND_MONTHS = 6;

export interface VaultForecastBill {
  id: string;
  title: string;
  /** ISO due timestamp inside the forecast window. */
  dueAt: string;
  amount: number;
}

export interface VaultForecastWeek {
  index: number;
  label: string;
  /** Local yyyy-mm-dd first day of the bucket. */
  startKey: string;
  /** Local yyyy-mm-dd last day of the bucket. */
  endKey: string;
  total: number;
  count: number;
}

export interface VaultForecast {
  total: number;
  count: number;
  items: VaultForecastBill[];
  weeks: VaultForecastWeek[];
}

export interface VaultPaidMonth {
  /** yyyy-mm key. */
  key: string;
  label: string;
  year: number;
  month: number;
  total: number;
  count: number;
}

export interface VaultSummary {
  items: Item[];
  recent: Item[];
  dueThisMonth: number;
  overdueCount: number;
  overdueTotal: number;
  upcomingTotal: number;
  nextItem: Item | null;
}

export function isVaultItem(item: Item): boolean {
  return item.category === "Money";
}

const RENEWAL_RE = /registration|renewal|renew|license|passport|inspection|membership/i;

/** True when a title or next action describes a renewal rather than a bill. */
export function isRenewalText(text: string): boolean {
  return RENEWAL_RE.test(text);
}

export function amountOf(item: Item): number {
  return item.amount && Number.isFinite(item.amount) ? item.amount : 0;
}

/** Bills and renewals, plus the totals shown on the Vault screen. */
export function buildVault(items: Item[], now: Date): VaultSummary {
  const money = items.filter(isVaultItem);
  const open = money
    .filter((item) => isItemActive(item, now))
    .sort((a, b) => {
      const aTime = parseIso(a.dueAt)?.getTime() ?? Number.POSITIVE_INFINITY;
      const bTime = parseIso(b.dueAt)?.getTime() ?? Number.POSITIVE_INFINITY;
      if (aTime !== bTime) return aTime - bTime;
      return a.title.localeCompare(b.title);
    });

  let dueThisMonth = 0;
  let overdueCount = 0;
  let overdueTotal = 0;
  for (const item of open) {
    const due = parseIso(item.dueAt);
    if (!due) continue;
    if (isSameMonth(due, now)) dueThisMonth += amountOf(item);
    if (isOverdue(item, now)) {
      overdueCount += 1;
      overdueTotal += amountOf(item);
    }
  }

  const upcoming = open.filter((item) => {
    const due = parseIso(item.dueAt);
    return Boolean(due && due.getTime() >= now.getTime());
  });

  const recent = money
    .filter((item) => item.status === "done" && item.completedAt)
    .sort((a, b) => new Date(b.completedAt as string).getTime() - new Date(a.completedAt as string).getTime())
    .slice(0, 3);

  return {
    items: open,
    recent,
    dueThisMonth: Math.round(dueThisMonth * 100) / 100,
    overdueCount,
    overdueTotal: Math.round(overdueTotal * 100) / 100,
    upcomingTotal: Math.round(upcoming.reduce((sum, item) => sum + amountOf(item), 0) * 100) / 100,
    nextItem: upcoming[0] ?? null,
  };
}

/**
 * Open bills and renewals due from today through the end of day 30. Overdue
 * bills stay in the overdue total, not the forecast. Week buckets cover days
 * 0–6, 7–13, 14–20, 21–27, and 28–30.
 */
export function buildVaultForecast(items: Item[], now: Date): VaultForecast {
  const startMs = startOfDay(now).getTime();
  const endMs = endOfDay(addDays(now, VAULT_FORECAST_DAYS)).getTime();
  const bills: Array<VaultForecastBill & { time: number }> = [];
  for (const item of items) {
    if (!isVaultItem(item) || !isItemActive(item, now)) continue;
    const due = parseIso(item.dueAt);
    if (!due) continue;
    const time = due.getTime();
    if (time < startMs || time > endMs) continue;
    bills.push({
      id: item.id,
      title: item.title,
      dueAt: due.toISOString(),
      amount: amountOf(item),
      time,
    });
  }
  bills.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    return a.title.localeCompare(b.title);
  });

  const weeks: VaultForecastWeek[] = Array.from({ length: VAULT_FORECAST_WEEKS }, (_, index) => {
    const start = addDays(startOfDay(now), index * 7);
    const end = addDays(startOfDay(now), Math.min(index * 7 + 6, VAULT_FORECAST_DAYS));
    return {
      index,
      label: `Week ${index + 1}`,
      startKey: toDateInputValue(start),
      endKey: toDateInputValue(end),
      total: 0,
      count: 0,
    };
  });

  let total = 0;
  for (const bill of bills) {
    total += bill.amount;
    const diff = Math.max(0, calendarDayDiff(new Date(bill.time), now));
    const weekIndex = Math.min(Math.floor(diff / 7), VAULT_FORECAST_WEEKS - 1);
    weeks[weekIndex].total += bill.amount;
    weeks[weekIndex].count += 1;
  }

  return {
    total: Math.round(total * 100) / 100,
    count: bills.length,
    items: bills.map((bill) => ({ id: bill.id, title: bill.title, dueAt: bill.dueAt, amount: bill.amount })),
    weeks: weeks.map((week) => ({ ...week, total: Math.round(week.total * 100) / 100 })),
  };
}

/**
 * Total paid per month for the current month and the five before it, oldest
 * first. Paid means a completed Money card with a completion date.
 */
export function buildVaultPaidTrend(items: Item[], now: Date): VaultPaidMonth[] {
  const months: VaultPaidMonth[] = [];
  for (let offset = VAULT_PAID_TREND_MONTHS - 1; offset >= 0; offset -= 1) {
    const date = addMonths(startOfDay(now), -offset);
    months.push({
      key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`,
      label: new Intl.DateTimeFormat("en-US", { month: "short" }).format(date),
      year: date.getFullYear(),
      month: date.getMonth(),
      total: 0,
      count: 0,
    });
  }
  const byKey = new Map(months.map((month, index) => [month.key, index]));
  for (const item of items) {
    if (!isVaultItem(item) || item.status !== "done") continue;
    const completed = parseIso(item.completedAt);
    if (!completed) continue;
    const key = `${completed.getFullYear()}-${String(completed.getMonth() + 1).padStart(2, "0")}`;
    const index = byKey.get(key);
    if (index === undefined) continue;
    months[index].total += amountOf(item);
    months[index].count += 1;
  }
  return months.map((month) => ({ ...month, total: Math.round(month.total * 100) / 100 }));
}

export function vaultDueTone(item: Item, now: Date): "danger" | "warn" | "neutral" {
  const due = parseIso(item.dueAt);
  if (!due) return "neutral";
  if (isOverdue(item, now)) return "danger";
  const diffHours = (due.getTime() - now.getTime()) / 3_600_000;
  if (diffHours <= 72) return "warn";
  return "neutral";
}
