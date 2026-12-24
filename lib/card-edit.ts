import { fromDateInputValue, normalizeDueTime, parseIso, toDateInputValue } from "./dates";
import { isCategory, type Category, type Item } from "./types";

export const MAX_EDIT_TITLE_LENGTH = 200;
export const MAX_EDIT_NEXT_ACTION_LENGTH = 300;

export interface CardEditInput {
  title: string;
  nextAction: string;
  category: string;
  dueDate: string;
  dueTime: string;
}

export interface CardEditErrors {
  title?: string;
  nextAction?: string;
  category?: string;
  dueDate?: string;
  dueTime?: string;
}

export type CardEditOutcome =
  | { ok: true; item: Item; previous: Item }
  | { ok: false; errors: CardEditErrors };

/** Builds the edit form values from a saved card. */
export function cardEditInputFromItem(item: Item): CardEditInput {
  const due = parseIso(item.dueAt);
  return {
    title: item.title,
    nextAction: item.nextAction,
    category: item.category,
    dueDate: due ? toDateInputValue(due) : "",
    dueTime: item.dueTime ?? "",
  };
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

export function validateCardEditInput(input: CardEditInput): CardEditErrors {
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

  return errors;
}

/**
 * Applies an edit to a saved card. Returns the updated card and the previous
 * snapshot so the caller can undo the last edit.
 */
export function applyCardEdit(item: Item, input: CardEditInput): CardEditOutcome {
  const errors = validateCardEditInput(input);
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const dueDateRaw = input.dueDate.trim();
  const dueDate = dueDateRaw ? fromDateInputValue(dueDateRaw) : null;
  const dueTime = dueDate ? normalizeDueTime(input.dueTime) : null;
  const nextAction = cleanNextAction(input.nextAction);
  const updated: Item = {
    ...item,
    title: cleanTitle(input.title),
    nextAction,
    category: input.category as Category,
    dueAt: dueDate ? dueDate.toISOString() : null,
    dueTime,
  };
  return { ok: true, item: updated, previous: item };
}

/**
 * Restores the editable fields saved before the last edit of the same card.
 * Status, completion, snooze, quantity, and repeat changes made after the edit
 * stay intact.
 */
export function undoCardEdit(current: Item, previous: Item): Item {
  if (current.id !== previous.id) return current;
  const restored: Item = {
    ...current,
    title: previous.title,
    nextAction: previous.nextAction,
    category: previous.category,
    dueAt: previous.dueAt,
  };
  if (previous.dueTime === undefined) delete restored.dueTime;
  else restored.dueTime = normalizeDueTime(previous.dueTime);
  return restored;
}
