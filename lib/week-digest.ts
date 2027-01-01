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

export const WEEK_DIGEST_EMPTY_TEXT = {
  overdue: "Nothing overdue.",
  dueThisWeek: "Nothing due in the rest of this week.",
  loopsClosed: "No loops closed this week yet.",
  savings: "estimated food saved from waste.",
  moveLog: "No Week moves recorded.",
} as const;

function digestTextSection(
  title: string,
  entries: readonly WeekDigestEntry[],
  emptyText: string,
): string[] {
  const lines = [`${title} (${entries.length})`];
  if (entries.length === 0) {
    lines.push(emptyText);
  } else {
    for (const entry of entries) lines.push(`- ${entry.title}: ${entry.detail}`);
  }
  return lines;
}

/** Plain-text copy of a Week digest for the clipboard, built on device only. */
export function formatWeekDigestText(digest: WeekDigest): string {
  return [
    "Daystack week digest",
    `${digest.rangeLabel} · Made ${digest.madeLabel}`,
    "",
    ...digestTextSection("Overdue", digest.overdue, WEEK_DIGEST_EMPTY_TEXT.overdue),
    "",
    ...digestTextSection("Due this week", digest.dueThisWeek, WEEK_DIGEST_EMPTY_TEXT.dueThisWeek),
    "",
    ...digestTextSection("Loops closed", digest.loopsClosed, WEEK_DIGEST_EMPTY_TEXT.loopsClosed),
    "",
    "Food saved",
    `${digest.savingsLabel} ${WEEK_DIGEST_EMPTY_TEXT.savings}`,
    "",
    ...digestTextSection("Move log", digest.moveLog, WEEK_DIGEST_EMPTY_TEXT.moveLog),
  ].join("\n");
}
