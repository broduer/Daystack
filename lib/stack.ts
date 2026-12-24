import type { Item } from "./types";
import {
  calendarDayDiff,
  dueLabel,
  expiryLabel,
  formatMoney,
  hoursUntil,
  parseIso,
} from "./dates";

export type StackBucket = "now" | "today" | "week";
export type ReasonTone = "danger" | "warn" | "neutral" | "accent";

export interface StackReason {
  label: string;
  tone: ReasonTone;
}

export interface ScoredItem {
  item: Item;
  score: number;
  bucket: StackBucket;
  reason: StackReason;
}

export interface StackScoreParts {
  dateUrgency: number;
  effortBonus: number;
  amountAtRisk: number;
}

/** An item is active if it is open, or snoozed until a time that has passed. */
export function isItemActive(item: Item, now: Date): boolean {
  if (item.status === "open") return true;
  if (item.status === "snoozed") {
    const until = parseIso(item.snoozedUntil);
    return !until || until.getTime() <= now.getTime();
  }
  return false;
}

/** True when the item's due or expiry date is in the past and it is still open. */
export function isOverdue(item: Item, now: Date): boolean {
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Boolean(
    (due && due.getTime() < today) || (expires && expires.getTime() < today),
  );
}

function urgencyFromHours(hours: number): number {
  if (!Number.isFinite(hours)) return 0;
  if (hours <= 0) return 110 + Math.min(10, Math.abs(hours) / 24);
  if (hours <= 24) return 100 - (hours / 24) * 10;
  if (hours <= 72) return 85 - ((hours - 24) / 48) * 15;
  if (hours <= 168) return 65 - ((hours - 72) / 96) * 20;
  if (hours <= 336) return 35 - ((hours - 168) / 168) * 20;
  return Math.max(0, 12 - (hours - 336) / 240);
}

export function effortBonus(effortMins: number): number {
  if (!Number.isFinite(effortMins)) return 0;
  return Math.max(0, 16 - Math.max(0, effortMins) * 0.8);
}

export function scoreParts(item: Item, now: Date): StackScoreParts {
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const dueUrgency = due ? urgencyFromHours(hoursUntil(due, now)) : 0;
  const expiryUrgency = expires ? urgencyFromHours(hoursUntil(expires, now)) : 0;
  const amount = item.amount ?? 0;
  return {
    dateUrgency: Math.max(dueUrgency, expiryUrgency),
    effortBonus: effortBonus(item.effortMins),
    amountAtRisk: amount > 0 ? Math.min(15, Math.sqrt(amount) * 0.9) : 0,
  };
}

export function scoreItem(item: Item, now: Date): number {
  const parts = scoreParts(item, now);
  return parts.dateUrgency + parts.effortBonus + parts.amountAtRisk;
}

/** The short human reason shown on a card, such as "Expires tomorrow" or "Only 2 minutes". */
export function stackReason(item: Item, now: Date): StackReason {
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const dueDiff = due ? calendarDayDiff(due, now) : null;
  const expiryDiff = expires ? calendarDayDiff(expires, now) : null;

  if (expiryDiff !== null && expiryDiff < 0) {
    return { label: expiryLabel(expires as Date, now), tone: "danger" };
  }
  if (dueDiff !== null && dueDiff < 0) {
    return { label: dueLabel(due as Date, now), tone: "danger" };
  }
  if (item.firstStepOf) {
    return { label: "Only 2 minutes", tone: "accent" };
  }

  const candidates: Array<{ hours: number; label: string; tone: ReasonTone; diff: number }> = [];
  if (due) {
    const diff = dueDiff ?? 0;
    candidates.push({
      hours: hoursUntil(due, now),
      label: dueLabel(due, now),
      tone: diff <= 1 ? "danger" : diff <= 3 ? "warn" : "neutral",
      diff,
    });
  }
  if (expires) {
    const diff = expiryDiff ?? 0;
    candidates.push({
      hours: hoursUntil(expires, now),
      label: expiryLabel(expires, now),
      tone: diff <= 1 ? "danger" : diff <= 3 ? "warn" : "neutral",
      diff,
    });
  }
  candidates.sort((a, b) => a.hours - b.hours);
  const soonest = candidates[0];
  if (soonest && soonest.diff <= 7) {
    return { label: soonest.label, tone: soonest.tone };
  }
  if (item.effortMins <= 10) {
    return { label: `Only ${item.effortMins} minutes`, tone: "accent" };
  }
  if (item.locationHint) {
    return { label: `At ${item.locationHint}`, tone: "neutral" };
  }
  if (item.amount && item.amount > 0) {
    return { label: `${formatMoney(item.amount)} on the line`, tone: "neutral" };
  }
  return { label: "Anytime this week", tone: "neutral" };
}

export function bucketFor(item: Item, now: Date, score = scoreItem(item, now)): StackBucket | null {
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  const times = [due, expires].filter((date): date is Date => Boolean(date));
  if (times.length === 0) {
    return item.effortMins <= 15 ? "today" : "week";
  }
  const nearestHours = Math.min(...times.map((date) => hoursUntil(date, now)));
  const nearestDays = Math.min(...times.map((date) => calendarDayDiff(date, now)));
  // Dates are day-level, so "due tomorrow" counts as Do Now even when it is more than 24 exact hours away.
  if (nearestHours <= 24 || nearestDays <= 1) return "now";
  if (nearestHours > 7 * 24) return null;
  if (score >= 62 || nearestHours <= 72) return "today";
  return "week";
}

export interface StackResult {
  now: ScoredItem[];
  today: ScoredItem[];
  week: ScoredItem[];
  later: ScoredItem[];
}

function compareScored(a: ScoredItem, b: ScoredItem): number {
  if (b.score !== a.score) return b.score - a.score;
  const aTimes = [parseIso(a.item.dueAt), parseIso(a.item.expiresAt)]
    .filter((d): d is Date => Boolean(d))
    .map((d) => d.getTime());
  const bTimes = [parseIso(b.item.dueAt), parseIso(b.item.expiresAt)]
    .filter((d): d is Date => Boolean(d))
    .map((d) => d.getTime());
  const aNext = aTimes.length ? Math.min(...aTimes) : Number.POSITIVE_INFINITY;
  const bNext = bTimes.length ? Math.min(...bTimes) : Number.POSITIVE_INFINITY;
  if (aNext !== bNext) return aNext - bNext;
  return a.item.title.localeCompare(b.item.title);
}

/** Builds the Today stack grouped into Do Now, Today, and This Week. */
export function buildStack(items: Item[], now: Date): StackResult {
  const result: StackResult = { now: [], today: [], week: [], later: [] };
  for (const item of items) {
    if (!isItemActive(item, now)) continue;
    const score = scoreItem(item, now);
    const bucket = bucketFor(item, now, score);
    if (!bucket) {
      result.later.push({ item, score, bucket: "week", reason: stackReason(item, now) });
      continue;
    }
    result[bucket].push({ item, score, bucket, reason: stackReason(item, now) });
  }
  result.now.sort(compareScored);
  result.today.sort(compareScored);
  result.week.sort(compareScored);
  result.later.sort(compareScored);
  return result;
}
