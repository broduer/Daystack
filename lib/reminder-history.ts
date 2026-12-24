import { z } from "zod";
import { calendarDayDiff, formatShortDate, formatTime, parseIso } from "./dates";
import { DUE_REMINDER_GRACE_MS, buildDueReminder } from "./due-reminders";
import type { Item } from "./types";

export const REMINDER_HISTORY_STORAGE_KEY = "daystack:reminder-history:v1";
export const REMINDER_HISTORY_LIMIT = 20;
/** A reminder that was never shown is marked missed only within this window. */
export const REMINDER_MISSED_WINDOW_MS = 24 * 60 * 60_000;

export type ReminderOutcome = "shown" | "done" | "snoozed" | "missed";

export interface ReminderHistoryEntry {
  /** Card id plus the due timestamp of this reminder occurrence. */
  id: string;
  itemId: string;
  itemTitle: string;
  /** ISO timestamp of the due time this reminder was for. */
  dueAt: string;
  outcome: ReminderOutcome;
  /** ISO timestamp the reminder moved to when snoozed, otherwise null. */
  snoozedTo: string | null;
  /** ISO timestamp when this outcome was recorded. */
  occurredAt: string;
}

export interface ReminderHistoryEvent {
  itemId: string;
  itemTitle: string;
  /** ISO timestamp of the due time this reminder was for. */
  dueAt: string;
  outcome: ReminderOutcome;
  snoozedTo?: string | null;
  occurredAt: string;
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const reminderOutcomeSchema = z.enum(["shown", "done", "snoozed", "missed"]);

const reminderHistoryEntrySchema = z.object({
  id: z.string().min(1).max(400),
  itemId: z.string().min(1),
  itemTitle: z.string().min(1).max(200),
  dueAt: isoString,
  outcome: reminderOutcomeSchema,
  snoozedTo: isoString.nullable(),
  occurredAt: isoString,
});

export const reminderHistoryEntriesSchema = z.array(reminderHistoryEntrySchema).max(100);

const reminderHistoryFileSchema = z.object({
  version: z.literal(1),
  entries: reminderHistoryEntriesSchema,
});

/** Stable key for one reminder occurrence: the card id plus the due timestamp. */
export function reminderOccurrenceId(itemId: string, dueAt: string | number | Date): string {
  const time = typeof dueAt === "number" ? dueAt : new Date(dueAt).getTime();
  return `${itemId}:${time}`;
}

/** Newest first, unique occurrences, capped at the last twenty reminders. */
export function normalizeReminderHistory(entries: ReminderHistoryEntry[]): ReminderHistoryEntry[] {
  const sorted = [...entries].sort((a, b) => {
    const timeDiff = new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime();
    if (timeDiff !== 0) return timeDiff;
    return new Date(b.dueAt).getTime() - new Date(a.dueAt).getTime();
  });
  const seen = new Set<string>();
  const unique: ReminderHistoryEntry[] = [];
  for (const entry of sorted) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    unique.push(entry);
  }
  return unique.slice(0, REMINDER_HISTORY_LIMIT);
}

function applyEvent(current: ReminderHistoryEntry[], event: ReminderHistoryEvent): ReminderHistoryEntry[] {
  if (!event.itemId || !event.itemTitle) return current;
  const dueMs = new Date(event.dueAt).getTime();
  if (Number.isNaN(dueMs)) return current;
  const id = reminderOccurrenceId(event.itemId, dueMs);
  const existingIndex = current.findIndex((entry) => entry.id === id);
  if (existingIndex >= 0) {
    const existing = current[existingIndex];
    // A later "shown" or "missed" never overwrites a real outcome.
    if (event.outcome === "missed") return current;
    if (event.outcome === "shown" && existing.outcome !== "shown") return current;
    const updated: ReminderHistoryEntry = {
      ...existing,
      itemTitle: event.itemTitle,
      outcome: event.outcome,
      snoozedTo: event.outcome === "snoozed" ? (event.snoozedTo ?? existing.snoozedTo) : null,
      occurredAt: event.occurredAt,
    };
    const next = [...current];
    next[existingIndex] = updated;
    return normalizeReminderHistory(next);
  }
  const entry: ReminderHistoryEntry = {
    id,
    itemId: event.itemId,
    itemTitle: event.itemTitle,
    dueAt: new Date(dueMs).toISOString(),
    outcome: event.outcome,
    snoozedTo: event.outcome === "snoozed" ? (event.snoozedTo ?? null) : null,
    occurredAt: event.occurredAt,
  };
  return normalizeReminderHistory([entry, ...current]);
}

/**
 * Records one reminder outcome. Each card and due time keeps one row, so a
 * shown reminder becomes done or snoozed in place, newest first, cap twenty.
 */
export function recordReminderEvent(
  current: ReminderHistoryEntry[],
  event: ReminderHistoryEvent,
): ReminderHistoryEntry[] {
  return applyEvent(current, event);
}

export function recordReminderEvents(
  current: ReminderHistoryEntry[],
  events: ReminderHistoryEvent[],
): ReminderHistoryEntry[] {
  let next = current;
  for (const event of events) next = applyEvent(next, event);
  return next;
}

/** Clears the history only after confirmation; Cancel keeps every entry. */
export function clearReminderHistory(
  entries: ReminderHistoryEntry[],
  confirmed: boolean,
): ReminderHistoryEntry[] {
  return confirmed ? [] : entries;
}

/** Puts cleared entries back and keeps reminders recorded after the clear. */
export function restoreReminderHistory(
  current: ReminderHistoryEntry[],
  cleared: ReminderHistoryEntry[],
): ReminderHistoryEntry[] {
  if (cleared.length === 0) return current;
  return normalizeReminderHistory([...current, ...cleared]);
}

/**
 * Finds timed cards whose due time passed beyond the grace window without a
 * reminder shown or recorded in the last 24 hours, so the history can mark
 * them missed once when the app opens again.
 */
export function collectMissedReminderEvents(
  items: Item[],
  now: Date,
  history: ReminderHistoryEntry[],
  sentKeys: string[] = [],
): ReminderHistoryEvent[] {
  const nowMs = now.getTime();
  const known = new Set(history.map((entry) => entry.id));
  const sent = new Set(sentKeys);
  const events: ReminderHistoryEvent[] = [];
  for (const item of items) {
    const reminder = buildDueReminder(item);
    if (!reminder) continue;
    if (reminder.scheduledAt + DUE_REMINDER_GRACE_MS >= nowMs) continue;
    if (reminder.scheduledAt < nowMs - REMINDER_MISSED_WINDOW_MS) continue;
    if (known.has(reminder.key) || sent.has(reminder.key)) continue;
    known.add(reminder.key);
    events.push({
      itemId: item.id,
      itemTitle: item.title,
      dueAt: new Date(reminder.scheduledAt).toISOString(),
      outcome: "missed",
      occurredAt: now.toISOString(),
    });
  }
  return events;
}

/** Plain words for what happened to one reminder. */
export function reminderOutcomeText(entry: ReminderHistoryEntry): string {
  switch (entry.outcome) {
    case "shown":
      return "Shown";
    case "done":
      return "Done";
    case "missed":
      return "Missed";
    case "snoozed": {
      const target = parseIso(entry.snoozedTo);
      if (!target) return "Snoozed";
      const due = parseIso(entry.dueAt);
      if (due && calendarDayDiff(target, due) === 0) {
        return `Snoozed to ${formatTime(target)}`;
      }
      return `Snoozed to ${formatShortDate(target)} · ${formatTime(target)}`;
    }
  }
}

export function parseReminderHistory(raw: string | null): ReminderHistoryEntry[] {
  if (!raw) return [];
  try {
    const parsed = reminderHistoryFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    const entries = parsed.data.entries.map((entry) => ({
      ...entry,
      snoozedTo: entry.outcome === "snoozed" ? entry.snoozedTo : null,
    }));
    return normalizeReminderHistory(entries);
  } catch {
    return [];
  }
}

export function serializeReminderHistory(entries: ReminderHistoryEntry[]): string {
  return JSON.stringify({ version: 1, entries: normalizeReminderHistory(entries) });
}
