import { endOfWeek, formatMoney, formatShortDate, fromDateInputValue, parseIso, startOfWeek } from "./dates";
import type { ItemHistoryEntry } from "./item-history";
import type { ReviewMoveLogEntry } from "./review-log";
import type { Item } from "./types";
import { buildPantryWeekPlanView, cookedLogWithHistory, missingNeedLabel, normalizePantryWeekPlan, weekPlanDayKeys, weekPlanStartKey, type PantryWeekPlan } from "./pantry-week-plan";
import { foodSavedThisWeek, getWeekDays } from "./week";
import { buildWeekReview, dueThisWeekLabel, overdueReason } from "./week-review";

export interface WeekDigestEntry {
  id: string;
  title: string;
  detail: string;
}

export interface WeekDigestPlan {
  /** The active plan covers today and the following six days, not the calendar week. */
  days: WeekDigestEntry[];
  missingIngredients: string[];
  /** Rows in the latest Cooked action still kept for Undo, not a weekly total. */
  cookedCount: number | null;
  cookedDate: string | null;
  /** Cooked food rows this calendar week, from the log kept with the plan. */
  cookedRowsThisWeek?: number;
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
  /** Older saved digests do not contain a week plan. */
  weekPlan?: WeekDigestPlan;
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
  planContext?: { weekPlan: PantryWeekPlan; itemHistory?: readonly ItemHistoryEntry[]; lastCooked?: { cooked: number; savedAt: string } | null },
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
  const normalizedPlan = planContext ? normalizePantryWeekPlan(planContext.weekPlan) : null;
  const dayKeys = weekPlanDayKeys(now);
  const projectedDays: Record<string, string[]> = {};
  const projectedServings: Record<string, number> = {};
  if (normalizedPlan) {
    for (const slice of [normalizedPlan, normalizedPlan.nextWeek]) {
      if (!slice) continue;
      for (const key of dayKeys) {
        if (slice.days[key]) projectedDays[key] = slice.days[key];
        if (slice.servings?.[key]) projectedServings[key] = slice.servings[key];
      }
    }
  }
  const plan = normalizedPlan ? buildPantryWeekPlanView(items, {
    version: 1, startKey: weekPlanStartKey(now), days: projectedDays, servings: projectedServings,
  }, now) : null;
  const lastCooked = planContext?.lastCooked;
  const cookedRowsThisWeek = planContext?.itemHistory || normalizedPlan?.cookedLog
    ? cookedLogWithHistory(normalizedPlan?.cookedLog, planContext?.itemHistory).reduce((total, entry) => {
        const at = parseIso(entry.at);
        return at !== null && at >= startOfWeek(now) && at <= endOfWeek(now) && at <= now ? total + entry.rows : total;
      }, 0)
    : undefined;
  const cookedDate = lastCooked ? parseIso(lastCooked.savedAt) : null;
  const weekPlan: WeekDigestPlan | undefined = plan ? {
    days: plan.days.filter((day) => day.items.length > 0).map((day) => ({
      id: day.key,
      title: day.dateLabel,
      detail: `Use-it-up ${day.items.map((item) => item.title).join(", ")} · ${day.servings} ${day.servings === 1 ? "serving" : "servings"}`,
    })),
    missingIngredients: plan.missingNeeds.map(missingNeedLabel),
    cookedCount: cookedDate && lastCooked && Number.isInteger(lastCooked.cooked) && lastCooked.cooked > 0 ? lastCooked.cooked : null,
    cookedDate: cookedDate && lastCooked && Number.isInteger(lastCooked.cooked) && lastCooked.cooked > 0 ? formatShortDate(cookedDate) : null,
    ...(cookedRowsThisWeek !== undefined ? { cookedRowsThisWeek } : {}),
  } : undefined;
  return {
    rangeLabel,
    madeLabel: formatShortDate(now),
    overdue,
    dueThisWeek,
    loopsClosed,
    savings,
    savingsLabel: formatMoney(savings),
    moveLog: moveLogEntries,
    ...(weekPlan ? { weekPlan } : {}),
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

export const WEEK_DIGEST_COOKED_LIMIT = "Only the latest kept Undo, for up to 24 hours; not a weekly total.";
export const WEEK_DIGEST_HISTORY_LIMIT = "Every Cooked day is counted from this version on. Days cooked before it may be missing.";

export function weekDigestCookedText(plan: WeekDigestPlan): string {
  if (plan.cookedRowsThisWeek !== undefined) {
    return `Recorded cooked food rows this week: ${plan.cookedRowsThisWeek}.`;
  }
  return plan.cookedCount !== null && plan.cookedDate
    ? `Cooked action kept for Undo: ${plan.cookedCount} ${plan.cookedCount === 1 ? "food row" : "food rows"}, ${plan.cookedDate}.`
    : "Cooked count unavailable. No Cooked action is kept for Undo.";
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
    ...(digest.weekPlan ? [
      "",
      "Week plan (next 7 days)",
      ...(digest.weekPlan.days.length ? digest.weekPlan.days.map((day) => `- ${day.title}: ${day.detail}`) : ["No food planned."]),
      `Missing ingredients: ${digest.weekPlan.missingIngredients.length ? digest.weekPlan.missingIngredients.join(", ") : "None."}`,
      weekDigestCookedText(digest.weekPlan),
      digest.weekPlan.cookedRowsThisWeek !== undefined ? WEEK_DIGEST_HISTORY_LIMIT : WEEK_DIGEST_COOKED_LIMIT,
    ] : []),
  ].join("\n");
}
