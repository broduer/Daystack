import type { BackupPreviewLocal } from "./backup-preview";
import {
  planRecoveredSection,
  readBrokenBackup,
  recoveredSectionLabel,
  type RecoveredBackup,
  type RecoveredSectionId,
} from "./broken-backup";
import { deletedCardMark } from "./deleted-cards";
import { findDeviceDifferences, type DeviceDifference } from "./device-differences";
import { normalizeItemHistory } from "./item-history";
import type { Item } from "./types";

export interface OtherDevicePlan {
  /** Only what this device does not have. Nothing in it replaces anything. */
  recovered: RecoveredBackup;
  chosen: Set<RecoveredSectionId>;
  /** Cards on both devices with different details. Neither file says which is newer. */
  differences: DeviceDifference[];
  /** This device's data with the other version of each card the person picked. */
  local: BackupPreviewLocal;
  /** Cards left out because this device deleted them. */
  deletedHere: number;
  /** Cards left out because an equal open card is already here under another id. */
  sameHere: number;
}

// Each device keeps its own settings.
const SETTINGS: ReadonlySet<RecoveredSectionId> = new Set<RecoveredSectionId>(["focusGoalMinutes", "heatmapRange", "calendarReminderMinutes"]);

const day = (value: string | null | undefined) => value?.slice(0, 10) ?? "";

/** Two devices that finish the same repeating card each make its next copy with a new id. */
function sameCardKey(item: Item): string | null {
  if (item.status === "done") return null;
  const title = item.title.trim().replace(/\s+/g, " ").toLowerCase();
  return item.repeatCycle !== "none"
    ? JSON.stringify([title, item.category, item.repeatCycle])
    : JSON.stringify([title, item.category, day(item.dueAt), day(item.expiresAt), item.amount, item.quantity, item.unit ?? ""]);
}

export interface OtherDeviceOptions {
  /** Marks of cards deleted on this device. */
  deleted?: readonly string[];
  /** Ids of cards where the person keeps the other device's version. */
  useTheirs?: ReadonlySet<string>;
}

/**
 * What another device's file has that this device does not, and the cards that
 * differ. This device's version stays unless it is picked in `useTheirs`.
 * Null when the file is not a Daystack backup.
 */
export function planOtherDevice(
  source: string | RecoveredBackup,
  device: BackupPreviewLocal,
  now: Date = new Date(),
  { deleted = [], useTheirs = new Set() }: OtherDeviceOptions = {},
): OtherDevicePlan | null {
  const file = typeof source === "string" ? readBrokenBackup(source, now) : source;
  if (!file) return null;
  const cards = file.sections.find((section) => section.id === "cards");
  const theirs = cards?.kind === "rows" && cards.rows.id === "cards" ? cards.rows.items : [];
  const differences = findDeviceDifferences(device.items, theirs, now);
  const picked = new Map(differences.filter((entry) => useTheirs.has(entry.id)).map((entry) => [entry.id, entry.there]));
  // Picked versions count first: a repeat card closed on the other device needs its next copy too.
  const local = picked.size > 0 ? { ...device, items: device.items.map((item) => picked.get(item.id) ?? item) } : device;
  const deletedMarks = new Set(deleted);
  const localIds = new Set(local.items.map((item) => item.id));
  const localKeys = new Set(local.items.map(sameCardKey));
  const lastChange = new Map<string, string>();
  // Newest first, so the first row seen for a card is its last change.
  for (const entry of normalizeItemHistory(local.sections.itemHistory)) if (!lastChange.has(entry.itemId)) lastChange.set(entry.itemId, entry.kind);
  let deletedHere = 0;
  let sameHere = 0;
  const sections = file.sections.flatMap((section) => {
    if (SETTINGS.has(section.id)) return [];
    let next = section;
    if (section.kind === "rows" && section.rows.id === "cards") {
      const items = section.rows.items.filter((item) => {
        if (localIds.has(item.id)) return true;
        if (item.source === "demo") return false;
        if (deletedMarks.has(deletedCardMark(item.id)) || lastChange.get(item.id) === "deleted") {
          deletedHere += 1;
          return false;
        }
        const key = sameCardKey(item);
        if (key !== null && localKeys.has(key)) {
          sameHere += 1;
          return false;
        }
        return true;
      });
      next = { ...section, rows: { id: "cards", items }, count: items.length };
    }
    const plan = planRecoveredSection(next, local);
    return plan.changes > 0 && !plan.replaces ? [next] : [];
  });
  return {
    recovered: { sections, unreadable: file.unreadable, absent: [] },
    chosen: new Set(sections.map((section) => section.id)),
    differences,
    local,
    deletedHere,
    sameHere,
  };
}

export function leftOutText({ deletedHere, sameHere }: Pick<OtherDevicePlan, "deletedHere" | "sameHere">): string {
  const cards = (count: number) => `${count} ${count === 1 ? "card was" : "cards were"} left out`;
  return [
    deletedHere > 0 ? `${cards(deletedHere)} because you deleted ${deletedHere === 1 ? "it" : "them"} here.` : "",
    sameHere > 0 ? `${cards(sameHere)} because the same card is already open here.` : "",
  ].filter(Boolean).join(" ");
}

/** One line for each section, such as "Cards: 2 added (Milk, Soup)". */
export function otherDeviceSummary(recovered: RecoveredBackup, chosen: ReadonlySet<RecoveredSectionId>, local: BackupPreviewLocal): string[] {
  const localIds = new Set(local.items.map((item) => item.id));
  return recovered.sections.flatMap((section) => {
    if (!chosen.has(section.id)) return [];
    const label = recoveredSectionLabel(section.id);
    if (section.kind === "whole") return [`${label}: added`];
    const { changes } = planRecoveredSection(section, local);
    if (changes === 0) return [];
    if (section.rows.id !== "cards") return [`${label}: ${changes} added`];
    const titles = section.rows.items.filter((item) => !localIds.has(item.id)).slice(0, changes).map((item) => item.title);
    const more = titles.length - 5;
    return [`${label}: ${changes} added (${titles.slice(0, 5).join(", ")}${more > 0 ? `, and ${more} more` : ""})`];
  });
}
