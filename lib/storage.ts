import { z } from "zod";
import { CATEGORIES, ITEM_SOURCES, ITEM_STATUSES, REPEAT_CYCLES, type Item } from "./types";
import { fromDateInputValue, normalizeDueTime, weekKey } from "./dates";
import { focusLogEntrySchema, parseFocusLog, type FocusLogEntry } from "./focus-log";
import { parseSavedSearches, savedSearchSchema, type SavedSearch } from "./saved-searches";
import {
  itemHistoryEntriesSchema,
  normalizeItemHistory,
  resolveImportedItemHistory,
  type ItemHistoryEntry,
} from "./item-history";
import {
  parseReminderHistory,
  reminderHistoryEntriesSchema,
  type ReminderHistoryEntry,
} from "./reminder-history";
import {
  normalizeRestockState,
  restockStateBackupSchema,
  type RestockState,
} from "./pantry";
import {
  normalizeShoppingState,
  shoppingStateBackupSchema,
  type ShoppingState,
} from "./shopping";
import {
  normalizeShoppingExtras,
  shoppingExtrasBackupSchema,
  type ShoppingExtrasState,
} from "./shopping-extras";
import {
  DEFAULT_FOCUS_GOAL_MINS,
  focusGoalBackupSchema,
  normalizeFocusGoal,
} from "./focus-goal";
import {
  DEFAULT_FOCUS_HEATMAP_RANGE,
  focusHeatmapRangeBackupSchema,
  normalizeFocusHeatmapRange,
  type FocusHeatmapRange,
} from "./focus-heatmap";
import { normalizeReminderMinutes, type ReminderOffset } from "./ics";
import { calendarReminderBackupSchema } from "./ics-settings";
import {
  normalizeReviewMoveLog,
  reviewMoveLogEntriesSchema,
  type ReviewMoveLogEntry,
} from "./review-log";
import {
  emptyPantryWeekPlan,
  normalizePantryWeekPlan,
  pantryWeekPlanBackupSchema,
  type PantryWeekPlan,
} from "./pantry-week-plan";
import {
  emptyShoppingOrder,
  normalizeShoppingOrder,
  shoppingOrderBackupSchema,
  type ShoppingOrderState,
} from "./shopping-order";

import { normalizeWeekDigestArchive, type WeekDigestArchive } from "./week-digest-archive";
import { SHOPPING_TRIP_ARCHIVE_LIMIT, normalizeShoppingTripArchive, type ShoppingTripArchive } from "./shopping-trip-archive";

export const STORAGE_KEY = "daystack:v1";
export const STORAGE_VERSION = 1;
export const BACKUP_VERSION = 6;
export const BACKUP_MAX_BYTES = 5_000_000;
/** A file with a password is about a third larger than the backup inside it. */
export const BACKUP_FILE_MAX_BYTES = Math.ceil(BACKUP_MAX_BYTES * 1.4);

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const localDateKey = z.string().refine((value) => fromDateInputValue(value) !== null, {
  message: "Invalid date key",
});

export const itemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: z.enum(CATEGORIES),
  nextAction: z.string(),
  dueAt: isoString.nullable(),
  dueTime: z
    .string()
    .nullable()
    .optional()
    .transform((value) => (value == null ? value : normalizeDueTime(value))),
  expiresAt: isoString.nullable(),
  amount: z.number().finite().nullable(),
  effortMins: z.number().finite(),
  locationHint: z.string().nullable(),
  repeatCycle: z.enum(REPEAT_CYCLES),
  repeatPaused: z.boolean().optional(),
  repeatPausedBy: z.string().max(80).nullable().optional(),
  repeatPausedUntil: localDateKey.nullable().optional(),
  quantity: z.number().finite(),
  status: z.enum(ITEM_STATUSES),
  source: z.enum(ITEM_SOURCES),
  confidence: z.number().finite(),
  createdAt: isoString,
  completedAt: isoString.nullable().optional(),
  lastDoneAt: isoString.nullable().optional(),
  snoozedUntil: isoString.nullable().optional(),
  unit: z.string().nullable().optional(),
  lowStockThreshold: z.number().finite().nullable().optional(),
  estimatedValue: z.number().finite().nullable().optional(),
  firstStepOf: z.string().nullable().optional(),
});

export interface ResetState {
  weekKey: string;
  done: string[];
}

export interface PersistedState {
  items: Item[];
  reset: ResetState;
}

const uniqueItems = z
  .array(itemSchema)
  .max(1000)
  .refine((items) => new Set(items.map((item) => item.id)).size === items.length, {
    message: "Duplicate item ids",
  });

const resetSchema = z.object({
  weekKey: z.string(),
  done: z.array(z.string()),
});

const persistedFields = {
  items: uniqueItems,
  reset: resetSchema.optional(),
};

const persistedSchema = z.object({
  version: z.literal(STORAGE_VERSION),
  exportedAt: isoString.optional(),
  ...persistedFields,
});

const backupSchema = z
  .object({
    version: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(BACKUP_VERSION),
    ]),
    exportedAt: isoString.optional(),
    ...persistedFields,
    focusHistory: z.array(focusLogEntrySchema).optional(),
    savedSearches: z.array(savedSearchSchema).optional(),
    itemHistory: itemHistoryEntriesSchema.optional(),
    reminderHistory: reminderHistoryEntriesSchema.optional(),
    restockState: restockStateBackupSchema.optional(),
    shoppingState: shoppingStateBackupSchema.optional(),
    shoppingExtras: shoppingExtrasBackupSchema.optional(),
    reviewMoveLog: reviewMoveLogEntriesSchema.optional(),
    focusGoalMinutes: focusGoalBackupSchema.optional(),
    heatmapRange: focusHeatmapRangeBackupSchema.optional(),
    calendarReminderMinutes: calendarReminderBackupSchema.optional(),
    weekPlan: pantryWeekPlanBackupSchema.optional(),
    shoppingOrder: shoppingOrderBackupSchema.optional(),
    /** Sections the export could not read. Their values are placeholders, not data. */
    unreadableSections: z.array(z.string().max(60)).max(40).optional(),
    shoppingTripArchive: z.unknown().optional().refine((value) => {
      if (value === undefined) return true;
      if (!value || typeof value !== "object") return false;
      const archive = value as { version?: unknown; entries?: unknown };
      return archive.version === 1 && Array.isArray(archive.entries) && archive.entries.length <= SHOPPING_TRIP_ARCHIVE_LIMIT &&
        normalizeShoppingTripArchive(value).entries.length === archive.entries.length;
    }, { message: "Invalid shopping trip archive" }),
    weekDigestArchive: z.unknown().optional().refine((value) => {
      if (value === undefined) return true;
      if (!value || typeof value !== "object") return false;
      const archive = value as { version?: unknown; entries?: unknown };
      return archive.version === 1 && Array.isArray(archive.entries) && archive.entries.length <= 4 &&
        normalizeWeekDigestArchive(value).entries.length === archive.entries.length;
    }, { message: "Invalid saved digest archive" }),
  })
  .superRefine((data, ctx) => {
    if (data.version >= 3 && data.itemHistory === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Version 3 and newer backups need item history",
        path: ["itemHistory"],
      });
    }
    if (data.version >= 4) {
      if (data.focusHistory === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 4 backups need focus history",
          path: ["focusHistory"],
        });
      }
      if (data.savedSearches === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 4 backups need saved searches",
          path: ["savedSearches"],
        });
      }
      if (data.reminderHistory === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 4 backups need reminder history",
          path: ["reminderHistory"],
        });
      }
      if (data.restockState === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 4 backups need restock cards",
          path: ["restockState"],
        });
      }
      if (data.shoppingState === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 4 backups need shopping row marks",
          path: ["shoppingState"],
        });
      }
    }
    if (data.version >= 5) {
      if (data.reviewMoveLog === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 5 backups need the review move log",
          path: ["reviewMoveLog"],
        });
      }
      if (data.focusGoalMinutes === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 5 backups need the focus goal",
          path: ["focusGoalMinutes"],
        });
      }
      if (data.heatmapRange === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 5 backups need the heatmap range",
          path: ["heatmapRange"],
        });
      }
      if (data.calendarReminderMinutes === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 5 backups need the calendar reminder setting",
          path: ["calendarReminderMinutes"],
        });
      }
    }
    if (data.version >= 6) {
      if (data.weekPlan === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 6 backups need the week plan",
          path: ["weekPlan"],
        });
      }
      if (data.shoppingOrder === undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Version 6 backups need the shop order",
          path: ["shoppingOrder"],
        });
      }
    }
  });

export function emptyReset(now: Date = new Date()): ResetState {
  return { weekKey: weekKey(now), done: [] };
}

function normalizeReset(reset: ResetState | undefined, now: Date): ResetState {
  return reset && reset.weekKey === weekKey(now) ? reset : emptyReset(now);
}

export function parsePersisted(raw: string | null, now: Date = new Date()): PersistedState | null {
  if (!raw) return null;
  try {
    const json: unknown = JSON.parse(raw);
    const parsed = persistedSchema.safeParse(json);
    if (!parsed.success) return null;
    return {
      items: parsed.data.items as Item[],
      reset: normalizeReset(parsed.data.reset, now),
    };
  } catch {
    return null;
  }
}

export function serializePersisted(state: PersistedState): string {
  return JSON.stringify({ version: STORAGE_VERSION, items: state.items, reset: state.reset });
}

export interface BackupExtras {
  focusHistory?: FocusLogEntry[];
  savedSearches?: SavedSearch[];
  itemHistory?: ItemHistoryEntry[];
  reminderHistory?: ReminderHistoryEntry[];
  restockState?: RestockState;
  shoppingState?: ShoppingState;
  shoppingExtras?: ShoppingExtrasState;
  reviewMoveLog?: ReviewMoveLogEntry[];
  focusGoalMinutes?: number;
  heatmapRange?: FocusHeatmapRange;
  calendarReminderMinutes?: ReminderOffset;
  weekPlan?: PantryWeekPlan;
  shoppingOrder?: ShoppingOrderState;
  weekDigestArchive?: WeekDigestArchive;
  shoppingTripArchive?: ShoppingTripArchive;
  /** Sections that could not be read, so a restore keeps the copy on the device. */
  unreadableSections?: string[];
  /** A random mark that tells this device's files from another device's in a shared folder. */
  device?: string | null;
  /** The name the person gave this device. */
  deviceName?: string;
  /** Marks of deleted cards, so a restore does not forget them. */
  deletedCards?: string[];
}

export interface ParsedBackup extends PersistedState {
  version: 1 | 2 | 3 | 4 | 5 | typeof BACKUP_VERSION;
  /** null when the backup file predates focus history, so local history stays untouched. */
  focusHistory: FocusLogEntry[] | null;
  /** null when the backup file predates saved searches, so local searches stay untouched. */
  savedSearches: SavedSearch[] | null;
  /** null when the backup file predates item history, so local history stays untouched. */
  itemHistory: ItemHistoryEntry[] | null;
  /** null when the backup file predates reminder history, so local history stays untouched. */
  reminderHistory: ReminderHistoryEntry[] | null;
  /** null when the backup file predates restock cards, so local cards stay untouched. */
  restockState: RestockState | null;
  /** null when the backup file predates shopping row marks, so local marks stay untouched. */
  shoppingState: ShoppingState | null;
  /** null when the backup file predates manual shopping extras, so local extras stay untouched. */
  shoppingExtras: ShoppingExtrasState | null;
  /** null when the backup file predates the review move log, so the local log stays untouched. */
  reviewMoveLog: ReviewMoveLogEntry[] | null;
  /** null when the backup file predates the focus goal, so the local goal stays untouched. */
  focusGoalMinutes: number | null;
  /** null when the backup file predates the heatmap range, so the local range stays untouched. */
  heatmapRange: FocusHeatmapRange | null;
  /** null when the backup file predates the calendar reminder, so the local setting stays untouched. */
  calendarReminderMinutes: ReminderOffset | null;
  /** null when the backup file predates the week plan, so the local plan stays untouched. */
  weekPlan: PantryWeekPlan | null;
  /** null when the backup file predates the shop order, so the local order stays untouched. */
  shoppingOrder: ShoppingOrderState | null;
  /** null when an older file did not include saved digests. */
  weekDigestArchive: WeekDigestArchive | null;
  /** null when an older file did not include shopping trips. */
  shoppingTripArchive: ShoppingTripArchive | null;
}

/** Human-readable JSON file for manual backup, version 6 with all saved sections. */
export function serializeBackup(
  state: PersistedState,
  now: Date = new Date(),
  extras: BackupExtras = {},
): string {
  return JSON.stringify(
    {
      version: BACKUP_VERSION,
      exportedAt: now.toISOString(),
      ...(extras.device ? { device: extras.device, ...(extras.deviceName ? { deviceName: extras.deviceName } : {}) } : {}),
      // Near the top, so a file that is cut off later still says which sections are placeholders.
      ...(extras.unreadableSections?.length ? { unreadableSections: extras.unreadableSections } : {}),
      items: state.items,
      reset: state.reset,
      focusHistory: extras.focusHistory ?? [],
      savedSearches: extras.savedSearches ?? [],
      itemHistory: normalizeItemHistory(extras.itemHistory ?? []),
      reminderHistory: parseReminderHistory(
        JSON.stringify({ version: 1, entries: extras.reminderHistory ?? [] }),
      ),
      restockState: normalizeRestockState(extras.restockState ?? { hiddenUntil: {}, purchases: [] }),
      shoppingState: normalizeShoppingState(extras.shoppingState ?? { rows: {} }),
      shoppingExtras: normalizeShoppingExtras(extras.shoppingExtras ?? { extras: [] }),
      reviewMoveLog: normalizeReviewMoveLog(extras.reviewMoveLog ?? []),
      focusGoalMinutes: normalizeFocusGoal(extras.focusGoalMinutes ?? DEFAULT_FOCUS_GOAL_MINS),
      heatmapRange: normalizeFocusHeatmapRange(
        extras.heatmapRange ?? DEFAULT_FOCUS_HEATMAP_RANGE,
      ),
      calendarReminderMinutes: normalizeReminderMinutes(extras.calendarReminderMinutes ?? 0),
      weekPlan: normalizePantryWeekPlan(extras.weekPlan ?? emptyPantryWeekPlan()),
      shoppingOrder: normalizeShoppingOrder(extras.shoppingOrder ?? emptyShoppingOrder()),
      ...(extras.weekDigestArchive !== undefined ? { weekDigestArchive: normalizeWeekDigestArchive(extras.weekDigestArchive) } : {}),
      ...(extras.shoppingTripArchive !== undefined ? { shoppingTripArchive: normalizeShoppingTripArchive(extras.shoppingTripArchive) } : {}),
      ...(extras.deletedCards?.length ? { deletedCards: extras.deletedCards } : {}),
    },
    null,
    2,
  );
}

/** Restores backup version 6 and still accepts older version 1 to 5 files. */
export function parseBackup(raw: string | null, now: Date = new Date()): ParsedBackup | null {
  if (!raw) return null;
  try {
    const parsed = backupSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    const data = parsed.data;
    const focusHistory =
      data.focusHistory === undefined
        ? null
        : parseFocusLog(JSON.stringify({ version: 1, entries: data.focusHistory }));
    const savedSearches =
      data.savedSearches === undefined
        ? null
        : parseSavedSearches(JSON.stringify({ version: 1, searches: data.savedSearches }));
    const itemHistory =
      data.itemHistory === undefined
        ? null
        : normalizeItemHistory(data.itemHistory as ItemHistoryEntry[]);
    const reminderHistory =
      data.reminderHistory === undefined
        ? null
        : parseReminderHistory(JSON.stringify({ version: 1, entries: data.reminderHistory }));
    const restockState =
      data.restockState === undefined
        ? null
        : normalizeRestockState(data.restockState as RestockState);
    const shoppingState =
      data.shoppingState === undefined
        ? null
        : normalizeShoppingState(data.shoppingState as ShoppingState);
    const shoppingExtras =
      data.shoppingExtras === undefined
        ? null
        : normalizeShoppingExtras(data.shoppingExtras as ShoppingExtrasState);
    const reviewMoveLog =
      data.reviewMoveLog === undefined
        ? null
        : normalizeReviewMoveLog(data.reviewMoveLog as ReviewMoveLogEntry[]);
    const focusGoalMinutes =
      data.focusGoalMinutes === undefined ? null : normalizeFocusGoal(data.focusGoalMinutes);
    const heatmapRange =
      data.heatmapRange === undefined ? null : normalizeFocusHeatmapRange(data.heatmapRange);
    const calendarReminderMinutes =
      data.calendarReminderMinutes === undefined
        ? null
        : normalizeReminderMinutes(data.calendarReminderMinutes);
    const weekPlan =
      data.weekPlan === undefined ? null : normalizePantryWeekPlan(data.weekPlan);
    const shoppingOrder =
      data.shoppingOrder === undefined
        ? null
        : normalizeShoppingOrder(data.shoppingOrder as unknown as ShoppingOrderState);
    const sections: Omit<ParsedBackup, "version" | "items" | "reset"> = {
      focusHistory,
      savedSearches,
      itemHistory,
      reminderHistory,
      restockState,
      shoppingState,
      shoppingExtras,
      reviewMoveLog,
      focusGoalMinutes,
      heatmapRange,
      calendarReminderMinutes,
      weekPlan,
      shoppingOrder,
      weekDigestArchive: data.weekDigestArchive === undefined ? null : normalizeWeekDigestArchive(data.weekDigestArchive),
      shoppingTripArchive: data.shoppingTripArchive === undefined ? null : normalizeShoppingTripArchive(data.shoppingTripArchive),
    };
    for (const id of data.unreadableSections ?? []) {
      if (Object.hasOwn(sections, id)) sections[id as keyof typeof sections] = null;
    }
    return {
      version: data.version,
      items: data.items as Item[],
      reset: normalizeReset(data.reset, now),
      ...sections,
    };
  } catch {
    return null;
  }
}

export const MAX_SAVED_CARDS = 1000;

/** One saved card, or null when it cannot be read. */
export function parsePersistedItem(row: unknown): Item | null {
  const parsed = itemSchema.safeParse(row);
  return parsed.success ? (parsed.data as Item) : null;
}

/**
 * Every readable card from saved data that does not load as a whole. `missing`
 * is null when nothing could be read.
 */
export function recoverPersisted(raw: string | null, now: Date = new Date()): { state: PersistedState; missing: number | null } {
  const nothing = { state: { items: [], reset: emptyReset(now) }, missing: null };
  try {
    const value = JSON.parse(raw ?? "") as { version?: unknown; items?: unknown; reset?: unknown } | null;
    if (value?.version !== STORAGE_VERSION || !Array.isArray(value.items)) return nothing;
    const byId = new Map<string, Item>();
    for (const row of value.items) {
      const item = parsePersistedItem(row);
      if (item && !byId.has(item.id) && byId.size < MAX_SAVED_CARDS) byId.set(item.id, item);
    }
    const reset = resetSchema.safeParse(value.reset);
    return {
      state: { items: [...byId.values()], reset: normalizeReset(reset.success ? reset.data : undefined, now) },
      missing: value.items.length - byId.size,
    };
  } catch {
    return nothing;
  }
}

export interface LocalPantryBackupState {
  itemHistory: ItemHistoryEntry[];
  reminderHistory: ReminderHistoryEntry[];
  restockState: RestockState;
  shoppingState: ShoppingState;
  shoppingExtras: ShoppingExtrasState;
}

/**
 * Chooses Pantry sections after an import. Version 4 files replace every section;
 * version 1 to 3 files keep the local copy of any section they do not have.
 */
export function resolveImportedPantryState(
  parsed: ParsedBackup,
  local: LocalPantryBackupState,
): LocalPantryBackupState {
  return {
    itemHistory: resolveImportedItemHistory(parsed.itemHistory, local.itemHistory),
    reminderHistory: parsed.reminderHistory ?? local.reminderHistory,
    restockState: parsed.restockState ?? local.restockState,
    shoppingState: parsed.shoppingState ?? local.shoppingState,
    shoppingExtras: parsed.shoppingExtras ?? local.shoppingExtras,
  };
}

export function backupFilename(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `daystack-backup-${year}-${month}-${day}.json`;
}
