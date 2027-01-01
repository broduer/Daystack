import { describe, expect, it } from "vitest";
import {
  BACKUP_DUE_DAYS,
  BACKUP_SNOOZE_DAYS,
  backupHealthRecord,
  backupHealthStatus,
  backupSnoozeDateRange,
  changeBackupSnooze,
  endBackupSnooze,
  parseBackupHealth,
  serializeBackupHealth,
  snoozeBackupReminder,
  type BackupHealthRecord,
} from "../lib/backup-health";
import { addDays, formatShortDate } from "../lib/dates";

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

  it("snoozes a due reminder for seven days and shows its due date", () => {
    expect(BACKUP_SNOOZE_DAYS).toBe(7);
    const snoozedUntil = addDays(NOW, 7).toISOString();
    const snoozed = snoozeBackupReminder(recordFrom(31), NOW);
    expect(snoozed).toEqual({
      version: 1,
      lastExportAt: recordFrom(31).lastExportAt,
      snoozedUntil,
    });
    const status = backupHealthStatus(snoozed, NOW);
    expect(status).toEqual({
      state: "snoozed",
      backupDue: false,
      lastExportAt: recordFrom(31).lastExportAt,
      daysSince: 31,
      snoozedUntil,
      title: `Backup reminder snoozed until ${formatShortDate(addDays(NOW, 7))}`,
      detail: "Last backup: 31 days ago. Export a fresh copy to clear the snooze.",
    });
    expect(status.title).toContain(formatShortDate(addDays(NOW, 7)));
  });

  it.each([1, 7, 30] as const)("snoozes for %i calendar days and returns on the chosen date", (days) => {
    const snoozed = snoozeBackupReminder(recordFrom(31), NOW, days)!;
    const end = addDays(NOW, days);
    expect(snoozed.snoozedUntil).toBe(end.toISOString());
    expect(backupHealthStatus(snoozed, NOW).title).toContain(formatShortDate(end));
    expect(backupHealthStatus(snoozed, new Date(end.getTime() - 1)).state).toBe("snoozed");
    expect(backupHealthStatus(snoozed, end).state).toBe("due");
    expect(parseBackupHealth(serializeBackupHealth(snoozed))).toEqual(snoozed);
  });

  it("refuses unsupported snooze lengths", () => {
    expect(snoozeBackupReminder(recordFrom(31), NOW, 14 as 7)).toBeNull();
  });

  it("only snoozes when a backup is due and already snoozed reminders cannot be snoozed again", () => {
    expect(snoozeBackupReminder(null, NOW)).toBeNull();
    expect(snoozeBackupReminder(recordFrom(2), NOW)).toBeNull();
    const once = snoozeBackupReminder(recordFrom(31), NOW)!;
    expect(snoozeBackupReminder(once, addDays(NOW, 3))).toBeNull();
  });

  it("shows the reminder again when the snooze ends and allows a fresh snooze", () => {
    const once = snoozeBackupReminder(recordFrom(31), NOW)!;
    expect(backupHealthStatus(once, addDays(NOW, 6))).toMatchObject({
      state: "snoozed",
      backupDue: false,
    });
    const dueAtEnd = backupHealthStatus(once, addDays(NOW, 7));
    expect(dueAtEnd).toMatchObject({
      state: "due",
      backupDue: true,
      snoozedUntil: null,
      title: `Last backup: ${31 + 7} days ago`,
      detail: "Export a fresh copy to keep your stack safe.",
    });
    const later = addDays(NOW, 8);
    const again = snoozeBackupReminder(once, later)!;
    expect(again.snoozedUntil).toBe(addDays(later, 7).toISOString());
  });

  it("ignores a snooze while a backup is current and clears it with a fresh export", () => {
    const current = { ...recordFrom(2), snoozedUntil: addDays(NOW, 7).toISOString() };
    expect(backupHealthStatus(current, NOW)).toMatchObject({
      state: "current",
      snoozedUntil: null,
      title: "Last backup: 2 days ago",
    });
    expect(backupHealthStatus({ version: 1, lastExportAt: recordFrom(31).lastExportAt, snoozedUntil: addDays(NOW, 3).toISOString() }, addDays(NOW, 4))).toMatchObject({
      state: "due",
      snoozedUntil: null,
    });
    const fresh = backupHealthRecord(NOW);
    expect(fresh).toEqual({ version: 1, lastExportAt: NOW.toISOString() });
    expect(fresh.snoozedUntil).toBeUndefined();
    expect(backupHealthStatus(parseBackupHealth(serializeBackupHealth(fresh)), NOW).state).toBe(
      "current",
    );
  });

  it("round-trips an active snooze and ignores a malformed snooze time", () => {
    const snoozed = snoozeBackupReminder(recordFrom(31), NOW)!;
    expect(parseBackupHealth(serializeBackupHealth(snoozed))).toEqual(snoozed);
    expect(serializeBackupHealth(snoozed)).toContain("snoozedUntil");
    const malformed = parseBackupHealth(
      JSON.stringify({ version: 1, lastExportAt: NOW.toISOString(), snoozedUntil: "later" }),
    );
    expect(malformed).toEqual({ version: 1, lastExportAt: NOW.toISOString() });
    expect(malformed?.snoozedUntil).toBeUndefined();
    const nullSnooze = parseBackupHealth(
      JSON.stringify({ version: 1, lastExportAt: NOW.toISOString(), snoozedUntil: null }),
    );
    expect(nullSnooze).toEqual({ version: 1, lastExportAt: NOW.toISOString() });
  });
});

describe("changing an active snooze", () => {
  const now = new Date(2027, 0, 1, 15);
  const exported = new Date(2026, 10, 1).toISOString();
  const snoozed = { version: 1 as const, lastExportAt: exported, snoozedUntil: new Date(2027, 0, 8, 15).toISOString() };

  it("moves the reminder to the start of a date from tomorrow to 30 days ahead", () => {
    expect(backupSnoozeDateRange(now)).toEqual({ min: "2027-01-02", max: "2027-01-31" });
    expect(changeBackupSnooze(snoozed, now, "2027-01-02")?.snoozedUntil).toBe(new Date(2027, 0, 2).toISOString());
    expect(changeBackupSnooze(snoozed, now, "2027-01-31")?.snoozedUntil).toBe(new Date(2027, 0, 31).toISOString());
    for (const bad of ["2027-01-01", "2027-02-01", "", "2027-02-31", "soon"]) {
      expect(changeBackupSnooze(snoozed, now, bad)).toBeNull();
    }
  });

  it("ends the snooze so the reminder is due again", () => {
    const ended = endBackupSnooze(snoozed, now);
    expect(ended).toEqual({ version: 1, lastExportAt: exported });
    expect(backupHealthStatus(ended, now).state).toBe("due");
  });

  it("does nothing without an active snooze", () => {
    for (const record of [null, { version: 1 as const, lastExportAt: exported }, backupHealthRecord(now)]) {
      expect(changeBackupSnooze(record, now, "2027-01-05")).toBeNull();
      expect(endBackupSnooze(record, now)).toBeNull();
    }
  });
});
