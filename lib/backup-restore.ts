import {
  FOCUS_GOAL_STORAGE_KEY,
  normalizeFocusGoal,
  parseFocusGoal,
  serializeFocusGoal,
} from "./focus-goal";
import {
  FOCUS_HEATMAP_STORAGE_KEY,
  normalizeFocusHeatmapRange,
  parseFocusHeatmapRange,
  serializeFocusHeatmapRange,
  type FocusHeatmapRange,
} from "./focus-heatmap";
import {
  FOCUS_LOG_STORAGE_KEY,
  parseFocusLog,
  serializeFocusLog,
  type FocusLogEntry,
} from "./focus-log";
import { REMINDER_LABELS, normalizeReminderMinutes, type ReminderOffset } from "./ics";
import { CALENDAR_STORAGE_KEY, parseCalendarSettings, serializeCalendarSettings } from "./ics-settings";
import type { ItemHistoryEntry } from "./item-history";
import {
  resolvePantryBackupSections,
  type PantrySectionChoices,
  type PantryStoredSections,
} from "./pantry-store";
import type { RestockState } from "./pantry";
import type { ReminderHistoryEntry } from "./reminder-history";
import { normalizeReviewMoveLog, type ReviewMoveLogEntry } from "./review-log";
import {
  SAVED_SEARCHES_STORAGE_KEY,
  parseSavedSearches,
  serializeSavedSearches,
  type SavedSearch,
} from "./saved-searches";
import type { ShoppingState } from "./shopping";
import {
  normalizeShoppingExtras,
  type ShoppingExtrasState,
} from "./shopping-extras";
import {
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  normalizePantryWeekPlan,
  parsePantryWeekPlan,
  weekPlanRowCount,
  type PantryWeekPlan,
} from "./pantry-week-plan";
import {
  SHOPPING_ORDER_STORAGE_KEY,
  normalizeShoppingOrder,
  parseShoppingOrder,
  type ShoppingOrderState,
} from "./shopping-order";
import { parseItemHistory } from "./item-history";
import { parseShoppingExtras } from "./shopping-extras";
import { parseReminderHistory } from "./reminder-history";
import { parseReviewMoveLog } from "./review-log";
import { damagedDataText, findAllDamagedData, type DamagedSection, type DamagedSectionId } from "./damaged-data";
import { parsePersisted, type BackupExtras, type ParsedBackup } from "./storage";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, emptyShoppingTripArchive, mergeShoppingTripArchives, normalizeShoppingTripArchive, parseShoppingTripArchive, serializeShoppingTripArchive, type ShoppingTripArchive } from "./shopping-trip-archive";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY, emptyWeekDigestArchive, mergeWeekDigestArchives, normalizeWeekDigestArchive, parseWeekDigestArchive, serializeWeekDigestArchive, type WeekDigestArchive } from "./week-digest-archive";

export const BACKUP_SECTION_IDS = [
  "focusHistory",
  "savedSearches",
  "itemHistory",
  "reminderHistory",
  "restockState",
  "shoppingState",
  "shoppingExtras",
  "reviewMoveLog",
  "focusGoalMinutes",
  "heatmapRange",
  "calendarReminderMinutes",
  "weekPlan",
  "shoppingOrder",
  "weekDigestArchive",
  "shoppingTripArchive",
] as const;

export type BackupSectionId = (typeof BACKUP_SECTION_IDS)[number];

/** One set of section labels for backup restore, summary, and Undo previews. */
export const BACKUP_SECTION_LABELS: Record<BackupSectionId, string> = {
  focusHistory: "Focus history",
  savedSearches: "Saved searches",
  itemHistory: "Item history",
  reminderHistory: "Reminder history",
  restockState: "Restock cards",
  shoppingState: "Shopping marks",
  shoppingExtras: "Shopping extras",
  reviewMoveLog: "Review move log",
  focusGoalMinutes: "Focus goal",
  heatmapRange: "Heatmap range",
  calendarReminderMinutes: "Calendar reminder",
  weekPlan: "Week plan",
  shoppingOrder: "Shop order",
  weekDigestArchive: "Saved week digests",
  shoppingTripArchive: "Shopping trip archive",
};
export type RestoreChoice = "replace" | "keep" | "merge";
/** Saved archives can be merged; other sections are replaced or kept whole. */
export type MergeableSectionId = "shoppingTripArchive" | "weekDigestArchive";
export type RestoreChoices = Partial<Record<Exclude<BackupSectionId, MergeableSectionId>, "replace" | "keep">> &
  Partial<Record<MergeableSectionId, RestoreChoice>>;
export type RestoreStatus = "replaced" | "merged" | "kept" | "absent";

export function restoreChoicesForSection(id: BackupSectionId): readonly RestoreChoice[] {
  return id === "shoppingTripArchive" || id === "weekDigestArchive" ? ["replace", "merge", "keep"] : ["replace", "keep"];
}

export interface LocalBackupState {
  focusHistory: FocusLogEntry[];
  savedSearches: SavedSearch[];
  itemHistory: ItemHistoryEntry[];
  reminderHistory: ReminderHistoryEntry[];
  restockState: RestockState;
  shoppingState: ShoppingState;
  shoppingExtras: ShoppingExtrasState;
  reviewMoveLog: ReviewMoveLogEntry[];
  focusGoalMinutes: number;
  heatmapRange: FocusHeatmapRange;
  calendarReminderMinutes: ReminderOffset;
  weekPlan: PantryWeekPlan;
  shoppingOrder: ShoppingOrderState;
  /** Missing only in snapshots made before this section existed. */
  weekDigestArchive?: WeekDigestArchive;
  shoppingTripArchive?: ShoppingTripArchive;
}

export interface LocalBackupLiveState {
  pantry: PantryStoredSections;
  reminderHistory: ReminderHistoryEntry[];
  reviewMoveLog: ReviewMoveLogEntry[];
}

export interface BackupStorageWrite {
  key: string;
  value: string;
}

export interface BackupRestorePlan {
  sections: LocalBackupState;
  statuses: Record<BackupSectionId, RestoreStatus>;
  replaced: BackupSectionId[];
  merged: BackupSectionId[];
  kept: BackupSectionId[];
  absent: BackupSectionId[];
  /** Only sections stored outside AppProvider state need a direct storage write. */
  storageWrites: BackupStorageWrite[];
}

export interface BackupSectionSummary {
  id: BackupSectionId;
  label: string;
  /** Null when the file predates this section. */
  count: number | null;
  countLabel: string;
  detail: string | null;
}

function safeRead(read: (key: string) => string | null, key: string): string | null {
  try {
    return read(key);
  } catch {
    return null;
  }
}

/** Reads all settings and logs for export or restore, mixing live state and storage. */
export function readLocalBackupState(
  read: (key: string) => string | null,
  live: LocalBackupLiveState,
): LocalBackupState {
  return {
    focusHistory: parseFocusLog(safeRead(read, FOCUS_LOG_STORAGE_KEY)),
    savedSearches: parseSavedSearches(safeRead(read, SAVED_SEARCHES_STORAGE_KEY)),
    itemHistory: live.pantry.itemHistory,
    reminderHistory: live.reminderHistory,
    restockState: live.pantry.restockState,
    shoppingState: live.pantry.shoppingState,
    shoppingExtras: live.pantry.shoppingExtras,
    reviewMoveLog: live.reviewMoveLog,
    focusGoalMinutes: parseFocusGoal(safeRead(read, FOCUS_GOAL_STORAGE_KEY)),
    heatmapRange: parseFocusHeatmapRange(safeRead(read, FOCUS_HEATMAP_STORAGE_KEY)),
    calendarReminderMinutes: parseCalendarSettings(safeRead(read, CALENDAR_STORAGE_KEY)).reminderMinutes,
    weekPlan: parsePantryWeekPlan(safeRead(read, PANTRY_WEEK_PLAN_STORAGE_KEY)),
    shoppingOrder: parseShoppingOrder(safeRead(read, SHOPPING_ORDER_STORAGE_KEY)),
    weekDigestArchive: parseWeekDigestArchive(read(WEEK_DIGEST_ARCHIVE_STORAGE_KEY)),
    shoppingTripArchive: parseShoppingTripArchive(read(SHOPPING_TRIP_ARCHIVE_STORAGE_KEY)),
  };
}

/** Saved data that an export could not read and had to leave out. */
export type BackupExportProblem = Pick<DamagedSection, "id" | "readable" | "missing">;

/**
 * Local state for an export. Damaged data does not stop the backup: readable
 * rows go in the file and the rest is reported. A section with nothing readable
 * is marked as not in the file, so restoring it keeps the copy on the device.
 */
export function readLocalBackupForExport(
  read: (key: string) => string | null,
  live: LocalBackupLiveState,
): { extras: BackupExtras; problems: BackupExportProblem[] } {
  // Live sections were loaded as empty when damaged. If they hold data now, that data is what gets saved.
  const liveHasData: Partial<Record<DamagedSectionId, boolean>> = {
    itemHistory: live.pantry.itemHistory.length > 0,
    restockState: live.pantry.restockState.purchases.length > 0 || Object.keys(live.pantry.restockState.hiddenUntil).length > 0,
    shoppingState: Object.keys(live.pantry.shoppingState.rows).length > 0,
    shoppingExtras: live.pantry.shoppingExtras.extras.length > 0,
    reminderHistory: live.reminderHistory.length > 0,
    reviewMoveLog: live.reviewMoveLog.length > 0,
  };
  const all = findAllDamagedData(read);
  const damaged = all.filter((section) => !section.stashed && !liveHasData[section.id]);
  const byKey = new Map(damaged.map((section) => [section.key, section]));
  const readGood = (key: string) => (byKey.has(key) ? byKey.get(key)!.repaired : read(key));
  const sections = readLocalBackupState(readGood, live);
  for (const { id, repaired } of damaged) {
    if (repaired === null) continue;
    if (id === "itemHistory") sections.itemHistory = parseItemHistory(repaired);
    else if (id === "shoppingExtras") sections.shoppingExtras = parseShoppingExtras(repaired);
    else if (id === "reminderHistory") sections.reminderHistory = parseReminderHistory(repaired);
    else if (id === "reviewMoveLog") sections.reviewMoveLog = parseReviewMoveLog(repaired);
  }
  const unreadable = damaged.filter((section) => section.id !== "cards" && section.repaired === null).map((section) => section.id);
  const problems = damaged.map(({ id, readable, missing }) => ({ id, readable, missing }));
  // The app already uses the readable rows of these sections, so only the rest is missing from the file.
  for (const { id, sectionKey, stashed, readable, missing } of all) {
    if (!stashed || problems.some((problem) => problem.id === id)) continue;
    const saved = read(sectionKey);
    const empty = id === "cards" ? !parsePersisted(saved)?.items.length : saved === null && !liveHasData[id];
    if (readable === 0 && empty && id !== "cards") unreadable.push(id);
    if (missing !== null || empty) problems.push({ id, readable: 0, missing });
  }
  const extras: BackupExtras = { ...backupExtrasFromLocal(sections), unreadableSections: unreadable };
  if (unreadable.includes("weekDigestArchive")) extras.weekDigestArchive = undefined;
  if (unreadable.includes("shoppingTripArchive")) extras.shoppingTripArchive = undefined;
  return { extras, problems };
}

/** One sentence naming what an export left out. */
export function backupExportProblemText(problem: BackupExportProblem): string {
  return damagedDataText(problem, "file");
}

export function backupExtrasFromLocal(local: LocalBackupState): BackupExtras {
  return {
    focusHistory: local.focusHistory,
    savedSearches: local.savedSearches,
    itemHistory: local.itemHistory,
    reminderHistory: local.reminderHistory,
    restockState: local.restockState,
    shoppingState: local.shoppingState,
    shoppingExtras: local.shoppingExtras,
    reviewMoveLog: local.reviewMoveLog,
    focusGoalMinutes: local.focusGoalMinutes,
    heatmapRange: local.heatmapRange,
    calendarReminderMinutes: local.calendarReminderMinutes,
    weekPlan: local.weekPlan,
    shoppingOrder: local.shoppingOrder,
    weekDigestArchive: local.weekDigestArchive,
    shoppingTripArchive: local.shoppingTripArchive,
  };
}

type SectionDecision<T> = { value: T; status: RestoreStatus };

function decideSection<T>(
  backupValue: T | null,
  localValue: T,
  choice: RestoreChoice | undefined,
  normalize: (value: T) => T = (value) => value,
  merge?: (local: T, backup: T) => T,
): SectionDecision<T> {
  if (backupValue === null) return { value: localValue, status: "absent" };
  if (choice === "keep") return { value: localValue, status: "kept" };
  if (choice === "merge" && merge) return { value: merge(localValue, backupValue), status: "merged" };
  return { value: normalize(backupValue), status: "replaced" };
}

/**
 * Resolves every backup section using its Replace, Merge, or Keep choice. Sections
 * missing from an older file always keep their local copy. Only sections
 * replaced or merged from the file produce storage writes.
 */
export function resolveBackupRestore(
  parsed: ParsedBackup,
  local: LocalBackupState,
  choices: RestoreChoices = {},
): BackupRestorePlan {
  const focus = decideSection(parsed.focusHistory, local.focusHistory, choices.focusHistory);
  const searches = decideSection(parsed.savedSearches, local.savedSearches, choices.savedSearches);
  const reminder = decideSection(
    parsed.reminderHistory,
    local.reminderHistory,
    choices.reminderHistory,
  );
  const review = decideSection(
    parsed.reviewMoveLog,
    local.reviewMoveLog,
    choices.reviewMoveLog,
    normalizeReviewMoveLog,
  );
  const goal = decideSection(
    parsed.focusGoalMinutes,
    local.focusGoalMinutes,
    choices.focusGoalMinutes,
    normalizeFocusGoal,
  );
  const heatmap = decideSection(
    parsed.heatmapRange,
    local.heatmapRange,
    choices.heatmapRange,
    normalizeFocusHeatmapRange,
  );
  const calendar = decideSection(
    parsed.calendarReminderMinutes,
    local.calendarReminderMinutes,
    choices.calendarReminderMinutes,
    normalizeReminderMinutes,
  );
  const extras = decideSection(
    parsed.shoppingExtras,
    local.shoppingExtras,
    choices.shoppingExtras,
    normalizeShoppingExtras,
  );
  const weekPlan = decideSection(
    parsed.weekPlan,
    local.weekPlan,
    choices.weekPlan,
    normalizePantryWeekPlan,
  );
  const shoppingOrder = decideSection(
    parsed.shoppingOrder,
    local.shoppingOrder,
    choices.shoppingOrder,
    normalizeShoppingOrder,
  );

  const digestArchive = decideSection(
    parsed.weekDigestArchive ?? null,
    local.weekDigestArchive ?? emptyWeekDigestArchive(),
    choices.weekDigestArchive,
    normalizeWeekDigestArchive,
    (device, backup) => mergeWeekDigestArchives(device, backup).archive,
  );

  const tripArchive = decideSection(
    parsed.shoppingTripArchive ?? null,
    local.shoppingTripArchive ?? emptyShoppingTripArchive(),
    choices.shoppingTripArchive,
    normalizeShoppingTripArchive,
    (device, backup) => mergeShoppingTripArchives(device, backup).archive,
  );

  const pantryChoices: PantrySectionChoices = {
    itemHistory: choices.itemHistory,
    restockState: choices.restockState,
    shoppingState: choices.shoppingState,
    shoppingExtras: choices.shoppingExtras,
  };
  const pantry = resolvePantryBackupSections(
    parsed,
    {
      itemHistory: local.itemHistory,
      restockState: local.restockState,
      shoppingState: local.shoppingState,
      shoppingExtras: local.shoppingExtras,
    },
    pantryChoices,
  );

  const sections: LocalBackupState = {
    focusHistory: focus.value,
    savedSearches: searches.value,
    itemHistory: pantry.sections.itemHistory,
    reminderHistory: reminder.value,
    restockState: pantry.sections.restockState,
    shoppingState: pantry.sections.shoppingState,
    shoppingExtras: extras.value,
    reviewMoveLog: review.value,
    focusGoalMinutes: goal.value,
    heatmapRange: heatmap.value,
    calendarReminderMinutes: calendar.value,
    weekPlan: weekPlan.value,
    shoppingOrder: shoppingOrder.value,
    weekDigestArchive: digestArchive.value,
    shoppingTripArchive: tripArchive.value,
  };

  const statuses: Record<BackupSectionId, RestoreStatus> = {
    focusHistory: focus.status,
    savedSearches: searches.status,
    itemHistory: pantry.statuses.itemHistory,
    reminderHistory: reminder.status,
    restockState: pantry.statuses.restockState,
    shoppingState: pantry.statuses.shoppingState,
    shoppingExtras: extras.status,
    reviewMoveLog: review.status,
    focusGoalMinutes: goal.status,
    heatmapRange: heatmap.status,
    calendarReminderMinutes: calendar.status,
    weekPlan: weekPlan.status,
    shoppingOrder: shoppingOrder.status,
    weekDigestArchive: digestArchive.status,
    shoppingTripArchive: tripArchive.status,
  };

  const replaced = BACKUP_SECTION_IDS.filter((id) => statuses[id] === "replaced");
  const merged = BACKUP_SECTION_IDS.filter((id) => statuses[id] === "merged");
  const kept = BACKUP_SECTION_IDS.filter((id) => statuses[id] === "kept");
  const absent = BACKUP_SECTION_IDS.filter((id) => statuses[id] === "absent");

  const storageWrites: BackupStorageWrite[] = [];
  for (const id of BACKUP_SECTION_IDS) {
    if (statuses[id] !== "replaced" && statuses[id] !== "merged") continue;
    const write = backupStorageWriteForSection(id, sections);
    if (write) storageWrites.push(write);
  }

  return { sections, statuses, replaced, merged, kept, absent, storageWrites };
}

/** Storage write for the five sections stored outside AppProvider state. */
export function backupStorageWriteForSection(
  id: BackupSectionId,
  sections: LocalBackupState,
): BackupStorageWrite | null {
  switch (id) {
    case "weekDigestArchive":
      return { key: WEEK_DIGEST_ARCHIVE_STORAGE_KEY, value: serializeWeekDigestArchive(sections.weekDigestArchive ?? emptyWeekDigestArchive()) };
    case "shoppingTripArchive":
      return { key: SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, value: serializeShoppingTripArchive(sections.shoppingTripArchive ?? emptyShoppingTripArchive()) };
    case "focusHistory":
      return { key: FOCUS_LOG_STORAGE_KEY, value: serializeFocusLog(sections.focusHistory) };
    case "savedSearches":
      return { key: SAVED_SEARCHES_STORAGE_KEY, value: serializeSavedSearches(sections.savedSearches) };
    case "focusGoalMinutes":
      return { key: FOCUS_GOAL_STORAGE_KEY, value: serializeFocusGoal(sections.focusGoalMinutes) };
    case "heatmapRange":
      return { key: FOCUS_HEATMAP_STORAGE_KEY, value: serializeFocusHeatmapRange(sections.heatmapRange) };
    case "calendarReminderMinutes":
      return {
        key: CALENDAR_STORAGE_KEY,
        value: serializeCalendarSettings({
          version: 1,
          reminderMinutes: sections.calendarReminderMinutes,
        }),
      };
    default:
      return null;
  }
}

function quantityLabel(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/** Labels and counts for every section shown in the restore dialog. */
export function backupSectionSummaries(parsed: ParsedBackup): BackupSectionSummary[] {
  const restockHiddenCount =
    parsed.restockState === null ? 0 : Object.keys(parsed.restockState.hiddenUntil).length;
  const restockTotalCount =
    parsed.restockState === null
      ? null
      : parsed.restockState.purchases.length + restockHiddenCount;
  const weekPlan = parsed.weekPlan;
  const weekPlanDays = weekPlan === null ? 0 : Object.keys(weekPlan.days).length;
  const nextWeekRows =
    weekPlan === null
      ? 0
      : weekPlanRowCount(weekPlan) -
        Object.values(weekPlan.days).reduce((total, ids) => total + ids.length, 0);
  const shoppingOrder = parsed.shoppingOrder;
  const orderAssignments =
    shoppingOrder === null ? 0 : Object.keys(shoppingOrder.assignments).length;
  const orderRowSections =
    shoppingOrder === null ? 0 : Object.keys(shoppingOrder.rowOrder ?? {}).length;
  const orderCount =
    shoppingOrder === null
      ? null
      : (shoppingOrder.enabled ? 1 : 0) + orderAssignments + orderRowSections;
  const entry = (
    id: BackupSectionId,
    label: string,
    count: number | null,
    singular: string,
    plural: string,
    detail: string | null = null,
  ): BackupSectionSummary => ({
    id,
    label,
    count,
    countLabel: count === null ? "Not in this file" : quantityLabel(count, singular, plural),
    detail,
  });

  return [
    entry(
      "focusHistory",
      BACKUP_SECTION_LABELS.focusHistory,
      parsed.focusHistory === null ? null : parsed.focusHistory.length,
      "session",
      "sessions",
    ),
    entry(
      "savedSearches",
      BACKUP_SECTION_LABELS.savedSearches,
      parsed.savedSearches === null ? null : parsed.savedSearches.length,
      "search",
      "searches",
    ),
    entry(
      "itemHistory",
      BACKUP_SECTION_LABELS.itemHistory,
      parsed.itemHistory === null ? null : parsed.itemHistory.length,
      "entry",
      "entries",
    ),
    entry(
      "reminderHistory",
      BACKUP_SECTION_LABELS.reminderHistory,
      parsed.reminderHistory === null ? null : parsed.reminderHistory.length,
      "entry",
      "entries",
    ),
    {
      id: "restockState",
      label: BACKUP_SECTION_LABELS.restockState,
      count: restockTotalCount,
      countLabel:
        restockTotalCount === null ? "Not in this file" : quantityLabel(restockTotalCount, "card", "cards"),
      detail:
        parsed.restockState === null
          ? null
          : `${parsed.restockState.purchases.length} bought restock ${parsed.restockState.purchases.length === 1 ? "row" : "rows"}${
              restockHiddenCount > 0 ? ` · ${restockHiddenCount} hidden` : ""
            }`,
    },
    entry(
      "shoppingState",
      BACKUP_SECTION_LABELS.shoppingState,
      parsed.shoppingState === null ? null : Object.keys(parsed.shoppingState.rows).length,
      "mark",
      "marks",
    ),
    entry(
      "shoppingExtras",
      BACKUP_SECTION_LABELS.shoppingExtras,
      parsed.shoppingExtras === null ? null : parsed.shoppingExtras.extras.length,
      "extra",
      "extras",
    ),
    entry(
      "reviewMoveLog",
      BACKUP_SECTION_LABELS.reviewMoveLog,
      parsed.reviewMoveLog === null ? null : parsed.reviewMoveLog.length,
      "move",
      "moves",
    ),
    {
      id: "focusGoalMinutes",
      label: BACKUP_SECTION_LABELS.focusGoalMinutes,
      count: parsed.focusGoalMinutes === null ? null : 1,
      countLabel: parsed.focusGoalMinutes === null ? "Not in this file" : "1 goal",
      detail:
        parsed.focusGoalMinutes === null
          ? null
          : `${parsed.focusGoalMinutes} min a day`,
    },
    {
      id: "heatmapRange",
      label: BACKUP_SECTION_LABELS.heatmapRange,
      count: parsed.heatmapRange === null ? null : 1,
      countLabel: parsed.heatmapRange === null ? "Not in this file" : "1 range",
      detail: parsed.heatmapRange === null ? null : `${parsed.heatmapRange} days`,
    },
    entry(
      "calendarReminderMinutes",
      BACKUP_SECTION_LABELS.calendarReminderMinutes,
      parsed.calendarReminderMinutes === null ? null : 1,
      "setting",
      "settings",
      parsed.calendarReminderMinutes === null
        ? null
        : REMINDER_LABELS[parsed.calendarReminderMinutes] ?? "No reminder",
    ),
    entry(
      "weekPlan",
      BACKUP_SECTION_LABELS.weekPlan,
      weekPlan === null ? null : weekPlanRowCount(weekPlan),
      "row",
      "rows",
      weekPlan === null
        ? null
        : `${weekPlanDays} planned ${weekPlanDays === 1 ? "day" : "days"}${weekPlan.nextWeek ? ` · next week copied (${nextWeekRows} ${nextWeekRows === 1 ? "row" : "rows"})` : ""}`,
    ),
    entry(
      "shoppingTripArchive",
      BACKUP_SECTION_LABELS.shoppingTripArchive,
      parsed.shoppingTripArchive == null ? null : parsed.shoppingTripArchive.entries.length,
      "trip",
      "trips",
    ),
    entry(
      "weekDigestArchive",
      BACKUP_SECTION_LABELS.weekDigestArchive,
      parsed.weekDigestArchive == null ? null : parsed.weekDigestArchive.entries.length,
      "digest",
      "digests",
    ),
    entry(
      "shoppingOrder",
      BACKUP_SECTION_LABELS.shoppingOrder,
      orderCount,
      "change",
      "changes",
      shoppingOrder === null
        ? null
        : `${shoppingOrder.enabled ? "Sections on" : "Sections off"} · ${orderAssignments} item ${orderAssignments === 1 ? "section" : "sections"}${
            orderRowSections > 0
              ? ` · ${orderRowSections} row ${orderRowSections === 1 ? "order" : "orders"}`
              : ""
          }`,
    ),
  ];
}

