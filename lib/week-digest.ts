import { formatMoney, formatShortDate, fromDateInputValue, parseIso } from "./dates";
import type { ReviewMoveLogEntry } from "./review-log";
import type { Item } from "./types";
import { foodSavedThisWeek, getWeekDays } from "./week";
import { buildWeekReview, dueThisWeekLabel, overdueReason } from "./week-review";

export interface WeekDigestEntry {
  id: string;
  title: string;
  detail: string;
}

export interface WeekDigest {
  /** Short range label such as "Dec 28 – Jan 3". */
  rangeLabel: string;
  madeLabel: string;
  overdue: WeekDigestEntry[];
  dueThisWeek: WeekDigestEntry[];
  loopsClosed: WeekDigestEntry[];
  savings: number;
  savingsLabel: string;
  moveLog: WeekDigestEntry[];
  counts: {
    overdue: number;
    dueThisWeek: number;
    loopsClosed: number;
    moveLog: number;
  };
}

function closedDetail(item: Item): string {
  const completed = parseIso(item.completedAt);
  return completed ? `Closed ${formatShortDate(completed)}` : "Closed this week";
}

function moveDateLabel(dateKey: string): string {
  return formatShortDate(fromDateInputValue(dateKey) ?? new Date(dateKey));
}

/**
 * Plain Week summary for the on-device print sheet. Uses only local items,
 * the local move log, and the current clock; it makes no network calls.
 */
export function buildWeekDigest(
  items: readonly Item[],
  moveLog: readonly ReviewMoveLogEntry[],
  now: Date,
): WeekDigest {
  const review = buildWeekReview([...items], now);
  const days = getWeekDays(now);
  const first = days[0]?.date ?? now;
  const last = days[days.length - 1]?.date ?? now;
  const rangeLabel = `${formatShortDate(first)} – ${formatShortDate(last)}`;
  const overdue: WeekDigestEntry[] = review.overdue.map((item) => ({
    id: `overdue-${item.id}`,
    title: item.title,
    detail: overdueReason(item, now) || "Overdue",
  }));
  const dueThisWeek: WeekDigestEntry[] = review.dueThisWeek.map((item) => ({
    id: `due-${item.id}`,
    title: item.title,
    detail: dueThisWeekLabel(item, now) || "Due this week",
  }));
  const loopsClosed: WeekDigestEntry[] = review.done.map((item) => ({
    id: `done-${item.id}`,
    title: item.title,
    detail: closedDetail(item),
  }));
  const savings = Math.round(foodSavedThisWeek([...items], now) * 100) / 100;
  const moveLogEntries: WeekDigestEntry[] = moveLog.map((entry) => ({
    id: `move-${entry.id}`,
    title: entry.itemTitle,
    detail: `${moveDateLabel(entry.fromDate)} → ${moveDateLabel(entry.toDate)}`,
  }));
  return {
    rangeLabel,
    madeLabel: formatShortDate(now),
    overdue,
    dueThisWeek,
    loopsClosed,
    savings,
    savingsLabel: formatMoney(savings),
    moveLog: moveLogEntries,
    counts: {
      overdue: overdue.length,
      dueThisWeek: dueThisWeek.length,
      loopsClosed: loopsClosed.length,
      moveLog: moveLogEntries.length,
    },
  };
}
