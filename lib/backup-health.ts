import { z } from "zod";
import { calendarDayDiff, parseIso } from "./dates";

/** Device-local key for the last backup export. It is not part of backup files. */
export const BACKUP_HEALTH_STORAGE_KEY = "daystack:backup-health:v1";

/** A backup is due after this many calendar days without an export. */
export const BACKUP_DUE_DAYS = 30;

export interface BackupHealthRecord {
  version: 1;
  lastExportAt: string;
}

export type BackupHealthState = "never" | "current" | "due";

export interface BackupHealthStatus {
  state: BackupHealthState;
  backupDue: boolean;
  lastExportAt: string | null;
  daysSince: number | null;
  title: string;
  detail: string;
}

const backupHealthSchema = z.object({
  version: z.literal(1),
  lastExportAt: z.string().min(1),
});

/** Reads the saved export record. Missing, broken, or impossible dates count as no backup yet. */
export function parseBackupHealth(raw: string | null): BackupHealthRecord | null {
  if (!raw) return null;
  try {
    const parsed = backupHealthSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    if (!parseIso(parsed.data.lastExportAt)) return null;
    return { version: 1, lastExportAt: parsed.data.lastExportAt };
  } catch {
    return null;
  }
}

export function serializeBackupHealth(record: BackupHealthRecord): string {
  return JSON.stringify({ version: 1, lastExportAt: record.lastExportAt });
}

/** Creates the record to save right after a backup file is downloaded. */
export function backupHealthRecord(now: Date): BackupHealthRecord {
  return { version: 1, lastExportAt: now.toISOString() };
}

/** Words for the Backup card: no backup yet, a recent export, or a reminder to export a fresh copy. */
export function backupHealthStatus(record: BackupHealthRecord | null, now: Date): BackupHealthStatus {
  const exported = record ? parseIso(record.lastExportAt) : null;
  if (!record || !exported) {
    return {
      state: "never",
      backupDue: false,
      lastExportAt: null,
      daysSince: null,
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
    return {
      state: "due",
      backupDue: true,
      lastExportAt: record.lastExportAt,
      daysSince,
      title,
      detail: "Export a fresh copy to keep your stack safe.",
    };
  }
  return {
    state: "current",
    backupDue: false,
    lastExportAt: record.lastExportAt,
    daysSince,
    title,
    detail: "You exported a backup recently. Keep it off this device.",
  };
}
