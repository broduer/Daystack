import { formatShortDate, fromDateInputValue, parseIso, toDateInputValue } from "./dates";
import { applyCardEdit, cardEditInputFromItem } from "./card-edit";
import {
  LOCAL_REPEAT_ACTOR,
  nextRepeatDates,
  repeatPauseUntilDate,
  repeatScheduleAnchor,
  skipNextRepeatDates,
} from "./repeat";
import {
  REPEAT_CYCLES,
  REPEAT_LABELS,
  isRepeatCycle,
  type Item,
  type RepeatCycle,
} from "./types";

export { LOCAL_REPEAT_ACTOR, repeatPauseUntilDate };

/** Cycles offered by the quick repeat menu. Turning repeat off stays in the edit sheet. */
export const REPEAT_QUICK_CYCLES = REPEAT_CYCLES.filter(
  (cycle): cycle is Exclude<RepeatCycle, "none"> => cycle !== "none",
);

export type QuickRepeatAction = "pause" | "resume" | "skip";

export interface QuickRepeatResult {
  changed: boolean;
  item: Item;
  reason?: string;
}

export interface QuickRepeatCycleResult {
  changed: boolean;
  item: Item;
  /** Snapshot before the change, so the toast Undo can restore it. */
  previous: Item;
  cycle: RepeatCycle;
  nextDateKey: string | null;
  nextDateLabel: string;
  reason?: string;
}

export interface QuickRepeatPauseResult {
  changed: boolean;
  item: Item;
  /** Snapshot before the change, so the toast Undo can restore it. */
  previous: Item;
  dateKey: string;
  nextDateKey: string | null;
  nextDateLabel: string;
  reason?: string;
}

export type QuickRepeatCyclePreview =
  | {
      ok: true;
      cycle: RepeatCycle;
      label: string;
      item: Item;
      nextDateKey: string | null;
      nextDateLabel: string;
      changed: boolean;
    }
  | { ok: false; error: string };

export type QuickRepeatPausePreview =
  | {
      ok: true;
      dateKey: string;
      item: Item;
      nextDateKey: string | null;
      nextDateLabel: string;
      changed: boolean;
    }
  | { ok: false; error: string };

function nextDateLabelForKey(key: string | null): string {
  if (!key) return "after you finish this card";
  const date = fromDateInputValue(key);
  return date ? formatShortDate(date) : key;
}

/** True while a repeat is paused, including a pause-until date that has not ended yet. */
export function isRepeatPaused(
  item: Pick<Item, "repeatCycle" | "repeatPaused" | "repeatPausedUntil">,
  now: Date = new Date(),
): boolean {
  if (item.repeatCycle === "none" || !item.repeatPaused) return false;
  const until = repeatPauseUntilDate(item);
  if (!until) return true;
  return now.getTime() <= until.getTime();
}

/** Clears a stored pause once its paused-until date has passed, so the repeat runs again. */
export function clearExpiredRepeatPause(item: Item, now: Date = new Date()): Item {
  if (item.repeatCycle === "none" || !item.repeatPaused) return item;
  if (!item.repeatPausedUntil) return item;
  if (isRepeatPaused(item, now)) return item;
  const next: Item = { ...item, repeatPaused: false };
  delete next.repeatPausedBy;
  delete next.repeatPausedUntil;
  return next;
}

/**
 * The next date key after the saved schedule, or null for a non-repeating card.
 * A paused-until repeat looks past the end of its pause to show the next date.
 */
export function repeatNextDateKey(item: Item, now: Date): string | null {
  if (item.repeatCycle === "none") return null;
  const next = nextRepeatDates(item, repeatScheduleAnchor(item, now));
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
 * Short line shown on repeating cards: who paused the repeat, any pause-until
 * date, and the next date. Returns null for a card that does not repeat.
 */
export function repeatStatusLine(item: Item, now: Date): string | null {
  if (item.repeatCycle === "none") return null;
  const nextKey = repeatNextDateKey(item, now);
  const nextDate = nextKey ? fromDateInputValue(nextKey) : null;
  const nextText = nextDate ? `Next date: ${formatShortDate(nextDate)}` : "Next date: after you finish this card";
  if (!isRepeatPaused(item, now)) return nextText;
  const pausedBy = item.repeatPausedBy?.trim() || LOCAL_REPEAT_ACTOR;
  const until = repeatPauseUntilDate(item);
  if (until && item.repeatPausedUntil) {
    return `Paused by ${pausedBy} until ${formatShortDate(until)} · ${nextText}`;
  }
  return `Paused by ${pausedBy} · ${nextText}`;
}

/**
 * The date this repeating card was last finished. A done card uses its own
 * completion time first, falling back to lastDoneAt; an open copy uses the
 * finish time saved by the copy that spawned it. Returns null when unknown.
 */
export function repeatLastDoneDate(
  item: Pick<Item, "lastDoneAt" | "status" | "completedAt">,
): Date | null {
  if (item.status === "done") {
    return parseIso(item.completedAt) ?? parseIso(item.lastDoneAt ?? null);
  }
  return parseIso(item.lastDoneAt ?? null);
}

/**
 * Summary shown under repeating cards: when the last copy was finished, the
 * pause state, and when the next copy lands. Non-repeating cards return null.
 */
export function repeatSummaryLine(item: Item, now: Date): string | null {
  const schedule = repeatStatusLine(item, now);
  if (!schedule) return null;
  const lastDone = repeatLastDoneDate(item);
  if (!lastDone) return schedule;
  return `Last done: ${formatShortDate(lastDone)} · ${schedule}`;
}

function repeatSeriesTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Counts finished copies of a repeating card in this browser. A copy counts
 * when it is a done repeating card with the same title and category. The last
 * finish date is the newest completion across the series and this card.
 */
export function repeatFinishedCopies(
  items: readonly Item[],
  item: Pick<Item, "title" | "category" | "repeatCycle" | "status" | "completedAt" | "lastDoneAt">,
): { count: number; lastDone: Date | null } {
  if (item.repeatCycle === "none") return { count: 0, lastDone: null };
  const seriesKey = repeatSeriesTitle(item.title);
  let count = 0;
  let lastDone = repeatLastDoneDate(item);
  for (const entry of items) {
    if (entry.status !== "done" || entry.repeatCycle === "none") continue;
    if (entry.category !== item.category) continue;
    if (repeatSeriesTitle(entry.title) !== seriesKey) continue;
    count += 1;
    const done = repeatLastDoneDate(entry);
    if (done && (!lastDone || done.getTime() > lastDone.getTime())) lastDone = done;
  }
  return { count, lastDone };
}

/**
 * Compact finish-count line for repeating cards, or null when this card has no
 * finished copies on this device. Shows the count and the last finish date.
 */
export function repeatFinishCountLine(
  items: readonly Item[],
  item: Pick<Item, "title" | "category" | "repeatCycle" | "status" | "completedAt" | "lastDoneAt">,
): string | null {
  const { count, lastDone } = repeatFinishedCopies(items, item);
  if (count === 0 || !lastDone) return null;
  return `Finished ${count} ${count === 1 ? "time" : "times"} · Last ${formatShortDate(lastDone)}`;
}

function withoutPauseFields(item: Item): Item {
  const next = { ...item };
  delete next.repeatPausedBy;
  delete next.repeatPausedUntil;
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
  const base = clearExpiredRepeatPause(item, now);
  const paused = isRepeatPaused(base, now);
  if (action === "pause") {
    if (paused) return { changed: false, item: base };
    const next = { ...base, repeatPaused: true, repeatPausedBy: actor.trim() || LOCAL_REPEAT_ACTOR };
    delete next.repeatPausedUntil;
    return { changed: true, item: next };
  }
  if (action === "resume") {
    if (!paused) return { changed: false, item: base };
    return { changed: true, item: { ...withoutPauseFields(base), repeatPaused: false } };
  }
  if (paused) {
    return { changed: false, item: base, reason: "Resume the repeat before skipping." };
  }
  const skipped = skipNextRepeatDates(base, now);
  if (!skipped) return { changed: false, item: base, reason: "This card has no next date to skip." };
  if (skipped.dueAt === base.dueAt && skipped.expiresAt === base.expiresAt) {
    return { changed: false, item: base, reason: "This card has no next date to skip." };
  }
  return {
    changed: true,
    item: { ...base, dueAt: skipped.dueAt, expiresAt: skipped.expiresAt },
  };
}

/**
 * Previews a repeat cycle change before saving. Uses the same rules as the
 * edit sheet: an overdue due date rolls forward to the new cycle, and a
 * missing due date gets the next occurrence of the new cycle.
 */
export function previewQuickRepeatCycle(
  item: Item,
  cycle: RepeatCycle | string,
  now: Date,
): QuickRepeatCyclePreview {
  if (!isRepeatCycle(cycle) || cycle === "none") {
    return { ok: false, error: "Choose a repeating cycle." };
  }
  if (item.repeatCycle === "none") {
    return { ok: false, error: "This card does not repeat." };
  }
  const base = clearExpiredRepeatPause(item, now);
  const input = { ...cardEditInputFromItem(base), repeatCycle: cycle };
  const outcome = applyCardEdit(base, input, now);
  if (!outcome.ok) {
    const firstError = Object.values(outcome.errors).find((message) => Boolean(message));
    return { ok: false, error: firstError ?? "This repeat cycle could not be saved." };
  }
  const nextDateKey = repeatNextDateKey(outcome.item, now);
  return {
    ok: true,
    cycle,
    label: REPEAT_LABELS[cycle],
    item: outcome.item,
    nextDateKey,
    nextDateLabel: nextDateLabelForKey(nextDateKey),
    changed: cycle !== base.repeatCycle,
  };
}

/** Saves a new repeat cycle from the quick menu without opening the edit sheet. */
export function applyQuickRepeatCycle(
  item: Item,
  cycle: RepeatCycle | string,
  now: Date,
): QuickRepeatCycleResult {
  const preview = previewQuickRepeatCycle(item, cycle, now);
  if (!preview.ok) {
    return {
      changed: false,
      item,
      previous: item,
      cycle: isRepeatCycle(cycle) ? cycle : item.repeatCycle,
      nextDateKey: null,
      nextDateLabel: "",
      reason: preview.error,
    };
  }
  if (!preview.changed) {
    return {
      changed: false,
      item: preview.item,
      previous: item,
      cycle: preview.cycle,
      nextDateKey: preview.nextDateKey,
      nextDateLabel: preview.nextDateLabel,
      reason: `This card already repeats ${REPEAT_LABELS[preview.cycle].toLowerCase()}.`,
    };
  }
  return {
    changed: true,
    item: preview.item,
    previous: item,
    cycle: preview.cycle,
    nextDateKey: preview.nextDateKey,
    nextDateLabel: preview.nextDateLabel,
  };
}

/**
 * Previews pausing a repeat through the end of a chosen local date, including
 * the next repeat date after the pause ends.
 */
export function previewPauseRepeatUntil(
  item: Item,
  dateKey: string,
  now: Date,
): QuickRepeatPausePreview {
  if (item.repeatCycle === "none") {
    return { ok: false, error: "This card does not repeat." };
  }
  const parsed = fromDateInputValue(dateKey);
  if (!parsed) {
    return { ok: false, error: "Pick a valid date like 2026-12-31." };
  }
  if (dateKey < toDateInputValue(now)) {
    return { ok: false, error: "Pick today or a later date." };
  }
  const base = clearExpiredRepeatPause(item, now);
  const actor = base.repeatPausedBy?.trim() || LOCAL_REPEAT_ACTOR;
  const candidate: Item = {
    ...base,
    repeatPaused: true,
    repeatPausedBy: actor,
    repeatPausedUntil: dateKey,
  };
  const changed = !(
    isRepeatPaused(base, now) &&
    base.repeatPausedUntil === dateKey &&
    base.repeatPausedBy === actor
  );
  const nextDateKey = repeatNextDateKey(candidate, now);
  return {
    ok: true,
    dateKey,
    item: candidate,
    nextDateKey,
    nextDateLabel: nextDateLabelForKey(nextDateKey),
    changed,
  };
}

/** Saves a pause-until date from the quick menu, then resumes on its own after that day. */
export function applyPauseRepeatUntil(
  item: Item,
  dateKey: string,
  now: Date,
): QuickRepeatPauseResult {
  const preview = previewPauseRepeatUntil(item, dateKey, now);
  if (!preview.ok) {
    return {
      changed: false,
      item,
      previous: item,
      dateKey,
      nextDateKey: null,
      nextDateLabel: "",
      reason: preview.error,
    };
  }
  if (!preview.changed) {
    return {
      changed: false,
      item: preview.item,
      previous: item,
      dateKey: preview.dateKey,
      nextDateKey: preview.nextDateKey,
      nextDateLabel: preview.nextDateLabel,
      reason: "The repeat is already paused until this date.",
    };
  }
  return {
    changed: true,
    item: preview.item,
    previous: item,
    dateKey: preview.dateKey,
    nextDateKey: preview.nextDateKey,
    nextDateLabel: preview.nextDateLabel,
  };
}
