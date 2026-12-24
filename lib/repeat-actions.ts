import { formatShortDate, fromDateInputValue, toDateInputValue } from "./dates";
import { nextRepeatDates, skipNextRepeatDates } from "./repeat";
import type { Item } from "./types";

/** Local-only app, so quick repeat actions are attributed to the device user. */
export const LOCAL_REPEAT_ACTOR = "you";

export type QuickRepeatAction = "pause" | "resume" | "skip";

export interface QuickRepeatResult {
  changed: boolean;
  item: Item;
  reason?: string;
}

/** The next date key after the saved schedule, or null for a non-repeating card. */
export function repeatNextDateKey(item: Item, now: Date): string | null {
  if (item.repeatCycle === "none") return null;
  const next = nextRepeatDates(item, now);
  const iso = next?.dueAt ?? next?.expiresAt ?? null;
  if (!iso) return null;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : toDateInputValue(parsed);
}

/** Who to show after "Paused by", or null when the repeat is active. */
export function repeatPausedByLabel(item: Item): string | null {
  if (!item.repeatPaused) return null;
  return item.repeatPausedBy?.trim() || LOCAL_REPEAT_ACTOR;
}

/**
 * Short line shown on repeating cards: who paused the repeat and the next date.
 * Returns null for a card that does not repeat.
 */
export function repeatStatusLine(item: Item, now: Date): string | null {
  if (item.repeatCycle === "none") return null;
  const pausedBy = repeatPausedByLabel(item);
  const nextKey = repeatNextDateKey(item, now);
  const nextDate = nextKey ? fromDateInputValue(nextKey) : null;
  const nextText = nextDate ? `Next date: ${formatShortDate(nextDate)}` : "Next date: after you finish this card";
  return pausedBy ? `Paused by ${pausedBy} · ${nextText}` : nextText;
}

function withoutPausedBy(item: Item): Item {
  const next = { ...item };
  delete next.repeatPausedBy;
  return next;
}

/**
 * Applies Pause repeat, Resume repeat, or Skip next to a repeating card.
 * Skip keeps the due time and other fields, matches the edit sheet target,
 * and is ignored while the repeat is paused.
 */
export function applyQuickRepeatAction(
  item: Item,
  action: QuickRepeatAction,
  now: Date,
  actor: string = LOCAL_REPEAT_ACTOR,
): QuickRepeatResult {
  if (item.repeatCycle === "none") {
    return { changed: false, item, reason: "This card does not repeat." };
  }
  if (action === "pause") {
    if (item.repeatPaused) return { changed: false, item };
    return {
      changed: true,
      item: { ...item, repeatPaused: true, repeatPausedBy: actor.trim() || LOCAL_REPEAT_ACTOR },
    };
  }
  if (action === "resume") {
    if (!item.repeatPaused) return { changed: false, item };
    return { changed: true, item: { ...withoutPausedBy(item), repeatPaused: false } };
  }
  if (item.repeatPaused) {
    return { changed: false, item, reason: "Resume the repeat before skipping." };
  }
  const skipped = skipNextRepeatDates(item, now);
  if (!skipped) return { changed: false, item, reason: "This card has no next date to skip." };
  if (skipped.dueAt === item.dueAt && skipped.expiresAt === item.expiresAt) {
    return { changed: false, item, reason: "This card has no next date to skip." };
  }
  return {
    changed: true,
    item: { ...item, dueAt: skipped.dueAt, expiresAt: skipped.expiresAt },
  };
}
