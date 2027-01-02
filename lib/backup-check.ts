import { parseIso } from "./dates";
import { readBrokenBackup, recoveredSectionLabel } from "./broken-backup";
import { backupSectionSummaries } from "./backup-restore";
import { parseBackup } from "./storage";

export const BACKUP_CHECK_STORAGE_KEY = "daystack:backup-check:v1";
export const BACKUP_CHECK_DAYS = 30;

export type BackupCheckResult = "good" | "partial" | "bad";

export interface BackupCheckRecord {
  checkedAt: string;
  result: BackupCheckResult;
  /** One line on what the file holds. */
  holds: string;
  file: string;
}

const count = (value: number, one: string, many: string) => `${value} ${value === 1 ? one : many}`;

/** Reads a backup the same way a restore does, and says what it holds. Changes nothing. */
export function checkBackupText(text: string, now: Date): Pick<BackupCheckRecord, "result" | "holds"> {
  const parsed = parseBackup(text, now);
  if (!parsed) {
    const found = readBrokenBackup(text, now)?.sections ?? [];
    const cards = found.find((section) => section.id === "cards");
    return found.length > 0
      ? { result: "partial", holds: `Only part can be read: ${[cards?.kind === "rows" ? count(cards.count, "card", "cards") : "", ...found.filter((section) => section !== cards).slice(0, 3).map((section) => recoveredSectionLabel(section.id))].filter(Boolean).join(", ")}.` }
      : { result: "bad", holds: "Nothing in it can be read." };
  }
  const open = parsed.items.filter((item) => item.status !== "done").length;
  const sections = backupSectionSummaries(parsed);
  const missing = sections.filter((section) => section.count === null).map((section) => section.label);
  const holds = `${count(parsed.items.length, "card", "cards")} (${open} open) and ${count(sections.length - missing.length, "other section", "other sections")}.${
    missing.length > 0 && missing.length <= 3 ? ` Not in it: ${missing.join(", ")}.` : ""}`;
  return { result: "good", holds };
}

export function parseBackupCheck(raw: string | null): BackupCheckRecord | null {
  try {
    const value = JSON.parse(raw ?? "") as Partial<BackupCheckRecord> | null;
    if (!value || !parseIso(value.checkedAt) || typeof value.holds !== "string" || typeof value.file !== "string") return null;
    if (value.result !== "good" && value.result !== "partial" && value.result !== "bad") return null;
    return { checkedAt: value.checkedAt!, result: value.result, holds: value.holds.slice(0, 300), file: value.file.slice(0, 100) };
  } catch {
    return null;
  }
}

/** Once a month, and again at once when the last file was not good. */
export function isBackupCheckDue(record: BackupCheckRecord | null, now: Date): boolean {
  if (!record || record.result !== "good") return true;
  const age = now.getTime() - Date.parse(record.checkedAt);
  return age < 0 || age >= BACKUP_CHECK_DAYS * 86_400_000;
}
