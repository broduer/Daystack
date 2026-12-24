import { fromDateInputValue, normalizeDueTime, parseIso, startOfDay, toDateInputValue } from "./dates";
import { LOCAL_REPEAT_ACTOR, nextRepeatDate, nextRepeatDates, skipNextRepeatDates } from "./repeat";
import { isCategory, isRepeatCycle, type Category, type Item, type RepeatCycle } from "./types";

export const MAX_EDIT_TITLE_LENGTH = 200;
export const MAX_EDIT_NEXT_ACTION_LENGTH = 300;
export const MIN_EDIT_EFFORT_MINS = 1;
export const MAX_EDIT_EFFORT_MINS = 720;

export interface CardEditInput {
  title: string;
  nextAction: string;
  category: string;
  dueDate: string;
  dueTime: string;
  amount: string;
  effortMins: string;
  expiryDate: string;
  repeatCycle: string;
  /** Draft pause state for a repeating card; saved with the edit. */
  repeatPaused?: boolean;
  /** Draft pause-until date (yyyy-mm-dd); pauses through that local day when saved. */
  repeatPausedUntil?: string;
  /** Draft skip-next state; moves the due or expiry date one repeat forward when saved. */
  skipNext?: boolean;
}

export interface CardEditErrors {
  title?: string;
  nextAction?: string;
  category?: string;
  dueDate?: string;
  dueTime?: string;
  amount?: string;
  effortMins?: string;
  expiryDate?: string;
  repeatCycle?: string;
  repeatPausedUntil?: string;
}

export type CardEditOutcome =
  | { ok: true; item: Item; previous: Item; historyEntryIds?: string[] }
  | { ok: false; errors: CardEditErrors };

/** Builds the edit form values from a saved card. */
export function cardEditInputFromItem(item: Item): CardEditInput {
  const due = parseIso(item.dueAt);
  const expires = parseIso(item.expiresAt);
  return {
    title: item.title,
    nextAction: item.nextAction,
    category: item.category,
    dueDate: due ? toDateInputValue(due) : "",
    dueTime: item.dueTime ?? "",
    amount: item.amount !== null && Number.isFinite(item.amount) ? String(item.amount) : "",
    effortMins: String(item.effortMins),
    expiryDate: expires ? toDateInputValue(expires) : "",
    repeatCycle: item.repeatCycle,
    repeatPaused: Boolean(item.repeatPaused),
    repeatPausedUntil:
      item.repeatPaused && item.repeatPausedUntil && fromDateInputValue(item.repeatPausedUntil)
        ? item.repeatPausedUntil
        : "",
    skipNext: false,
  };
}

export interface RepeatPreview {
  cycle: RepeatCycle;
  paused: boolean;
  /** Effective due and expiry date keys after applying the draft, including a skip. */
  dueDateKey: string | null;
  expiryDateKey: string | null;
  /** Date the due or expiry date moves to when Skip next is on. */
  skipDateKey: string | null;
  /** Next repeat date after the saved schedule, or null while paused. */
  nextDateKey: string | null;
  /** Pause-until date key saved with the draft, or null for active/plain pause. */
  pausedUntil: string | null;
}

interface ResolvedEditSchedule {
  dueDate: Date | null;
  expiry: Date | null;
  repeatCycle: RepeatCycle;
  paused: boolean;
  pausedUntil: string | null;
  skipDate: Date | null;
}

function resolveEditSchedule(item: Item, input: CardEditInput, now: Date): ResolvedEditSchedule {
  const dueDateRaw = input.dueDate.trim();
  let dueDate = dueDateRaw ? fromDateInputValue(dueDateRaw) : null;
  const expiryRaw = input.expiryDate.trim();
  let expiry = expiryRaw ? fromDateInputValue(expiryRaw) : null;
  const repeatCycle = isRepeatCycle(input.repeatCycle) ? input.repeatCycle : item.repeatCycle;

  if (repeatCycle !== item.repeatCycle && repeatCycle !== "none") {
    const todayStart = startOfDay(now).getTime();
    if (dueDate && dueDate.getTime() < todayStart) {
      const next = nextRepeatDate(dueDate, repeatCycle, now);
      dueDate = fromDateInputValue(toDateInputValue(next));
    } else if (!dueDate && !expiry) {
      const todayEnd = fromDateInputValue(toDateInputValue(now));
      if (todayEnd) {
        const next = nextRepeatDate(todayEnd, repeatCycle, now);
        dueDate = fromDateInputValue(toDateInputValue(next));
      }
    }
  }

  const pauseUntilRaw = repeatCycle !== "none" ? (input.repeatPausedUntil ?? "").trim() : "";
  const pauseUntilDate = pauseUntilRaw ? fromDateInputValue(pauseUntilRaw) : null;
  const paused =
    repeatCycle !== "none" &&
    (input.repeatPaused === true || (input.repeatPaused !== false && Boolean(pauseUntilDate)));
  const pausedUntil = paused && pauseUntilDate && pauseUntilRaw ? pauseUntilRaw : null;
  let skipDate: Date | null = null;
  if (repeatCycle !== "none" && !paused && input.skipNext === true) {
    const skipped = skipNextRepeatDates(
      {
        dueAt: dueDate ? dueDate.toISOString() : null,
        expiresAt: expiry ? expiry.toISOString() : null,
        repeatCycle,
      },
      now,
    );
    if (skipped) {
      dueDate = parseIso(skipped.dueAt);
      expiry = parseIso(skipped.expiresAt);
      skipDate = parseIso(skipped.skipAt);
    }
  }

  return { dueDate, expiry, repeatCycle, paused, pausedUntil, skipDate };
}

export function previewCardRepeat(
  item: Item,
  input: CardEditInput,
  now: Date = new Date(),
): RepeatPreview | null {
  if (!isRepeatCycle(input.repeatCycle) || input.repeatCycle === "none") return null;
  const schedule = resolveEditSchedule(item, input, now);
  const toKey = (date: Date | null): string | null => (date ? toDateInputValue(date) : null);
  let nextDateKey: string | null = null;
  const pauseUntilDate = schedule.pausedUntil ? fromDateInputValue(schedule.pausedUntil) : null;
  if (!schedule.paused || pauseUntilDate) {
    const anchor = pauseUntilDate && pauseUntilDate.getTime() > now.getTime() ? pauseUntilDate : now;
    const next = nextRepeatDates(
      {
        dueAt: schedule.dueDate ? schedule.dueDate.toISOString() : null,
        expiresAt: schedule.expiry ? schedule.expiry.toISOString() : null,
        repeatCycle: schedule.repeatCycle,
      },
      anchor,
    );
    const nextDate = next?.dueAt ?? next?.expiresAt ?? null;
    if (nextDate) nextDateKey = toDateInputValue(new Date(nextDate));
  }
  return {
    cycle: schedule.repeatCycle,
    paused: schedule.paused,
    dueDateKey: toKey(schedule.dueDate),
    expiryDateKey: toKey(schedule.expiry),
    skipDateKey: toKey(schedule.skipDate),
    nextDateKey,
    pausedUntil: schedule.pausedUntil,
  };
}

/** Immediate validation message for a pause-until date input, or null when usable. */
export function pauseUntilInputError(value: string | null | undefined, now: Date = new Date()): string | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (!fromDateInputValue(raw)) return "Use a valid pause date like 2026-12-31.";
  if (raw < toDateInputValue(now)) return "Pick today or a later date.";
  return null;
}

function cleanTitle(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function cleanNextAction(value: string): string {
  return value
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

function parseAmountInput(value: string): { amount: number | null; error?: string } {
  const raw = value.trim();
  if (raw === "") return { amount: null };
  const numeric = Number(raw);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return { amount: null, error: "Use an amount of 0 or more, or leave it blank." };
  }
  return { amount: Math.round(numeric * 100) / 100 };
}

function parseEffortInput(value: string): { effort: number | null; error?: string } {
  const raw = value.trim();
  if (raw === "") {
    return { effort: null, error: `Add effort in whole minutes from ${MIN_EDIT_EFFORT_MINS} to ${MAX_EDIT_EFFORT_MINS}.` };
  }
  const numeric = Number(raw);
  if (
    !Number.isFinite(numeric) ||
    !Number.isInteger(numeric) ||
    numeric < MIN_EDIT_EFFORT_MINS ||
    numeric > MAX_EDIT_EFFORT_MINS
  ) {
    return { effort: null, error: `Use whole minutes from ${MIN_EDIT_EFFORT_MINS} to ${MAX_EDIT_EFFORT_MINS}.` };
  }
  return { effort: numeric };
}

export function validateCardEditInput(input: CardEditInput, now: Date = new Date()): CardEditErrors {
  const errors: CardEditErrors = {};
  const title = cleanTitle(input.title);
  if (!title) {
    errors.title = "Add a title for this card.";
  } else if (title.length > MAX_EDIT_TITLE_LENGTH) {
    errors.title = `Keep the title to ${MAX_EDIT_TITLE_LENGTH} characters or less.`;
  }

  const nextAction = cleanNextAction(input.nextAction);
  if (!nextAction) {
    errors.nextAction = "Add the next small step.";
  } else if (nextAction.length > MAX_EDIT_NEXT_ACTION_LENGTH) {
    errors.nextAction = `Keep the next step to ${MAX_EDIT_NEXT_ACTION_LENGTH} characters or less.`;
  }

  if (!isCategory(input.category)) {
    errors.category = "Choose a category.";
  }

  const dueDateRaw = input.dueDate.trim();
  let dueDate: Date | null = null;
  if (dueDateRaw) {
    dueDate = fromDateInputValue(dueDateRaw);
    if (!dueDate) {
      errors.dueDate = "Use a valid due date like 2026-12-31.";
    }
  }

  const timeRaw = input.dueTime.trim();
  if (timeRaw && !normalizeDueTime(timeRaw)) {
    errors.dueTime = "Use a valid time like 17:00 or 5:00 PM.";
  }

  const amountResult = parseAmountInput(input.amount);
  if (amountResult.error) errors.amount = amountResult.error;

  const effortResult = parseEffortInput(input.effortMins);
  if (effortResult.error) errors.effortMins = effortResult.error;

  const expiryRaw = input.expiryDate.trim();
  if (expiryRaw && !fromDateInputValue(expiryRaw)) {
    errors.expiryDate = "Use a valid expiry date like 2026-12-31.";
  }

  if (!isRepeatCycle(input.repeatCycle)) {
    errors.repeatCycle = "Choose a repeat cycle.";
  }

  const pauseUntilError = pauseUntilInputError(input.repeatPausedUntil, now);
  if (isRepeatCycle(input.repeatCycle) && input.repeatCycle !== "none" && pauseUntilError) {
    errors.repeatPausedUntil = pauseUntilError;
  }

  return errors;
}

/**
 * Applies an edit to a saved card. Returns the updated card and the previous
 * snapshot so the caller can undo the last edit. Changing the repeat cycle
 * keeps the next due date correct: an overdue date rolls forward to the next
 * occurrence, and a missing due date (with no expiry date) gets the next
 * occurrence from today.
 */
export function applyCardEdit(item: Item, input: CardEditInput, now: Date = new Date()): CardEditOutcome {
  const errors = validateCardEditInput(input, now);
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const amount = parseAmountInput(input.amount).amount;
  const effort = parseEffortInput(input.effortMins).effort;
  const schedule = resolveEditSchedule(item, input, now);
  const { dueDate, expiry, repeatCycle, paused: repeatPaused, pausedUntil } = schedule;
  const dueTime = dueDate ? normalizeDueTime(input.dueTime) : null;
  const nextAction = cleanNextAction(input.nextAction);
  const updated: Item = {
    ...item,
    title: cleanTitle(input.title),
    nextAction,
    category: input.category as Category,
    dueAt: dueDate ? dueDate.toISOString() : null,
    dueTime,
    expiresAt: expiry ? expiry.toISOString() : null,
    amount,
    effortMins: effort ?? item.effortMins,
    repeatCycle,
    repeatPaused,
  };
  if (repeatCycle === "none" || !repeatPaused) {
    delete updated.repeatPausedBy;
    delete updated.repeatPausedUntil;
  } else {
    updated.repeatPausedBy = item.repeatPausedBy?.trim() || LOCAL_REPEAT_ACTOR;
    if (pausedUntil && fromDateInputValue(pausedUntil)) {
      updated.repeatPausedUntil = pausedUntil;
    } else {
      delete updated.repeatPausedUntil;
    }
  }
  return { ok: true, item: updated, previous: item };
}

/**
 * Restores the edited fields saved before the last edit of the same card.
 * Status, completion, snooze, quantity, pantry thresholds, and other changes
 * made after the edit stay intact.
 */
export function undoCardEdit(current: Item, previous: Item): Item {
  if (current.id !== previous.id) return current;
  const restored: Item = {
    ...current,
    title: previous.title,
    nextAction: previous.nextAction,
    category: previous.category,
    dueAt: previous.dueAt,
    amount: previous.amount,
    effortMins: previous.effortMins,
    expiresAt: previous.expiresAt,
    repeatCycle: previous.repeatCycle,
  };
  if (previous.repeatPaused === undefined) delete restored.repeatPaused;
  else restored.repeatPaused = previous.repeatPaused;
  if (previous.repeatPausedBy === undefined) delete restored.repeatPausedBy;
  else restored.repeatPausedBy = previous.repeatPausedBy;
  if (previous.repeatPausedUntil === undefined) delete restored.repeatPausedUntil;
  else restored.repeatPausedUntil = previous.repeatPausedUntil;
  if (previous.dueTime === undefined) delete restored.dueTime;
  else restored.dueTime = normalizeDueTime(previous.dueTime);
  return restored;
}
