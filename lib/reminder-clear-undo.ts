import { z } from "zod";
import {
  isKeptUndoActive,
  keptUndoExpiresAt,
  readStoredKeptUndo,
  removeStoredKeptUndo,
  type KeptUndoStorage,
} from "./kept-undo";
import {
  normalizeReminderHistory,
  reminderHistoryEntriesSchema,
  type ReminderHistoryEntry,
} from "./reminder-history";

export const REMINDER_CLEAR_UNDO_STORAGE_KEY = "daystack:reminder-history-undo:v1";

export interface ReminderClearUndoRecord {
  /** ISO time when the history was cleared. The kept Undo lasts 24 hours. */
  clearedAt: string;
  entries: ReminderHistoryEntry[];
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const reminderClearUndoFileSchema = z.object({
  version: z.literal(1),
  clearedAt: isoString,
  entries: reminderHistoryEntriesSchema,
});

export function createReminderClearUndoRecord(
  entries: ReminderHistoryEntry[],
  now: Date = new Date(),
): ReminderClearUndoRecord {
  return {
    clearedAt: now.toISOString(),
    entries: normalizeReminderHistory(
      JSON.parse(JSON.stringify(entries)) as ReminderHistoryEntry[],
    ),
  };
}

export function reminderClearUndoExpiresAt(record: ReminderClearUndoRecord): number {
  return keptUndoExpiresAt(record.clearedAt);
}

export function isReminderClearUndoActive(record: ReminderClearUndoRecord, now: Date): boolean {
  return isKeptUndoActive(record.clearedAt, now) && record.entries.length > 0;
}

export function serializeReminderClearUndo(record: ReminderClearUndoRecord): string {
  return JSON.stringify({
    version: 1,
    clearedAt: new Date(record.clearedAt).toISOString(),
    entries: normalizeReminderHistory(record.entries),
  });
}

/** Parses a stored clear-Undo snapshot and returns null when it is bad or older than 24 hours. */
export function parseReminderClearUndo(
  raw: string | null,
  now: Date = new Date(),
): ReminderClearUndoRecord | null {
  if (!raw) return null;
  try {
    const parsed = reminderClearUndoFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    if (parsed.data.entries.length === 0) return null;
    const entries = parsed.data.entries.map((entry) => ({
      ...entry,
      snoozedTo: entry.outcome === "snoozed" ? entry.snoozedTo : null,
    }));
    const record: ReminderClearUndoRecord = {
      clearedAt: new Date(parsed.data.clearedAt).toISOString(),
      entries: normalizeReminderHistory(entries),
    };
    return isReminderClearUndoActive(record, now) ? record : null;
  } catch {
    return null;
  }
}

/** Reads a kept clear-Undo snapshot and removes a malformed or expired value from storage. */
export function loadStoredReminderClearUndo(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): ReminderClearUndoRecord | null {
  return readStoredKeptUndo(storage, REMINDER_CLEAR_UNDO_STORAGE_KEY, parseReminderClearUndo, now);
}

export function persistStoredReminderClearUndo(
  storage: Pick<KeptUndoStorage, "setItem"> | null,
  record: ReminderClearUndoRecord,
): void {
  if (!storage) return;
  storage.setItem(REMINDER_CLEAR_UNDO_STORAGE_KEY, serializeReminderClearUndo(record));
}

export function clearStoredReminderClearUndo(
  storage: Pick<KeptUndoStorage, "removeItem"> | null | undefined,
): void {
  removeStoredKeptUndo(storage, REMINDER_CLEAR_UNDO_STORAGE_KEY);
}
