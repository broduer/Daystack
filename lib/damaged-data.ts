import type { BackupSectionId } from "./backup-restore";
import { FOCUS_GOAL_STORAGE_KEY } from "./focus-goal";
import { FOCUS_HEATMAP_RANGES, FOCUS_HEATMAP_STORAGE_KEY } from "./focus-heatmap";
import { FOCUS_LOG_STORAGE_KEY, parseFocusLog } from "./focus-log";
import { CALENDAR_STORAGE_KEY } from "./ics-settings";
import { ITEM_HISTORY_STORAGE_KEY, parseItemHistory } from "./item-history";
import { RESTOCK_STATE_STORAGE_KEY, restockStateBackupSchema } from "./pantry";
import { PANTRY_WEEK_PLAN_STORAGE_KEY, pantryWeekPlanBackupSchema } from "./pantry-week-plan";
import { REMINDER_HISTORY_STORAGE_KEY, parseReminderHistory } from "./reminder-history";
import { REVIEW_MOVE_LOG_STORAGE_KEY, parseReviewMoveLog } from "./review-log";
import { SAVED_SEARCHES_STORAGE_KEY, parseSavedSearches } from "./saved-searches";
import { SHOPPING_STATE_STORAGE_KEY, shoppingStateBackupSchema } from "./shopping";
import { SHOPPING_EXTRAS_STORAGE_KEY, parseShoppingExtras } from "./shopping-extras";
import { SHOPPING_ORDER_STORAGE_KEY } from "./shopping-order";
import { SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, parseShoppingTripArchive } from "./shopping-trip-archive";
import { STORAGE_KEY, parsePersisted, recoverPersisted, serializePersisted } from "./storage";
import { WEEK_DIGEST_ARCHIVE_STORAGE_KEY, parseWeekDigestArchive } from "./week-digest-archive";

/** The original card data, kept when some of it could not be read on load. */
export const DAMAGED_CARDS_STORAGE_KEY = "daystack:damaged-cards:v1";

export type DamagedSectionId = BackupSectionId | "cards";

/** Where a section's original text is kept once its readable rows are in use. */
export function damagedOriginalKey(id: BackupSectionId): string {
  return `daystack:damaged-original:${id}:v1`;
}

export interface StorageWrite {
  key: string;
  value: string | null;
}

export interface DamagedSection {
  id: DamagedSectionId;
  /** The key that holds the damaged text. */
  key: string;
  /** The key the app loads this section from. */
  sectionKey: string;
  /** True when the app already uses the readable rows and `raw` is a kept copy. */
  stashed: boolean;
  /** The saved text exactly as it is, or null when the browser refused to read it. */
  raw: string | null;
  readable: number;
  /** Unreadable rows, or null when nothing in the section could be read. */
  missing: number | null;
  /** What the section becomes with only its readable rows; null removes it. */
  repaired: string | null;
  /** Writes that repair the section. */
  repairWrites: StorageWrite[];
}

type Read = (key: string) => string | null;

export interface ListSpec {
  id: BackupSectionId;
  key: string;
  field: string;
  /** Older files saved a plain list. */
  bareList?: boolean;
  /** True when the app skips bad rows itself, so every row needs its own check. */
  skipsBadRows?: boolean;
  count: (raw: string) => number;
}

export const LIST_SPECS: readonly ListSpec[] = [
  { id: "focusHistory", key: FOCUS_LOG_STORAGE_KEY, field: "entries", bareList: true, count: (raw) => parseFocusLog(raw).length },
  { id: "savedSearches", key: SAVED_SEARCHES_STORAGE_KEY, field: "searches", bareList: true, count: (raw) => parseSavedSearches(raw).length },
  { id: "itemHistory", key: ITEM_HISTORY_STORAGE_KEY, field: "entries", count: (raw) => parseItemHistory(raw).length },
  { id: "reminderHistory", key: REMINDER_HISTORY_STORAGE_KEY, field: "entries", count: (raw) => parseReminderHistory(raw).length },
  { id: "reviewMoveLog", key: REVIEW_MOVE_LOG_STORAGE_KEY, field: "entries", count: (raw) => parseReviewMoveLog(raw).length },
  { id: "shoppingExtras", key: SHOPPING_EXTRAS_STORAGE_KEY, field: "extras", count: (raw) => parseShoppingExtras(raw).extras.length },
  { id: "shoppingTripArchive", key: SHOPPING_TRIP_ARCHIVE_STORAGE_KEY, field: "entries", skipsBadRows: true, count: (raw) => parseShoppingTripArchive(raw).entries.length },
  { id: "weekDigestArchive", key: WEEK_DIGEST_ARCHIVE_STORAGE_KEY, field: "entries", skipsBadRows: true, count: (raw) => parseWeekDigestArchive(raw).entries.length },
];

interface ObjectSpec {
  id: BackupSectionId;
  key: string;
  readable: (value: Record<string, unknown>) => boolean;
}

// These checks match what each section accepts on load.
const OBJECT_SPECS: readonly ObjectSpec[] = [
  { id: "restockState", key: RESTOCK_STATE_STORAGE_KEY, readable: (value) => value.version === 1 && restockStateBackupSchema.safeParse(value).success },
  { id: "shoppingState", key: SHOPPING_STATE_STORAGE_KEY, readable: (value) => value.version === 1 && shoppingStateBackupSchema.safeParse(value).success },
  { id: "weekPlan", key: PANTRY_WEEK_PLAN_STORAGE_KEY, readable: (value) => pantryWeekPlanBackupSchema.safeParse(value).success },
  { id: "shoppingOrder", key: SHOPPING_ORDER_STORAGE_KEY, readable: (value) => value.version === 1 },
  { id: "focusGoalMinutes", key: FOCUS_GOAL_STORAGE_KEY, readable: (value) => value.version === 1 && typeof value.goalMinutes === "number" },
  { id: "heatmapRange", key: FOCUS_HEATMAP_STORAGE_KEY, readable: (value) => (FOCUS_HEATMAP_RANGES as readonly number[]).includes(Number(value.range)) },
  { id: "calendarReminderMinutes", key: CALENDAR_STORAGE_KEY, readable: (value) => value.version === 1 && typeof value.reminderMinutes === "number" },
];

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function damaged(id: DamagedSectionId, key: string, raw: string | null, readable: number, missing: number | null, repaired: string | null): DamagedSection {
  return { id, key, sectionKey: key, stashed: false, raw, readable, missing, repaired, repairWrites: [{ key, value: repaired }] };
}

export function listFileText(spec: ListSpec, rows: unknown[]): string {
  return JSON.stringify({ version: 1, [spec.field]: rows });
}

export function isReadableRow(spec: ListSpec, row: unknown): boolean {
  return spec.count(listFileText(spec, [row])) === 1;
}

function inspectList(spec: ListSpec, raw: string): DamagedSection | null {
  const value = parseJson(raw);
  const rows = Array.isArray(value) ? (spec.bareList ? value : null)
    : isRecord(value) && value.version === 1 && Array.isArray(value[spec.field]) ? (value[spec.field] as unknown[]) : null;
  if (!rows) return damaged(spec.id, spec.key, raw, 0, null, null);
  if (rows.length === 0 || (!spec.skipsBadRows && spec.count(raw) > 0)) return null;
  const good = rows.filter((row) => isReadableRow(spec, row));
  const missing = rows.length - good.length;
  if (missing === 0) return null;
  return damaged(spec.id, spec.key, raw, good.length, missing, good.length > 0 ? listFileText(spec, good) : null);
}

function inspectCards(read: Read): DamagedSection | null {
  const main = read(STORAGE_KEY);
  const mainDamaged = Boolean(main) && parsePersisted(main) === null;
  const stash = read(DAMAGED_CARDS_STORAGE_KEY);
  const raw = stash ?? (mainDamaged ? main : null);
  if (!raw) return null;
  const recovered = recoverPersisted(raw);
  return {
    id: "cards",
    key: DAMAGED_CARDS_STORAGE_KEY,
    sectionKey: STORAGE_KEY,
    stashed: stash !== null,
    raw,
    readable: recovered.state.items.length,
    missing: recovered.missing,
    repaired: null,
    repairWrites: [
      ...(mainDamaged ? [{ key: STORAGE_KEY, value: serializePersisted(recoverPersisted(main).state) }] : []),
      { key: DAMAGED_CARDS_STORAGE_KEY, value: null },
    ],
  };
}

function inspectObject(spec: ObjectSpec, raw: string): DamagedSection | null {
  const value = parseJson(raw);
  return isRecord(value) && spec.readable(value) ? null : damaged(spec.id, spec.key, raw, 0, null, null);
}

/** Every damaged text, which can be both a kept original and newer damage in one section. */
export function findAllDamagedData(read: Read): DamagedSection[] {
  const found: DamagedSection[] = [];
  const check = (id: DamagedSectionId, key: string, inspect: () => DamagedSection | null) => {
    try {
      const result = inspect();
      if (result) found.push(result);
    } catch {
      found.push(damaged(id, key, null, 0, null, null));
    }
  };
  const checkSection = (id: BackupSectionId, key: string, inspect: (raw: string) => DamagedSection | null) => {
    check(id, damagedOriginalKey(id), () => {
      const raw = read(damagedOriginalKey(id));
      if (!raw) return null;
      const { readable, missing } = inspect(raw) ?? { readable: 0, missing: null };
      return { ...damaged(id, damagedOriginalKey(id), raw, readable, missing, null), sectionKey: key, stashed: true };
    });
    check(id, key, () => {
      const raw = read(key);
      return raw ? inspect(raw) : null;
    });
  };
  check("cards", DAMAGED_CARDS_STORAGE_KEY, () => inspectCards(read));
  for (const spec of LIST_SPECS) checkSection(spec.id, spec.key, (raw) => inspectList(spec, raw));
  for (const spec of OBJECT_SPECS) checkSection(spec.id, spec.key, (raw) => inspectObject(spec, raw));
  return found;
}

/** One entry for each damaged section, kept originals first. It never writes. */
export function findDamagedData(read: Read): DamagedSection[] {
  const seen = new Set<DamagedSectionId>();
  return findAllDamagedData(read).filter(({ id }) => !seen.has(id) && Boolean(seen.add(id)));
}

/**
 * Writes that keep a section's original text and leave only its readable rows
 * for the app, one group for each section. Cards are handled when they load. A
 * section that already has a kept original is left alone, so none is replaced.
 */
export function damagedOriginalWrites(read: Read): StorageWrite[][] {
  const all = findAllDamagedData(read);
  const kept = new Set(all.filter((section) => section.stashed).map((section) => section.id));
  const groups: StorageWrite[][] = [];
  for (const { id, key, raw, repaired, stashed } of all) {
    if (id === "cards" || stashed || raw === null || kept.has(id)) continue;
    groups.push([{ key: damagedOriginalKey(id), value: raw }, { key, value: repaired }]);
  }
  return groups;
}

const DAMAGED_KEYS: ReadonlySet<string> = new Set([
  DAMAGED_CARDS_STORAGE_KEY,
  ...LIST_SPECS.map((spec) => spec.key),
  ...OBJECT_SPECS.map((spec) => spec.key),
  ...[...LIST_SPECS, ...OBJECT_SPECS].map((spec) => damagedOriginalKey(spec.id)),
]);

export function isDamagedDataKey(key: string | null): boolean {
  return key === null || key === STORAGE_KEY || DAMAGED_KEYS.has(key);
}

/**
 * The exact saved text of every damaged section, for Undo copies. Throws when
 * the browser refuses a read, because Undo could not put that data back.
 */
export function captureDamagedRawValues(read: Read): Record<string, string> {
  const values: Record<string, string> = {};
  for (const section of findAllDamagedData(read)) {
    if (section.raw === null) throw new Error("Saved data could not be read.");
    values[section.key] = section.raw;
  }
  return values;
}

/** Keeps only known keys from a stored Undo copy. */
export function normalizeDamagedRawValues(value: Record<string, string> | undefined): { damagedRaw?: Record<string, string> } {
  const entries = Object.entries(value ?? {}).filter(([key]) => DAMAGED_KEYS.has(key));
  return entries.length > 0 ? { damagedRaw: Object.fromEntries(entries) } : {};
}

const ROW_NOUNS: Partial<Record<DamagedSectionId, [string, string]>> = {
  cards: ["card", "cards"],
  focusHistory: ["focus session", "focus sessions"],
  savedSearches: ["search", "searches"],
  itemHistory: ["item history row", "item history rows"],
  reminderHistory: ["reminder", "reminders"],
  reviewMoveLog: ["Week move", "Week moves"],
  shoppingExtras: ["shopping extra", "shopping extras"],
  shoppingTripArchive: ["shopping trip", "shopping trips"],
  weekDigestArchive: ["week digest", "week digests"],
};

const WHOLE_NAMES: Partial<Record<DamagedSectionId, [string, boolean]>> = {
  restockState: ["Restock cards", true],
  shoppingState: ["Shopping marks", true],
  weekPlan: ["The week plan", false],
  shoppingOrder: ["The shop order", false],
  focusGoalMinutes: ["The focus goal", false],
  heatmapRange: ["The heatmap range", false],
  calendarReminderMinutes: ["The calendar reminder", false],
};

export function damagedSectionName(id: DamagedSectionId): string {
  const rows = ROW_NOUNS[id];
  return rows ? `saved ${rows[1]}` : (WHOLE_NAMES[id]?.[0] ?? "saved data").toLowerCase();
}

/** Plain words for what could not be read, on this device or in an export. */
export function damagedDataText(
  { id, readable, missing }: Pick<DamagedSection, "id" | "readable" | "missing">,
  where: "device" | "file",
): string {
  const rows = ROW_NOUNS[id];
  const inFile = where === "file";
  if (!rows) {
    const [name, plural] = WHOLE_NAMES[id] ?? ["Some saved data", false];
    return `${name} could not be read${inFile ? ` and ${plural ? "are" : "is"} not in the file` : ""}.`;
  }
  const [one, many] = rows;
  if (missing === null) return `Saved ${many} could not be read${inFile ? ", so none are in the file" : ""}.`;
  const left = `${missing} saved ${missing === 1 ? one : many} could not be read${inFile ? ` and ${missing === 1 ? "is" : "are"} not in the file` : ""}`;
  if (readable === 0) return `${left}.`;
  return `${left}. The other ${readable} ${readable === 1 ? "is" : "are"}${inFile ? "" : " fine"}.`;
}
