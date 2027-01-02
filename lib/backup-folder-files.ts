import { cleanDeviceName } from "./device-names";
import { calendarDayDiff, fromDateInputValue, toDateInputValue } from "./dates";

/** A Daystack backup found in the folder. */
export interface SavedBackupFile {
  name: string;
  /** "auto" files are written by the daily folder backup; "manual" ones by Export backup. */
  kind: "auto" | "manual";
  /** Local yyyy-mm-dd from the file name. */
  day: string;
  savedAt: string | null;
  size: number;
  lastModified: number;
  /** The mark of the device that wrote it. Older files have none. */
  device: string | null;
  /** The name the device gave itself. Never in a file with a password. */
  deviceName?: string;
  /** True when the file only opens with a password. */
  locked?: boolean;
  /** True for this device, false for another one, null when the file does not say. */
  mine: boolean | null;
  /** False when the file does not start like a Daystack backup, usually because it is damaged. */
  recognized: boolean;
}

export const TIDY_KEEP_DAYS = 30;
/** Enough of a file to read who wrote it and when. */
export const BACKUP_HEADER_BYTES = 600;

const AUTO_NAME = /^daystack-auto-(\d{4}-\d{2}-\d{2})(?:-([2-9]|[1-4]\d|50))?\.json$/;
const MANUAL_NAME = /^daystack-backup-(\d{4}-\d{2}-\d{2})(?: ?\(\d+\))?\.json$/;
const HEADER = /^\{\s*"version"\s*:\s*\d+\s*,\s*"exportedAt"\s*:\s*"([^"]+)"(?:\s*,\s*"device"\s*:\s*"([a-z0-9]{8,40})")?(?:\s*,\s*"deviceName"\s*:\s*("(?:[^"\\]|\\.){0,200}"))?/;
const LOCKED_HEADER = /^\{\s*"daystackProtected"\s*:\s*\d+\s*,\s*"exportedAt"\s*:\s*"([^"]+)"(?:\s*,\s*"device"\s*:\s*"([a-z0-9]{8,40})")?/;

function readName(quoted: string | undefined): string {
  try {
    return cleanDeviceName(JSON.parse(quoted ?? '""'));
  } catch {
    return "";
  }
}

export function parseBackupFilename(name: string): { kind: "auto" | "manual"; day: string } | null {
  const auto = AUTO_NAME.exec(name);
  const day = (auto ?? MANUAL_NAME.exec(name))?.[1];
  const date = day ? fromDateInputValue(day) : null;
  // A date such as 2027-02-31 rolls over, so it is not one Daystack wrote.
  if (!day || !date || toDateInputValue(date) !== day) return null;
  return { kind: auto ? "auto" : "manual", day };
}

export function parseBackupHeader(text: string): { savedAt: string; device: string | null; deviceName?: string; locked?: boolean } | null {
  const plain = HEADER.exec(text);
  const match = plain ?? LOCKED_HEADER.exec(text);
  if (!match || Number.isNaN(Date.parse(match[1]!))) return null;
  const deviceName = readName(plain?.[3]);
  return { savedAt: new Date(match[1]!).toISOString(), device: match[2] ?? null, ...(deviceName ? { deviceName } : {}), ...(plain ? {} : { locked: true }) };
}

function timeOf(file: SavedBackupFile): number {
  return file.savedAt ? Date.parse(file.savedAt) : fromDateInputValue(file.day)!.getTime();
}

export function sortNewestFirst(files: readonly SavedBackupFile[]): SavedBackupFile[] {
  return [...files].sort((a, b) => b.day.localeCompare(a.day) || timeOf(b) - timeOf(a) || a.name.localeCompare(b.name));
}

/** The newest daily file from each other device. */
export function newestFromOtherDevices(files: readonly SavedBackupFile[]): SavedBackupFile[] {
  const seen = new Set<string>();
  return sortNewestFirst(files)
    .filter((file) => file.kind === "auto" && file.mine === false && file.device !== null)
    .sort((a, b) => timeOf(b) - timeOf(a))
    .filter((file) => !seen.has(file.device!) && Boolean(seen.add(file.device!)));
}

/**
 * Daily files that can go: older than 30 days, and not the one kept for that
 * month. Each device keeps its own monthly file. A month where no file can be
 * read in full keeps everything, and so does a file locked with a password that
 * is not saved here ("locked").
 */
export async function planFolderTidy(
  files: readonly SavedBackupFile[],
  now: Date,
  isWhole: (file: SavedBackupFile) => Promise<boolean | "locked">,
): Promise<SavedBackupFile[]> {
  const groups = new Map<string, SavedBackupFile[]>();
  for (const file of sortNewestFirst(files)) {
    if (file.kind !== "auto" || !file.recognized) continue;
    const key = `${file.device ?? ""} ${file.day.slice(0, 7)}`;
    groups.set(key, [...(groups.get(key) ?? []), file]);
  }
  const isOld = (file: SavedBackupFile) => calendarDayDiff(now, fromDateInputValue(file.day)!) > TIDY_KEEP_DAYS;
  const remove: SavedBackupFile[] = [];
  for (const group of groups.values()) {
    if (group.length < 2 || !group.some(isOld)) continue;
    let keep: SavedBackupFile | null = null;
    const old: SavedBackupFile[] = [];
    for (const file of group) {
      // After the one to keep, only locked files still need a look.
      const whole = keep && !file.locked ? true : await isWhole(file);
      if (whole === true && !keep) keep = file;
      else if (whole !== "locked" && isOld(file)) old.push(file);
    }
    if (keep) remove.push(...old);
  }
  return sortNewestFirst(remove);
}

export function isSameSavedFile(a: SavedBackupFile, b: SavedBackupFile): boolean {
  return a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
}
