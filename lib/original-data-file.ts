import { type BackupPreviewLocal } from "./backup-preview";
import { LIST_SPECS, damagedSectionName, isReadableRow, listFileText, type DamagedSectionId, type ListSpec } from "./damaged-data";
import { normalizeFocusLogEntries, parseFocusLog } from "./focus-log";
import { normalizeItemHistory, parseItemHistory } from "./item-history";
import { normalizeReminderHistory, parseReminderHistory } from "./reminder-history";
import { normalizeReviewMoveLog, parseReviewMoveLog } from "./review-log";
import { parseSavedSearches, serializeSavedSearches } from "./saved-searches";
import { normalizeShoppingExtras, parseShoppingExtras } from "./shopping-extras";
import { emptyShoppingTripArchive, normalizeShoppingTripArchive, parseShoppingTripArchive } from "./shopping-trip-archive";
import { BACKUP_VERSION, MAX_SAVED_CARDS, parsePersistedItem, type ParsedBackup, type ResetState } from "./storage";
import type { Item } from "./types";
import { emptyWeekDigestArchive, mergeWeekDigestArchives, parseWeekDigestArchive } from "./week-digest-archive";

/** Readable rows found in a downloaded original, or in any damaged copy of the same data. */
export type OriginalFileRows = { id: "cards"; items: Item[] } | { id: ListSpec["id"]; text: string; rowIds: string[] };

const ROW_FIELDS = ["items", "entries", "searches", "extras"] as const;

/**
 * Whole `{…}` rows from the first known list in text that is no longer valid
 * JSON, such as a file that was cut off. Broken rows are skipped.
 */
export function scanRows(text: string): { field: string | null; rows: unknown[] } | null {
  const opening = /^\s*\[|"(items|entries|searches|extras)"\s*:\s*\[/.exec(text);
  if (!opening) return null;
  const rows: unknown[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let index = opening.index + opening[0].length; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === "\"") inString = false;
    } else if (char === "\"") inString = true;
    else if (char === "{" || char === "[") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (char === "}" || char === "]") {
      if (depth === 0) break;
      depth -= 1;
      if (depth > 0) continue;
      try {
        rows.push(JSON.parse(text.slice(start, index + 1)));
      } catch {
        // This row is broken; later ones may still be whole.
      }
    }
  }
  return { field: opening[1] ?? null, rows };
}

function findRows(text: string): { field: string | null; rows: unknown[] } | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return scanRows(text);
  }
  if (Array.isArray(value)) return { field: null, rows: value };
  if (typeof value !== "object" || value === null) return null;
  for (const field of ROW_FIELDS) {
    const rows = (value as Record<string, unknown>)[field];
    if (Array.isArray(rows)) return { field, rows };
  }
  return null;
}

/** Reads what can be read. The name only decides between sections that both fit. */
export function readOriginalFile(text: string, filename = ""): OriginalFileRows | null {
  const found = findRows(text);
  if (!found) return null;
  if (found.field === "items") {
    const byId = new Map<string, Item>();
    for (const row of found.rows) {
      const item = parsePersistedItem(row);
      if (item && !byId.has(item.id)) byId.set(item.id, item);
    }
    return byId.size > 0 ? { id: "cards", items: [...byId.values()] } : null;
  }
  let best: { spec: ListSpec; rows: unknown[] } | null = null;
  for (const spec of LIST_SPECS) {
    if (found.field === null ? !spec.bareList : spec.field !== found.field) continue;
    const rows = found.rows.filter((row) => isReadableRow(spec, row));
    if (rows.length === 0) continue;
    if (filename.includes(`-${spec.id}-`)) {
      best = { spec, rows };
      break;
    }
    if (!best || rows.length > best.rows.length) best = { spec, rows };
  }
  if (!best) return null;
  const rowIds = [...new Set(best.rows.map((row) => (row as { id: string }).id))];
  return { id: best.spec.id, text: listFileText(best.spec, best.rows), rowIds };
}

/** A parsed backup with no sections, so a restore of it changes nothing else. */
export function emptyParsedBackup(items: Item[], reset: ResetState): ParsedBackup {
  return {
    version: BACKUP_VERSION, items, reset,
    focusHistory: null, savedSearches: null, itemHistory: null, reminderHistory: null, restockState: null,
    shoppingState: null, shoppingExtras: null, reviewMoveLog: null, focusGoalMinutes: null, heatmapRange: null,
    calendarReminderMinutes: null, weekPlan: null, shoppingOrder: null, weekDigestArchive: null, shoppingTripArchive: null,
  };
}

export interface OriginalFilePlan {
  id: DamagedSectionId;
  /** Current data plus the added rows, in the shape the restore dialog uses. */
  parsed: ParsedBackup;
  added: number;
  /** Rows this device already has. The device copy stays. */
  already: number;
  /** New rows that do not fit in the section's limit. */
  noRoom: number;
}

/** Merges newest first. When the list is full, file rows are left out, never rows on this device. */
function addWithinLimit<T extends { id: string }>(device: T[], file: T[], normalize: (rows: T[]) => T[]): T[] {
  const merged = normalize([...device, ...file]);
  const kept = new Set(merged.map((row) => row.id));
  if (device.every((row) => kept.has(row.id))) return merged;
  const had = new Set(device.map((row) => row.id));
  const fresh = normalize(file.filter((row) => !had.has(row.id)));
  return normalize([...device, ...fresh.slice(0, Math.max(0, merged.length - device.length))]);
}

/** Adds the file's rows to what is on this device. Nothing on the device is replaced. */
export function planOriginalFileRestore(found: OriginalFileRows, local: BackupPreviewLocal): OriginalFilePlan {
  const parsed = emptyParsedBackup(local.items, local.reset);
  const finish = (fileIds: string[], before: { id: string }[], after: { id: string }[]): OriginalFilePlan => {
    const had = new Set(before.map((row) => row.id));
    const has = new Set(after.map((row) => row.id));
    const fresh = fileIds.filter((id) => !had.has(id));
    const added = fresh.filter((id) => has.has(id)).length;
    return { id: found.id, parsed, added, already: fileIds.length - fresh.length, noRoom: fresh.length - added };
  };
  if (found.id === "cards") {
    const ids = new Set(local.items.map((item) => item.id));
    parsed.items = [...local.items, ...found.items.filter((item) => !ids.has(item.id))].slice(0, Math.max(MAX_SAVED_CARDS, local.items.length));
    return finish(found.items.map((item) => item.id), local.items, parsed.items);
  }
  const { text, rowIds } = found;
  const sections = local.sections;
  // The device copy comes first everywhere, so it wins when both have the same row.
  switch (found.id) {
    case "focusHistory":
      parsed.focusHistory = addWithinLimit(sections.focusHistory, parseFocusLog(text), normalizeFocusLogEntries);
      return finish(rowIds, sections.focusHistory, parsed.focusHistory);
    case "savedSearches":
      parsed.savedSearches = parseSavedSearches(serializeSavedSearches([...sections.savedSearches, ...parseSavedSearches(text)]));
      return finish(rowIds, sections.savedSearches, parsed.savedSearches);
    case "itemHistory":
      parsed.itemHistory = addWithinLimit(sections.itemHistory, parseItemHistory(text), normalizeItemHistory);
      return finish(rowIds, sections.itemHistory, parsed.itemHistory);
    case "reminderHistory": {
      // A reminder keeps one row that is updated in place, so the newest row would win without this.
      const ids = new Set(sections.reminderHistory.map((entry) => entry.id));
      parsed.reminderHistory = addWithinLimit(sections.reminderHistory, parseReminderHistory(text).filter((entry) => !ids.has(entry.id)), normalizeReminderHistory);
      return finish(rowIds, sections.reminderHistory, parsed.reminderHistory);
    }
    case "reviewMoveLog":
      parsed.reviewMoveLog = addWithinLimit(sections.reviewMoveLog, parseReviewMoveLog(text), normalizeReviewMoveLog);
      return finish(rowIds, sections.reviewMoveLog, parsed.reviewMoveLog);
    case "shoppingExtras":
      parsed.shoppingExtras = normalizeShoppingExtras({ extras: [...sections.shoppingExtras.extras, ...parseShoppingExtras(text).extras] });
      return finish(rowIds, sections.shoppingExtras.extras, parsed.shoppingExtras.extras);
    case "shoppingTripArchive": {
      const device = sections.shoppingTripArchive ?? emptyShoppingTripArchive();
      const ids = new Set(device.entries.map((entry) => entry.id));
      const file = parseShoppingTripArchive(text).entries.filter((entry) => !ids.has(entry.id));
      const entries = addWithinLimit(device.entries, file, (rows) => normalizeShoppingTripArchive({ version: 1, entries: rows }).entries);
      parsed.shoppingTripArchive = { version: 1, entries };
      return finish(rowIds, device.entries, parsed.shoppingTripArchive.entries);
    }
    default: {
      const device = sections.weekDigestArchive ?? emptyWeekDigestArchive();
      const file = parseWeekDigestArchive(text).entries;
      // One digest is kept for each week, and the one on this device stays.
      const weeks = new Set(device.entries.map((entry) => entry.digest.rangeLabel));
      const sameWeek = file.filter((entry) => weeks.has(entry.digest.rangeLabel));
      const entries = addWithinLimit(
        device.entries,
        file.filter((entry) => !sameWeek.includes(entry)),
        (rows) => mergeWeekDigestArchives(emptyWeekDigestArchive(), { version: 1, entries: rows }).archive.entries,
      );
      parsed.weekDigestArchive = { version: 1, entries };
      return finish(rowIds, [...device.entries, ...sameWeek], parsed.weekDigestArchive.entries);
    }
  }
}

/** Plain words for what adding a file will do. */
export function originalFilePlanText({ id, added, already, noRoom }: OriginalFilePlan): string {
  const name = damagedSectionName(id);
  const total = added + already + noRoom;
  return [
    `${total} readable ${total === 1 ? "row" : "rows"} of ${name} found.`,
    added > 0 ? `${added} can be added.` : "",
    already > 0 ? `${already} ${already === 1 ? "is" : "are"} already here.` : "",
    noRoom > 0 ? `${noRoom} ${noRoom === 1 ? "does" : "do"} not fit in the saved list.` : "",
  ].filter(Boolean).join(" ");
}
