import { createKeptClearUndoHelper, type KeptClearUndoRecord } from "./kept-clear-undo";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import type { KeptUndoStorage } from "./kept-undo";
import {
  normalizeReminderHistory,
  reminderHistoryEntriesSchema,
  type ReminderHistoryEntry,
} from "./reminder-history";

export const REMINDER_CLEAR_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.reminderHistory;

export type ReminderClearUndoRecord = KeptClearUndoRecord<ReminderHistoryEntry>;

const reminderClearUndo = createKeptClearUndoHelper<ReminderHistoryEntry>({
  key: REMINDER_CLEAR_UNDO_STORAGE_KEY,
  parseEntries(value) {
    const parsed = reminderHistoryEntriesSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  },
  prepareParsed(entries) {
    return entries.map((entry) => ({
      ...entry,
      snoozedTo: entry.outcome === "snoozed" ? entry.snoozedTo : null,
    }));
  },
  normalizeEntries: normalizeReminderHistory,
});

export const reminderClearUndoStore = reminderClearUndo.store;

export function createReminderClearUndoRecord(
  entries: ReminderHistoryEntry[],
  now: Date = new Date(),
): ReminderClearUndoRecord {
  return reminderClearUndo.create(entries, now);
}

export function reminderClearUndoExpiresAt(record: ReminderClearUndoRecord): number {
  return reminderClearUndo.expiresAt(record);
}

export function isReminderClearUndoActive(record: ReminderClearUndoRecord, now: Date): boolean {
  return reminderClearUndo.isActive(record, now);
}

export function serializeReminderClearUndo(record: ReminderClearUndoRecord): string {
  return reminderClearUndo.serialize(record);
}

/** Parses a stored clear-Undo snapshot and returns null when it is bad or older than 24 hours. */
export function parseReminderClearUndo(
  raw: string | null,
  now: Date = new Date(),
): ReminderClearUndoRecord | null {
  return reminderClearUndo.parse(raw, now);
}

/** Reads a kept clear-Undo snapshot and removes a malformed or expired value from storage. */
export function loadStoredReminderClearUndo(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): ReminderClearUndoRecord | null {
  return reminderClearUndo.store.load(storage, now);
}

export function persistStoredReminderClearUndo(
  storage: Pick<KeptUndoStorage, "setItem"> | null,
  record: ReminderClearUndoRecord,
): void {
  reminderClearUndo.store.persist(storage, record);
}

export function clearStoredReminderClearUndo(
  storage: Pick<KeptUndoStorage, "removeItem"> | null | undefined,
): void {
  reminderClearUndo.store.clear(storage);
}
