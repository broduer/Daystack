import { describe, expect, it } from "vitest";
import {
  BACKUP_DUE_DAYS,
  backupHealthRecord,
  backupHealthStatus,
  parseBackupHealth,
  serializeBackupHealth,
  type BackupHealthRecord,
} from "../lib/backup-health";
import { addDays } from "../lib/dates";

const NOW = new Date(2026, 11, 29, 9, 0, 0);

function recordFrom(daysAgo: number): BackupHealthRecord {
  return { version: 1, lastExportAt: addDays(NOW, -daysAgo).toISOString() };
}

describe("backup health", () => {
  it("round-trips a saved export record", () => {
    const record = backupHealthRecord(NOW);
    expect(record).toEqual({ version: 1, lastExportAt: NOW.toISOString() });
    expect(parseBackupHealth(serializeBackupHealth(record))).toEqual(record);
  });

  it("treats missing, broken, and impossible records as no backup", () => {
    expect(parseBackupHealth(null)).toBeNull();
    expect(parseBackupHealth("")).toBeNull();
    expect(parseBackupHealth("{")).toBeNull();
    expect(parseBackupHealth(JSON.stringify({ version: 2, lastExportAt: NOW.toISOString() }))).toBeNull();
    expect(parseBackupHealth(JSON.stringify({ version: 1, lastExportAt: "not-a-date" }))).toBeNull();
  });

  it("asks for a backup when there is no record", () => {
    const status = backupHealthStatus(null, NOW);
    expect(status).toMatchObject({
      state: "never",
      backupDue: false,
      lastExportAt: null,
      daysSince: null,
      title: "No backup yet",
      detail: "Export a copy to keep your stack safe.",
    });
  });

  it("counts calendar days since the last export", () => {
    expect(backupHealthStatus(recordFrom(0), NOW)).toMatchObject({
      state: "current",
      backupDue: false,
      daysSince: 0,
      title: "Last backup: today",
      detail: "You exported a backup recently. Keep it off this device.",
    });
    expect(backupHealthStatus(recordFrom(1), NOW).title).toBe("Last backup: 1 day ago");
    expect(backupHealthStatus(recordFrom(2), NOW).title).toBe("Last backup: 2 days ago");
    expect(backupHealthStatus(recordFrom(BACKUP_DUE_DAYS - 1), NOW)).toMatchObject({
      state: "current",
      backupDue: false,
      daysSince: BACKUP_DUE_DAYS - 1,
    });
  });

  it("marks a backup due at 30 days and keeps the days count", () => {
    const due = backupHealthStatus(recordFrom(BACKUP_DUE_DAYS), NOW);
    expect(due).toMatchObject({
      state: "due",
      backupDue: true,
      daysSince: BACKUP_DUE_DAYS,
      title: "Last backup: 30 days ago",
      detail: "Export a fresh copy to keep your stack safe.",
    });
    expect(backupHealthStatus(recordFrom(45), NOW).title).toBe("Last backup: 45 days ago");
  });

  it("clamps a future timestamp to today instead of showing negative days", () => {
    const status = backupHealthStatus(recordFrom(-3), NOW);
    expect(status).toMatchObject({ state: "current", daysSince: 0, title: "Last backup: today" });
  });
});
