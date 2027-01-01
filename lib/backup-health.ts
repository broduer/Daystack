import { z } from "zod";
import { addDays, calendarDayDiff, formatShortDate, fromDateInputValue, parseIso, startOfDay, toDateInputValue } from "./dates";

/** Device-local key for the last backup export. It is not part of backup files. */
export const BACKUP_HEALTH_STORAGE_KEY = "daystack:backup-health:v1";

/** A backup is due after this many calendar days without an export. */
export const BACKUP_DUE_DAYS = 30;

/** Supported reminder snoozes in calendar days. */
export const BACKUP_SNOOZE_OPTIONS = [1, 7, 30] as const;
export type BackupSnoozeDays = (typeof BACKUP_SNOOZE_OPTIONS)[number];
export const BACKUP_SNOOZE_DAYS: BackupSnoozeDays = 7;
/** A chosen date can be at most this many days ahead, like the longest snooze. */
export const BACKUP_SNOOZE_MAX_DAYS = 30;

export interface BackupHealthRecord {
  version: 1;
  lastExportAt: string;
  /** ISO time when a snoozed reminder comes back. Absent or null when not snoozed. */
  snoozedUntil?: string | null;
}

export type BackupHealthState = "never" | "current" | "due" | "snoozed";

export interface BackupHealthStatus {
  state: BackupHealthState;
  backupDue: boolean;
  lastExportAt: string | null;
  daysSince: number | null;
  /** ISO time when a snoozed reminder comes back, or null when none is active. */
  snoozedUntil: string | null;
  title: string;
  detail: string;
}

const backupHealthSchema = z.object({
  version: z.literal(1),
  lastExportAt: z.string().min(1),
  snoozedUntil: z.string().nullable().optional(),
});

/** Reads the saved export record. Missing, broken, or impossible dates count as no backup yet. */
export function parseBackupHealth(raw: string | null): BackupHealthRecord | null {
  if (!raw) return null;
  try {
    const parsed = backupHealthSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    if (!parseIso(parsed.data.lastExportAt)) return null;
    const record: BackupHealthRecord = { version: 1, lastExportAt: parsed.data.lastExportAt };
    const snoozedUntil = parsed.data.snoozedUntil;
    if (snoozedUntil && parseIso(snoozedUntil)) record.snoozedUntil = snoozedUntil;
    return record;
  } catch {
    return null;
  }
}

export function serializeBackupHealth(record: BackupHealthRecord): string {
  return JSON.stringify({
    version: 1,
    lastExportAt: record.lastExportAt,
    ...(record.snoozedUntil ? { snoozedUntil: record.snoozedUntil } : {}),
  });
}

/** Creates the record to save right after a backup file is downloaded. A fresh export clears any snooze. */
export function backupHealthRecord(now: Date): BackupHealthRecord {
  return { version: 1, lastExportAt: now.toISOString() };
}

/**
 * Pushes a due reminder back by the selected number of days. Returns null when
 * the reminder is not due, already snoozed, or the choice is unsupported.
 */
export function snoozeBackupReminder(
  record: BackupHealthRecord | null,
  now: Date,
  days: BackupSnoozeDays = BACKUP_SNOOZE_DAYS,
): BackupHealthRecord | null {
  if (!record || !BACKUP_SNOOZE_OPTIONS.some((option) => option === days)) return null;
  const status = backupHealthStatus(record, now);
  if (status.state !== "due") return null;
  return {
    version: 1,
    lastExportAt: record.lastExportAt,
    snoozedUntil: addDays(now, days).toISOString(),
  };
}

/** First and last dates (yyyy-mm-dd) that can be picked for an active snooze. */
export function backupSnoozeDateRange(now: Date): { min: string; max: string } {
  return {
    min: toDateInputValue(addDays(now, 1)),
    max: toDateInputValue(addDays(now, BACKUP_SNOOZE_MAX_DAYS)),
  };
}

/**
 * Moves an active snooze so the reminder returns at the start of the chosen
 * local date. Returns null when no snooze is active or the date is out of range.
 */
export function changeBackupSnooze(
  record: BackupHealthRecord | null,
  now: Date,
  dateKey: string,
): BackupHealthRecord | null {
  if (!record || backupHealthStatus(record, now).state !== "snoozed") return null;
  const date = fromDateInputValue(dateKey);
  const { min, max } = backupSnoozeDateRange(now);
  if (!date || dateKey < min || dateKey > max) return null;
  return { version: 1, lastExportAt: record.lastExportAt, snoozedUntil: startOfDay(date).toISOString() };
}

/** Ends an active snooze so the reminder is due again now. Returns null when none is active. */
export function endBackupSnooze(record: BackupHealthRecord | null, now: Date): BackupHealthRecord | null {
  if (!record || backupHealthStatus(record, now).state !== "snoozed") return null;
  return { version: 1, lastExportAt: record.lastExportAt };
}

/** Words for the Backup card: no backup yet, a recent export, a snoozed reminder, or a due reminder. */
export function backupHealthStatus(record: BackupHealthRecord | null, now: Date): BackupHealthStatus {
  const exported = record ? parseIso(record.lastExportAt) : null;
  if (!record || !exported) {
    return {
      state: "never",
      backupDue: false,
      lastExportAt: null,
      daysSince: null,
      snoozedUntil: null,
      title: "No backup yet",
      detail: "Export a copy to keep your stack safe.",
    };
  }
  const daysSince = Math.max(0, calendarDayDiff(now, exported));
  const title =
    daysSince === 0
      ? "Last backup: today"
      : daysSince === 1
        ? "Last backup: 1 day ago"
        : `Last backup: ${daysSince} days ago`;
  if (daysSince >= BACKUP_DUE_DAYS) {
    const snoozeUntil = record.snoozedUntil ? parseIso(record.snoozedUntil) : null;
    if (snoozeUntil && snoozeUntil.getTime() > now.getTime()) {
      return {
        state: "snoozed",
        backupDue: false,
        lastExportAt: record.lastExportAt,
        daysSince,
        snoozedUntil: record.snoozedUntil ?? snoozeUntil.toISOString(),
        title: `Backup reminder snoozed until ${formatShortDate(snoozeUntil)}`,
        detail: `${title}. Export a fresh copy to clear the snooze.`,
      };
    }
    return {
      state: "due",
      backupDue: true,
      lastExportAt: record.lastExportAt,
      daysSince,
      snoozedUntil: null,
      title,
      detail: "Export a fresh copy to keep your stack safe.",
    };
  }
  return {
    state: "current",
    backupDue: false,
    lastExportAt: record.lastExportAt,
    daysSince,
    snoozedUntil: null,
    title,
    detail: "You exported a backup recently. Keep it off this device.",
  };
}
