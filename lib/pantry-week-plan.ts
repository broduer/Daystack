import { z } from "zod";
import {
  WEEKDAY_SHORT,
  addDays,
  calendarDayDiff,
  formatShortDate,
  fromDateInputValue,
  startOfDay,
  toDateInputValue,
} from "./dates";
import { deepEqual } from "./deep-equal";
import {
  buildUsedHistoryEntry,
  normalizeItemHistory,
  recordItemHistory,
  type ItemHistoryEntry,
} from "./item-history";
import { daysUntilExpiry, expiryInfo, pruneRestockState, type RestockState } from "./pantry";
import {
  addShoppingExtra,
  normalizeShoppingExtras,
  type ManualShoppingExtra,
  type ShoppingExtrasState,
} from "./shopping-extras";
import type { Item } from "./types";

export const PANTRY_WEEK_PLAN_STORAGE_KEY = "daystack:pantry-week-plan:v1";
export const WEEK_PLAN_DAYS = 7;
export const WEEK_PLAN_MAX_ITEMS_PER_DAY = 50;
export const WEEK_PLAN_MAX_SERVINGS = 12;

/** Cooked counts older than this are dropped the next time a day is cooked. */
export const COOKED_LOG_DAYS = 14;
const COOKED_LOG_LIMIT = 200;

/** One Cooked action: when it happened and how many food rows it lowered. No food names. */
export interface CookedLogEntry {
  at: string;
  rows: number;
}

export interface PantryWeekPlanWeek {
  /** Local yyyy-mm-dd of the first day for this week. */
  startKey: string;
  /** Local yyyy-mm-dd day to assigned Food item ids. */
  days: Record<string, string[]>;
  /** Day key to servings from 2 to 12. Days not listed use 1 serving. */
  servings?: Record<string, number>;
  /** Plan-managed shopping extra ids carried with the copied week. */
  addedExtras?: string[];
}

export interface PantryWeekPlan {
  version: 1;
  /** Local yyyy-mm-dd of the first day. A plan for another day starts fresh. */
  startKey: string;
  /** Local yyyy-mm-dd day to assigned Food item ids. */
  days: Record<string, string[]>;
  /** Day key to servings from 2 to 12. Days not listed use 1 serving. */
  servings?: Record<string, number>;
  /** Manual shopping extra ids added by this plan, so swaps and servings can refresh them. */
  addedExtras?: string[];
  /** Plan copied for the following week. It becomes active when that week starts. */
  nextWeek?: PantryWeekPlanWeek;
  /** Recent Cooked actions, newest first. Lives with the plan so Undo and backups carry it. */
  cookedLog?: CookedLogEntry[];
}

export const EMPTY_PANTRY_WEEK_PLAN: PantryWeekPlan = { version: 1, startKey: "", days: {} };

export function emptyPantryWeekPlan(): PantryWeekPlan {
  return { version: 1, startKey: "", days: {} };
}

export interface MissingIngredientNeed {
  title: string;
  quantity: number;
}

export interface PantryWeekPlanDayView {
  key: string;
  index: number;
  weekday: string;
  dateLabel: string;
  items: Item[];
  missing: string[];
  missingNeeds: MissingIngredientNeed[];
  mealTitle: string;
  servings: number;
}

export interface PantryWeekPlanNextDayView {
  key: string;
  index: number;
  weekday: string;
  dateLabel: string;
  items: Item[];
  mealTitle: string;
  servings: number;
}

export interface PantryWeekPlanNextWeekView {
  startKey: string;
  rangeLabel: string;
  assignedCount: number;
  days: PantryWeekPlanNextDayView[];
}

export interface PantryWeekPlanView {
  startKey: string;
  hasPlan: boolean;
  assignedCount: number;
  expiring: Item[];
  days: PantryWeekPlanDayView[];
  missingIngredients: string[];
  missingNeeds: MissingIngredientNeed[];
  activePlan: PantryWeekPlan;
  nextWeek: PantryWeekPlanNextWeekView | null;
}

export interface PantryWeekPlanChange {
  planBefore: PantryWeekPlan;
  planAfter: PantryWeekPlan;
  extrasBefore: ManualShoppingExtra[];
  extrasAfter: ManualShoppingExtra[];
  addedIngredients: string[];
  updatedIngredients?: string[];
  removedIngredients?: string[];
  /** Number of planned rows cooked when this copy comes from Cooked. */
  cooked?: number;
  /** Pantry cards before and after a Cooked drawdown, restored by Undo. */
  itemsBefore?: Item[];
  itemsAfter?: Item[];
  /** Item history before and after a Cooked drawdown, restored by Undo. */
  historyBefore?: ItemHistoryEntry[];
  historyAfter?: ItemHistoryEntry[];
}

export interface PantryWeekPlanData {
  items: Item[];
  shoppingExtras: ShoppingExtrasState;
  weekPlan?: PantryWeekPlan;
  /** Pantry history slice, used when a cooked day logs Used rows. */
  itemHistory?: ItemHistoryEntry[];
  /** Restock slice, pruned after a cooked day lowers stock. */
  restockState?: RestockState;
}

export type PantryWeekPlanOutcome<T extends PantryWeekPlanData> =
  | {
      ok: true;
      data: T;
      change: PantryWeekPlanChange;
      assignedCount: number;
      addedCount: number;
      updatedCount?: number;
      removedCount?: number;
      /** Number of planned rows lowered by a Cooked change. */
      cookedCount?: number;
    }
  | { ok: false; error: string };

const localDateKey = z
  .string()
  .refine((value) => fromDateInputValue(value) !== null, { message: "Invalid date key" });

function weekPlanSchemas(startKey: z.ZodType<string>, nextStartKey: z.ZodType<string>, dayKey: z.ZodType<string>) {
  const days = z.record(dayKey, z.array(z.string().min(1).max(120)).max(WEEK_PLAN_MAX_ITEMS_PER_DAY));
  const servings = z.record(dayKey, z.number().finite());
  const addedExtras = z.array(z.string().min(1).max(120)).max(50).optional();
  const nextWeek = z.object({ startKey: nextStartKey, days, servings: servings.optional(), addedExtras });
  return {
    nextWeek,
    plan: z.object({
      version: z.literal(1),
      startKey,
      days,
      servings: servings.optional(),
      addedExtras,
      nextWeek: nextWeek.optional(),
      // Checked row by row on read, so a bad count never loses the plan itself.
      cookedLog: z.unknown().optional(),
    }),
  };
}

// Older Undo copies accept short date strings, then normalize them on read.
// Backup imports require valid dates instead.
const backupWeekPlanSchemas = weekPlanSchemas(z.union([z.literal(""), localDateKey]), localDateKey, localDateKey);
const nextWeekSchema = backupWeekPlanSchemas.nextWeek;
export const pantryWeekPlanBackupSchema = backupWeekPlanSchemas.plan;
const undoDateKey = z.string().max(10);
export const pantryWeekPlanUndoSchema = weekPlanSchemas(undoDateKey, undoDateKey, undoDateKey).plan;

type WeekDays = Record<string, string[]>;

function normalizeDays(raw: WeekDays): WeekDays {
  const days: WeekDays = {};
  for (const key of Object.keys(raw).sort()) {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const id of raw[key]) {
      if (seen.has(id) || ids.length >= WEEK_PLAN_MAX_ITEMS_PER_DAY) continue;
      seen.add(id);
      ids.push(id);
    }
    if (ids.length > 0) days[key] = ids;
  }
  return days;
}

function normalizeServings(raw: Record<string, number> | undefined, days: WeekDays): Record<string, number> | undefined {
  if (!raw) return undefined;
  const servings: Record<string, number> = {};
  for (const key of Object.keys(raw).sort()) {
    if (!days[key]) continue;
    const value = raw[key];
    if (!Number.isInteger(value) || value < 1 || value > WEEK_PLAN_MAX_SERVINGS) continue;
    if (value > 1) servings[key] = value;
  }
  return Object.keys(servings).length > 0 ? servings : undefined;
}

function normalizeAddedExtras(raw: string[] | undefined): string[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const id of raw) {
    if (!id || seen.has(id) || ids.length >= 50) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids.length > 0 ? ids : undefined;
}

const cookedLogEntrySchema = z.object({
  at: z.string().refine((value) => !Number.isNaN(new Date(value).getTime())),
  rows: z.number().int().min(1).max(WEEK_PLAN_MAX_ITEMS_PER_DAY * WEEK_PLAN_DAYS),
});

/** Valid Cooked entries, newest first, one per time. */
export function normalizeCookedLog(value: unknown): CookedLogEntry[] {
  if (!Array.isArray(value)) return [];
  const byTime = new Map<string, CookedLogEntry>();
  for (const raw of value) {
    const parsed = cookedLogEntrySchema.safeParse(raw);
    if (!parsed.success) continue;
    const at = new Date(parsed.data.at).toISOString();
    if (!byTime.has(at)) byTime.set(at, { at, rows: parsed.data.rows });
  }
  return [...byTime.values()].sort((left, right) => right.at.localeCompare(left.at)).slice(0, COOKED_LOG_LIMIT);
}

/**
 * The kept Cooked log plus Cooked rows found only in item history, such as days
 * cooked before the log existed. Rows from one action share a time, so an
 * action in both places counts once.
 */
export function cookedLogWithHistory(
  log: readonly CookedLogEntry[] | undefined,
  history: readonly ItemHistoryEntry[] | undefined,
): CookedLogEntry[] {
  const kept = normalizeCookedLog(log);
  const logged = new Set(kept.map((entry) => entry.at));
  const fromHistory = new Map<string, number>();
  for (const entry of history ?? []) {
    if (entry.kind !== "used" || entry.origin !== "week-plan") continue;
    const at = new Date(entry.changedAt).toISOString();
    if (!logged.has(at)) fromHistory.set(at, (fromHistory.get(at) ?? 0) + 1);
  }
  return normalizeCookedLog([...kept, ...[...fromHistory].map(([at, rows]) => ({ at, rows }))]);
}

function recordCookedLog(
  log: readonly CookedLogEntry[] | undefined,
  historyBefore: readonly ItemHistoryEntry[],
  rows: number,
  now: Date,
): CookedLogEntry[] {
  const at = now.toISOString();
  const cutoff = addDays(startOfDay(now), -COOKED_LOG_DAYS).getTime();
  const recent = cookedLogWithHistory(log, historyBefore).filter((entry) => new Date(entry.at).getTime() >= cutoff);
  const sameTime = recent.find((entry) => entry.at === at)?.rows ?? 0;
  return normalizeCookedLog([{ at, rows: sameTime + rows }, ...recent.filter((entry) => entry.at !== at)]);
}

function normalizeNextWeek(raw: z.infer<typeof nextWeekSchema> | undefined): PantryWeekPlanWeek | undefined {
  if (!raw) return undefined;
  const days = normalizeDays(raw.days);
  if (Object.keys(days).length === 0) return undefined;
  const servings = normalizeServings(raw.servings, days);
  const addedExtras = normalizeAddedExtras(raw.addedExtras);
  return {
    startKey: raw.startKey,
    days,
    ...(servings ? { servings } : {}),
    ...(addedExtras ? { addedExtras } : {}),
  };
}

export function normalizePantryWeekPlan(value: unknown): PantryWeekPlan {
  const parsed = pantryWeekPlanBackupSchema.safeParse(value);
  if (!parsed.success) return emptyPantryWeekPlan();
  const days = normalizeDays(parsed.data.days);
  const servings = normalizeServings(parsed.data.servings, days);
  const addedExtras = normalizeAddedExtras(parsed.data.addedExtras);
  const nextWeek = normalizeNextWeek(parsed.data.nextWeek);
  const cookedLog = normalizeCookedLog(parsed.data.cookedLog);
  return {
    version: 1,
    startKey: parsed.data.startKey,
    days,
    ...(servings ? { servings } : {}),
    ...(addedExtras ? { addedExtras } : {}),
    ...(nextWeek ? { nextWeek } : {}),
    ...(cookedLog.length > 0 ? { cookedLog } : {}),
  };
}

export function parsePantryWeekPlan(raw: string | null): PantryWeekPlan {
  if (!raw) return emptyPantryWeekPlan();
  try {
    return normalizePantryWeekPlan(JSON.parse(raw));
  } catch {
    return emptyPantryWeekPlan();
  }
}

export function serializePantryWeekPlan(plan: PantryWeekPlan): string {
  return JSON.stringify(normalizePantryWeekPlan(plan));
}

export function weekPlanFromData(data: { weekPlan?: PantryWeekPlan }): PantryWeekPlan {
  return data.weekPlan ?? EMPTY_PANTRY_WEEK_PLAN;
}

export function weekPlanStartKey(now: Date = new Date()): string {
  return toDateInputValue(startOfDay(now));
}

export function weekPlanDayKeysForStart(startKey: string): string[] {
  const start = dateKeyToDate(startKey);
  if (!start) return [];
  return Array.from({ length: WEEK_PLAN_DAYS }, (_, index) => toDateInputValue(addDays(start, index)));
}

export function weekPlanDayKeys(now: Date = new Date()): string[] {
  return weekPlanDayKeysForStart(weekPlanStartKey(now));
}

function dateKeyToDate(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return null;
  if (date.getMonth() !== Number(match[2]) - 1 || date.getDate() !== Number(match[3])) return null;
  return date;
}

export function isWeekPlanDayKey(startKey: string, dayKey: string): boolean {
  const start = dateKeyToDate(startKey);
  const day = dateKeyToDate(dayKey);
  if (!start || !day) return false;
  const diff = calendarDayDiff(day, start);
  return diff >= 0 && diff < WEEK_PLAN_DAYS;
}

export function weekPlanDayServings(
  plan: Pick<PantryWeekPlan, "servings">,
  dayKey: string,
): number {
  const value = plan.servings?.[dayKey];
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= WEEK_PLAN_MAX_SERVINGS
    ? value
    : 1;
}

function slicePlan(
  startKey: string,
  days: WeekDays,
  servings: Record<string, number> | undefined,
  addedExtras?: string[],
  nextWeek?: PantryWeekPlanWeek,
): PantryWeekPlan {
  return normalizePantryWeekPlan({
    version: 1,
    startKey,
    days,
    ...(servings ? { servings } : {}),
    ...(addedExtras ? { addedExtras } : {}),
    ...(nextWeek ? { nextWeek } : {}),
  });
}

function sliceFromWeek(week: PantryWeekPlanWeek, startKey: string): PantryWeekPlan {
  return slicePlan(startKey, week.days, week.servings, week.addedExtras);
}

/**
 * The plan for today: the current week when its start matches today, or the
 * copied next-week plan once that week arrives. Returns an empty plan when
 * neither slice starts today.
 */
export function activeWeekPlan(plan: PantryWeekPlan, now: Date = new Date()): PantryWeekPlan {
  const normalized = normalizePantryWeekPlan(plan);
  const startKey = weekPlanStartKey(now);
  if (normalized.startKey === startKey) {
    return slicePlan(startKey, normalized.days, normalized.servings, normalized.addedExtras);
  }
  if (normalized.nextWeek && normalized.nextWeek.startKey === startKey) {
    return sliceFromWeek(normalized.nextWeek, startKey);
  }
  return emptyPantryWeekPlan();
}

/** Stocked Food rows that expire in the next seven days, including overdue rows. */
export function weekPlanExpiringItems(items: readonly Item[], now: Date): Item[] {
  const dayDiff = (item: Item): number => {
    const days = daysUntilExpiry(item, now);
    return days === null ? Number.POSITIVE_INFINITY : days;
  };
  return items
    .filter((item) => {
      if (item.category !== "Food" || item.quantity <= 0 || item.status === "done") return false;
      const info = expiryInfo(item, now);
      return info.days !== null && info.days <= 7;
    })
    .sort((left, right) => {
      const diff = dayDiff(left) - dayDiff(right);
      return diff !== 0 ? diff : left.title.localeCompare(right.title);
    });
}

export function suggestedWeekPlanDayKey(item: Item, now: Date): string {
  const days = daysUntilExpiry(item, now) ?? 0;
  const index = Math.max(0, Math.min(WEEK_PLAN_DAYS - 1, days));
  return toDateInputValue(addDays(startOfDay(now), index));
}

function normalizeIngredient(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ");
}

function singularWord(word: string): string {
  return word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word;
}

function canonicalIngredient(value: string): string {
  return normalizeIngredient(value).split(" ").map(singularWord).join(" ");
}

export function titleHasIngredient(title: string, ingredient: string): boolean {
  const titleText = canonicalIngredient(title);
  const ingredientText = canonicalIngredient(ingredient);
  if (!titleText || !ingredientText) return false;
  if (titleText.includes(ingredientText)) return true;
  const words = new Set(titleText.split(" "));
  return ingredientText.split(" ").every((word) => words.has(word));
}

const MISSING_RULES: ReadonlyArray<{ pattern: RegExp; ingredient: string }> = [
  { pattern: /egg/i, ingredient: "Bread" },
  { pattern: /bread|toast|tortilla|wrap|bagel/i, ingredient: "Eggs" },
  { pattern: /pasta|spaghetti|noodle/i, ingredient: "Pasta sauce" },
  { pattern: /rice|quinoa|couscous|grain/i, ingredient: "Frozen vegetables" },
  { pattern: /chicken|beef|pork|turkey|fish|salmon|tofu/i, ingredient: "Mixed vegetables" },
  {
    pattern: /spinach|lettuce|kale|greens|herb|tomato|cucumber|pepper|carrot|vegetable/i,
    ingredient: "Olive oil",
  },
];

function pantryHasIngredient(items: readonly Item[], ingredient: string): boolean {
  return items.some(
    (item) => item.category === "Food" && titleHasIngredient(item.title, ingredient),
  );
}

/** Missing shopping ingredients for one day's assigned food. */
export function missingIngredientsForItems(
  pantryItems: readonly Item[],
  assigned: readonly Item[],
): string[] {
  if (assigned.length === 0) return [];
  const wanted: string[] = [];
  for (const item of assigned) {
    const rules = MISSING_RULES.filter((rule) => rule.pattern.test(item.title));
    for (const rule of rules) wanted.push(rule.ingredient);
  }
  if (wanted.length === 0) wanted.push("Olive oil");
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const ingredient of wanted) {
    const key = canonicalIngredient(ingredient);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!pantryHasIngredient(pantryItems, ingredient)) missing.push(ingredient);
  }
  return missing;
}

/** Missing ingredients for one day, with each amount scaled by that day's servings. */
export function missingIngredientNeedsForDay(
  pantryItems: readonly Item[],
  assigned: readonly Item[],
  servings: number,
): MissingIngredientNeed[] {
  const safeServings =
    Number.isInteger(servings) && servings >= 1 && servings <= WEEK_PLAN_MAX_SERVINGS ? servings : 1;
  return missingIngredientsForItems(pantryItems, assigned).map((title) => ({
    title,
    quantity: safeServings,
  }));
}

/** Short label for one missing ingredient need, such as "Pasta sauce ×2". */
export function missingNeedLabel(need: MissingIngredientNeed): string {
  return need.quantity === 1 ? need.title : `${need.title} ×${need.quantity}`;
}

function mealTitleFor(assigned: readonly Item[]): string {
  if (assigned.length === 0) return "Nothing planned";
  const names = assigned.slice(0, 3).map((item) => item.title);
  return `Use-it-up ${names.join(", ")}`;
}

function assignedItemsForDay(
  items: readonly Item[],
  days: WeekDays,
  dayKey: string,
): Item[] {
  return (days[dayKey] ?? [])
    .map((id) => items.find((item) => item.id === id))
    .filter((item): item is Item => Boolean(item && item.category === "Food" && item.quantity > 0));
}

function buildNextWeekView(
  items: readonly Item[],
  nextWeek: PantryWeekPlanWeek,
): PantryWeekPlanNextWeekView | null {
  const dayKeys = weekPlanDayKeysForStart(nextWeek.startKey);
  if (dayKeys.length === 0) return null;
  const start = dateKeyToDate(nextWeek.startKey);
  if (!start) return null;
  let assignedCount = 0;
  const days = dayKeys.map((key, index) => {
    const assigned = assignedItemsForDay(items, nextWeek.days, key);
    assignedCount += assigned.length;
    const date = addDays(start, index);
    return {
      key,
      index,
      weekday: WEEKDAY_SHORT[date.getDay()],
      dateLabel: formatShortDate(date),
      items: assigned,
      mealTitle: mealTitleFor(assigned),
      servings: weekPlanDayServings(nextWeek, key),
    };
  });
  const first = dayKeys[0]!;
  const last = dayKeys[dayKeys.length - 1]!;
  const firstDate = dateKeyToDate(first)!;
  const lastDate = dateKeyToDate(last)!;
  return {
    startKey: nextWeek.startKey,
    rangeLabel: `${formatShortDate(firstDate)} – ${formatShortDate(lastDate)}`,
    assignedCount,
    days,
  };
}

/** Active expiring rows, day assignments, servings, missing ingredients, and the next-week copy for the UI. */
export function buildPantryWeekPlanView(
  items: readonly Item[],
  plan: PantryWeekPlan,
  now: Date,
): PantryWeekPlanView {
  const normalized = normalizePantryWeekPlan(plan);
  const startKey = weekPlanStartKey(now);
  const activePlan = activeWeekPlan(normalized, now);
  const expiring = weekPlanExpiringItems(items, now);
  const dayKeys = weekPlanDayKeys(now);
  const start = startOfDay(now);
  const missingAll: string[] = [];
  const missingById = new Map<string, MissingIngredientNeed>();
  let assignedCount = 0;

  const days = dayKeys.map((key, index) => {
    const assigned = assignedItemsForDay(items, activePlan.days, key);
    assignedCount += assigned.length;
    const servings = weekPlanDayServings(activePlan, key);
    const missingNeeds = missingIngredientNeedsForDay(items, assigned, servings);
    for (const need of missingNeeds) {
      const id = canonicalIngredient(need.title);
      const current = missingById.get(id);
      if (current) {
        current.quantity = Math.round((current.quantity + need.quantity) * 100) / 100;
      } else {
        const entry = { ...need };
        missingById.set(id, entry);
        missingAll.push(need.title);
      }
    }
    const date = addDays(start, index);
    return {
      key,
      index,
      weekday: WEEKDAY_SHORT[date.getDay()],
      dateLabel: formatShortDate(date),
      items: assigned,
      missing: missingNeeds.map((need) => need.title),
      missingNeeds,
      mealTitle: mealTitleFor(assigned),
      servings,
    };
  });

  const nextWeek =
    normalized.startKey === startKey && normalized.nextWeek
      ? buildNextWeekView(items, normalized.nextWeek)
      : null;

  return {
    startKey,
    hasPlan: assignedCount > 0,
    assignedCount,
    expiring,
    days,
    missingIngredients: missingAll,
    missingNeeds: [...missingById.values()],
    activePlan,
    nextWeek,
  };
}

/** Auto-assigns each expiring row to its expiry day in the next seven days. */
export function autoAssignWeekPlan(items: readonly Item[], now: Date): PantryWeekPlan {
  const startKey = weekPlanStartKey(now);
  const days: Record<string, string[]> = {};
  for (const item of weekPlanExpiringItems(items, now)) {
    const dayKey = suggestedWeekPlanDayKey(item, now);
    const current = days[dayKey] ?? [];
    if (current.length >= WEEK_PLAN_MAX_ITEMS_PER_DAY) continue;
    days[dayKey] = [...current, item.id];
  }
  return { version: 1, startKey, days };
}

interface WeekPlanExtrasRefresh {
  extrasAfter: ManualShoppingExtra[];
  added: string[];
  updated: string[];
  removed: string[];
  managedIds: string[];
}

function aggregateMissingNeedsForPlan(
  items: readonly Item[],
  plan: PantryWeekPlan,
  dayKeys: readonly string[],
): MissingIngredientNeed[] {
  const needs: MissingIngredientNeed[] = [];
  const byId = new Map<string, MissingIngredientNeed>();
  for (const dayKey of dayKeys) {
    const assigned = assignedItemsForDay(items, plan.days, dayKey);
    const dayNeeds = missingIngredientNeedsForDay(items, assigned, weekPlanDayServings(plan, dayKey));
    for (const need of dayNeeds) {
      const id = canonicalIngredient(need.title);
      const current = byId.get(id);
      if (current) {
        current.quantity = Math.round((current.quantity + need.quantity) * 100) / 100;
      } else {
        const entry = { ...need };
        byId.set(id, entry);
        needs.push(entry);
      }
    }
  }
  return needs;
}

/**
 * Rebuilds plan-managed shopping extras for the active plan days. Extras the
 * user added by hand are kept and counted as covering a need, so a swap never
 * removes or overwrites them. Managed extras update their amount with servings,
 * leave the list when no planned day needs them, and new needs are added.
 */
function refreshWeekPlanExtras(
  data: PantryWeekPlanData,
  plan: PantryWeekPlan,
  dayKeys: readonly string[],
  now: Date,
  makeId: () => string,
): WeekPlanExtrasRefresh {
  const needs = aggregateMissingNeedsForPlan(data.items, plan, dayKeys);
  const before = normalizeShoppingExtras(data.shoppingExtras).extras;
  const managed = new Set(plan.addedExtras ?? []);
  const needByKey = new Map<string, MissingIngredientNeed>();
  for (const need of needs) needByKey.set(canonicalIngredient(need.title), need);
  const extrasAfter: ManualShoppingExtra[] = [];
  const managedIds: string[] = [];
  const added: string[] = [];
  const updated: string[] = [];
  const removed: string[] = [];
  const covered = new Set<string>();

  for (const extra of before) {
    if (!managed.has(extra.id)) {
      extrasAfter.push(extra);
      continue;
    }
    const key = canonicalIngredient(extra.title);
    const need = needByKey.get(key);
    if (!need) {
      removed.push(extra.title);
      continue;
    }
    managedIds.push(extra.id);
    covered.add(key);
    if (extra.quantity !== need.quantity || extra.unit !== null) {
      extrasAfter.push({ ...extra, quantity: need.quantity, unit: null });
      if (!updated.includes(extra.title)) updated.push(extra.title);
    } else {
      extrasAfter.push(extra);
    }
  }

  for (const need of needs) {
    const key = canonicalIngredient(need.title);
    if (covered.has(key)) continue;
    if (extrasAfter.some((extra) => titleHasIngredient(extra.title, need.title))) {
      covered.add(key);
      continue;
    }
    const outcome = addShoppingExtra(
      { extras: extrasAfter },
      { title: need.title, quantity: String(need.quantity) },
      now,
      makeId,
    );
    if (!outcome) break;
    extrasAfter.push(outcome.extra);
    managedIds.push(outcome.extra.id);
    added.push(need.title);
    covered.add(key);
  }

  return { extrasAfter, added, updated, removed, managedIds };
}

/** Number of assigned rows across every stored week, including a copied next week. */
export function weekPlanRowCount(plan: PantryWeekPlan): number {
  const normalized = normalizePantryWeekPlan(plan);
  return planRowCount(normalized) + (normalized.nextWeek ? planRowCount(normalized.nextWeek) : 0);
}

function planRowCount(plan: { days: WeekDays }): number {
  return Object.values(plan.days).reduce((total, ids) => total + ids.length, 0);
}

/** Copy of the next-week preview to keep when the current week is edited. */
function preservedNextWeek(rawBefore: PantryWeekPlan, startKey: string): PantryWeekPlanWeek | undefined {
  if (rawBefore.startKey !== startKey || !rawBefore.nextWeek) return undefined;
  return rawBefore.nextWeek;
}

function buildWeekPlanOutcome<T extends PantryWeekPlanData>(
  data: T,
  planBefore: PantryWeekPlan,
  planSlice: PantryWeekPlan,
  extrasBefore: ManualShoppingExtra[],
  extrasAfter: ManualShoppingExtra[],
  ingredients: Pick<WeekPlanExtrasRefresh, "added" | "updated" | "removed">,
  options: {
    assignedCount?: number;
    cooked?: Pick<PantryWeekPlanChange, "cooked" | "itemsBefore" | "itemsAfter" | "historyBefore" | "historyAfter">;
    cookedLog?: CookedLogEntry[];
  } = {},
): PantryWeekPlanOutcome<T> {
  const { assignedCount = planRowCount(planSlice), cooked, cookedLog = planBefore.cookedLog } = options;
  // Edits rebuild the day slices only, so carry the Cooked log over every change.
  const planAfter: PantryWeekPlan = cookedLog ? { ...planSlice, cookedLog } : planSlice;
  return {
    ok: true,
    data: { ...data, weekPlan: planAfter, shoppingExtras: normalizeShoppingExtras({ extras: extrasAfter }) },
    change: {
      planBefore,
      planAfter,
      extrasBefore,
      extrasAfter,
      addedIngredients: ingredients.added,
      updatedIngredients: ingredients.updated,
      removedIngredients: ingredients.removed,
      ...cooked,
    },
    assignedCount,
    addedCount: ingredients.added.length,
    updatedCount: ingredients.updated.length,
    removedCount: ingredients.removed.length,
    ...(cooked?.cooked !== undefined ? { cookedCount: cooked.cooked } : {}),
  };
}

/**
 * One-click week plan: assign every expiring row to its expiry day and add
 * every missing ingredient to the shopping list as one counted Undo copy.
 */
export function applyPlanUseItUpWeek<T extends PantryWeekPlanData>(
  data: T,
  now: Date,
  makeId: () => string,
): PantryWeekPlanOutcome<T> {
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  const baseAfter = autoAssignWeekPlan(data.items, now);
  const assignedCount = planRowCount(baseAfter);
  if (assignedCount === 0) {
    return { ok: false, error: "No food expires in the next 7 days." };
  }
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const dayKeys = weekPlanDayKeys(now);
  const activeBefore = activeWeekPlan(rawBefore, now);
  const baseRefresh = slicePlan(
    startKey,
    baseAfter.days,
    activeBefore.servings,
    activeBefore.addedExtras,
  );
  const refresh = refreshWeekPlanExtras(data, baseRefresh, dayKeys, now, makeId);
  const planAfter = slicePlan(
    startKey,
    baseAfter.days,
    baseRefresh.servings,
    refresh.managedIds,
    preservedNextWeek(rawBefore, startKey),
  );
  const extrasAfter = normalizeShoppingExtras({ extras: refresh.extrasAfter }).extras;
  const { cookedLog: _cookedLog, ...planBeforeSlice } = rawBefore;
  if (deepEqual(planBeforeSlice, planAfter) && deepEqual(extrasBefore, extrasAfter)) {
    return { ok: false, error: "The week plan is already up to date." };
  }
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasAfter, refresh, { assignedCount });
}

/**
 * Plans one row on a chosen day. The row keeps its other planned siblings,
 * carried servings follow a row into an empty day, and plan-managed shopping
 * extras refresh to the new day's servings.
 */
export function applyAssignWeekPlanItem<T extends PantryWeekPlanData>(
  data: T,
  itemId: string,
  dayKey: string,
  now: Date,
  makeId: () => string,
): PantryWeekPlanOutcome<T> {
  const item = data.items.find((entry) => entry.id === itemId);
  if (!item || !weekPlanExpiringItems(data.items, now).some((entry) => entry.id === itemId)) {
    return { ok: false, error: "Only food expiring in the next 7 days can be planned." };
  }
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  if (!isWeekPlanDayKey(startKey, dayKey)) {
    return { ok: false, error: "Pick a day in the next 7 days." };
  }
  const dayKeys = weekPlanDayKeys(now);
  const activeBefore = activeWeekPlan(rawBefore, now);
  if ((activeBefore.days[dayKey] ?? []).includes(itemId)) {
    return { ok: false, error: "This food is already planned for that day." };
  }
  const targetCount = (activeBefore.days[dayKey] ?? []).filter((id) => id !== itemId).length;
  if (targetCount >= WEEK_PLAN_MAX_ITEMS_PER_DAY) {
    return {
      ok: false,
      error: `That day already has ${WEEK_PLAN_MAX_ITEMS_PER_DAY} planned rows. Pick another day.`,
    };
  }
  const sourceKey = dayKeys.find((key) => (activeBefore.days[key] ?? []).includes(itemId)) ?? null;
  const days: Record<string, string[]> = {};
  for (const key of dayKeys) {
    const ids = (activeBefore.days[key] ?? []).filter((id) => id !== itemId);
    if (key === dayKey) ids.push(itemId);
    if (ids.length > 0) days[key] = ids;
  }
  const servings: Record<string, number> = { ...(activeBefore.servings ?? {}) };
  // A row moved into an empty day carries the servings from its old day.
  if (sourceKey && targetCount === 0 && dayKey !== sourceKey) {
    const sourceServings = weekPlanDayServings(activeBefore, sourceKey);
    if (sourceServings > 1) servings[dayKey] = sourceServings;
    else delete servings[dayKey];
  }
  for (const key of Object.keys(servings)) {
    if (!days[key]) delete servings[key];
  }
  const baseAfter = slicePlan(startKey, days, servings, activeBefore.addedExtras);
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const refresh = refreshWeekPlanExtras(data, baseAfter, dayKeys, now, makeId);
  const planAfter = slicePlan(
    startKey,
    baseAfter.days,
    baseAfter.servings,
    refresh.managedIds,
    preservedNextWeek(rawBefore, startKey),
  );
  const extrasAfter = normalizeShoppingExtras({ extras: refresh.extrasAfter }).extras;
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasAfter, refresh);
}

/**
 * Adds any stocked Pantry food row to a chosen day by hand. Rows already
 * planned this week are refused, missing ingredients refresh, plan-managed
 * shopping extras follow the new day, and one Undo copy restores both.
 */
export function applyAddWeekPlanItem<T extends PantryWeekPlanData>(
  data: T,
  itemId: string,
  dayKey: string,
  now: Date,
  makeId: () => string = () => "unused",
): PantryWeekPlanOutcome<T> {
  const item = data.items.find((entry) => entry.id === itemId);
  if (!item || item.category !== "Food" || item.status === "done" || item.quantity <= 0) {
    return { ok: false, error: "Pick a stocked Pantry food item." };
  }
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  if (!isWeekPlanDayKey(startKey, dayKey)) {
    return { ok: false, error: "Pick a day in the next 7 days." };
  }
  const dayKeys = weekPlanDayKeys(now);
  const activeBefore = activeWeekPlan(rawBefore, now);
  if ((activeBefore.days[dayKey] ?? []).includes(itemId)) {
    return { ok: false, error: "This food is already planned for that day." };
  }
  if (dayKeys.some((key) => (activeBefore.days[key] ?? []).includes(itemId))) {
    return { ok: false, error: "This food is already planned this week." };
  }
  if ((activeBefore.days[dayKey] ?? []).length >= WEEK_PLAN_MAX_ITEMS_PER_DAY) {
    return {
      ok: false,
      error: `That day already has ${WEEK_PLAN_MAX_ITEMS_PER_DAY} planned rows. Pick another day.`,
    };
  }
  const days: Record<string, string[]> = {};
  for (const key of dayKeys) {
    const ids = [...(activeBefore.days[key] ?? [])];
    if (key === dayKey) ids.push(itemId);
    if (ids.length > 0) days[key] = ids;
  }
  const baseAfter = slicePlan(startKey, days, activeBefore.servings, activeBefore.addedExtras);
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const refresh = refreshWeekPlanExtras(data, baseAfter, dayKeys, now, makeId);
  const planAfter = slicePlan(
    startKey,
    baseAfter.days,
    baseAfter.servings,
    refresh.managedIds,
    preservedNextWeek(rawBefore, startKey),
  );
  const extrasAfter = normalizeShoppingExtras({ extras: refresh.extrasAfter }).extras;
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasAfter, refresh);
}

/**
 * Removes one planned row from its day by hand. An emptied day drops its
 * servings too, missing ingredients refresh, plan-managed shopping extras
 * leave the list, and one Undo copy restores the plan and extras.
 */
export function applyRemoveWeekPlanItem<T extends PantryWeekPlanData>(
  data: T,
  itemId: string,
  now: Date,
  makeId: () => string = () => "unused",
): PantryWeekPlanOutcome<T> {
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  const dayKeys = weekPlanDayKeys(now);
  const activeBefore = activeWeekPlan(rawBefore, now);
  const currentDayKey = dayKeys.find((key) => (activeBefore.days[key] ?? []).includes(itemId));
  if (!currentDayKey) {
    return { ok: false, error: "Only planned food can be removed." };
  }
  const days: Record<string, string[]> = {};
  for (const key of dayKeys) {
    const ids = [...(activeBefore.days[key] ?? [])];
    const nextIds = key === currentDayKey ? ids.filter((id) => id !== itemId) : ids;
    if (nextIds.length > 0) days[key] = nextIds;
  }
  const servings: Record<string, number> = { ...(activeBefore.servings ?? {}) };
  if (!days[currentDayKey]) delete servings[currentDayKey];
  const baseAfter = slicePlan(
    startKey,
    days,
    Object.keys(servings).length > 0 ? servings : undefined,
    activeBefore.addedExtras,
  );
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const refresh = refreshWeekPlanExtras(data, baseAfter, dayKeys, now, makeId);
  const planAfter = slicePlan(
    startKey,
    baseAfter.days,
    baseAfter.servings,
    refresh.managedIds,
    preservedNextWeek(rawBefore, startKey),
  );
  const extrasAfter = normalizeShoppingExtras({ extras: refresh.extrasAfter }).extras;
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasAfter, refresh);
}

/**
 * Swaps one planned row for another stocked Pantry item on the same day.
 * The old row leaves the plan, missing ingredients refresh, plan-managed
 * shopping extras leave or join the list, and Undo restores both in one step.
 */
export function applyReplaceWeekPlanItem<T extends PantryWeekPlanData>(
  data: T,
  itemId: string,
  replacementItemId: string,
  now: Date,
  makeId: () => string,
): PantryWeekPlanOutcome<T> {
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  const dayKeys = weekPlanDayKeys(now);
  const activeBefore = activeWeekPlan(rawBefore, now);
  const currentDayKey = dayKeys.find((key) => (activeBefore.days[key] ?? []).includes(itemId));
  if (!currentDayKey) {
    return { ok: false, error: "Only planned food can be swapped." };
  }
  if (!replacementItemId || replacementItemId === itemId) {
    return { ok: false, error: "Pick a different Pantry item." };
  }
  const replacement = data.items.find((entry) => entry.id === replacementItemId);
  if (!replacement || replacement.category !== "Food" || replacement.status === "done" || replacement.quantity <= 0) {
    return { ok: false, error: "Pick a stocked Pantry food item." };
  }
  if (dayKeys.some((key) => (activeBefore.days[key] ?? []).includes(replacementItemId))) {
    return { ok: false, error: "That food is already planned this week." };
  }
  const days: Record<string, string[]> = {};
  for (const key of dayKeys) {
    const ids = [...(activeBefore.days[key] ?? [])];
    if (key === currentDayKey) {
      const nextIds = ids.map((id) => (id === itemId ? replacementItemId : id));
      if (nextIds.length > 0) days[key] = nextIds;
    } else if (ids.length > 0) {
      days[key] = ids;
    }
  }
  const baseAfter = slicePlan(startKey, days, activeBefore.servings, activeBefore.addedExtras);
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const refresh = refreshWeekPlanExtras(data, baseAfter, dayKeys, now, makeId);
  const planAfter = slicePlan(
    startKey,
    baseAfter.days,
    baseAfter.servings,
    refresh.managedIds,
    preservedNextWeek(rawBefore, startKey),
  );
  const extrasAfter = normalizeShoppingExtras({ extras: refresh.extrasAfter }).extras;
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasAfter, refresh);
}

/** Swaps every planned row and the servings between two days in the active week. */
export function applySwapWeekPlanDays<T extends PantryWeekPlanData>(
  data: T,
  dayA: string,
  dayB: string,
  now: Date,
): PantryWeekPlanOutcome<T> {
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  if (!isWeekPlanDayKey(startKey, dayA) || !isWeekPlanDayKey(startKey, dayB)) {
    return { ok: false, error: "Pick two days in the next 7 days." };
  }
  if (dayA === dayB) {
    return { ok: false, error: "Pick two different days to swap." };
  }
  const activeBefore = activeWeekPlan(rawBefore, now);
  const idsA = activeBefore.days[dayA] ?? [];
  const idsB = activeBefore.days[dayB] ?? [];
  if (idsA.length === 0 && idsB.length === 0) {
    return { ok: false, error: "Both days are empty. Plan food before swapping." };
  }
  if (deepEqual(idsA, idsB) && weekPlanDayServings(activeBefore, dayA) === weekPlanDayServings(activeBefore, dayB)) {
    return { ok: false, error: "Those days already have the same plan." };
  }
  const days: Record<string, string[]> = {};
  for (const key of weekPlanDayKeys(now)) {
    const ids = key === dayA ? idsB : key === dayB ? idsA : (activeBefore.days[key] ?? []);
    if (ids.length > 0) days[key] = [...ids];
  }
  const servings: Record<string, number> = { ...(activeBefore.servings ?? {}) };
  const servingsA = weekPlanDayServings(activeBefore, dayA);
  const servingsB = weekPlanDayServings(activeBefore, dayB);
  if (servingsB > 1 && idsB.length > 0) servings[dayA] = servingsB;
  else delete servings[dayA];
  if (servingsA > 1 && idsA.length > 0) servings[dayB] = servingsA;
  else delete servings[dayB];
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  // A day swap moves whole meals, so missing needs by day are unchanged.
  const extrasAfter = extrasBefore;
  const planAfter = slicePlan(startKey, days, servings, activeBefore.addedExtras, preservedNextWeek(rawBefore, startKey));
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasAfter, {
    added: [], updated: [], removed: [],
  });
}

/**
 * Sets servings for one planned day (1 to 12). Missing ingredient amounts
 * scale with servings, and plan-managed shopping extras update their amount.
 */
export function applySetWeekPlanServings<T extends PantryWeekPlanData>(
  data: T,
  dayKey: string,
  servings: number,
  now: Date,
  makeId: () => string = () => "unused",
): PantryWeekPlanOutcome<T> {
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  if (!isWeekPlanDayKey(startKey, dayKey)) {
    return { ok: false, error: "Pick a day in the next 7 days." };
  }
  if (!Number.isInteger(servings) || servings < 1 || servings > WEEK_PLAN_MAX_SERVINGS) {
    return { ok: false, error: `Pick servings from 1 to ${WEEK_PLAN_MAX_SERVINGS}.` };
  }
  const activeBefore = activeWeekPlan(rawBefore, now);
  if ((activeBefore.days[dayKey] ?? []).length === 0) {
    return { ok: false, error: "Plan food on that day before changing servings." };
  }
  const current = weekPlanDayServings(activeBefore, dayKey);
  if (current === servings) {
    return {
      ok: false,
      error: `That day already has ${servings} ${servings === 1 ? "serving" : "servings"}.`,
    };
  }
  const nextServings: Record<string, number> = { ...(activeBefore.servings ?? {}) };
  if (servings > 1) nextServings[dayKey] = servings;
  else delete nextServings[dayKey];
  const baseAfter = slicePlan(startKey, activeBefore.days, nextServings, activeBefore.addedExtras);
  const dayKeys = weekPlanDayKeys(now);
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const refresh = refreshWeekPlanExtras(data, baseAfter, dayKeys, now, makeId);
  const planAfter = slicePlan(
    startKey,
    baseAfter.days,
    baseAfter.servings,
    refresh.managedIds,
    preservedNextWeek(rawBefore, startKey),
  );
  const extrasAfter = normalizeShoppingExtras({ extras: refresh.extrasAfter }).extras;
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasAfter, refresh);
}

/**
 * Copies the active week's days and servings into next week. The current week
 * stays in place, shopping extras stay as they are, and the copied plan turns
 * active when next week starts.
 */
export function applyCopyWeekPlanToNextWeek<T extends PantryWeekPlanData>(
  data: T,
  now: Date,
): PantryWeekPlanOutcome<T> {
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  const active = activeWeekPlan(rawBefore, now);
  const copiedRows = planRowCount(active);
  if (copiedRows === 0) {
    return { ok: false, error: "Plan some food before copying the week." };
  }
  const sourceDayKeys = weekPlanDayKeys(now);
  const nextStartKey = weekPlanStartKey(addDays(startOfDay(now), WEEK_PLAN_DAYS));
  const nextDayKeys = weekPlanDayKeysForStart(nextStartKey);
  // Copy each day to the same weekday slot next week, with its own date key.
  const remappedDays: WeekDays = {};
  const remappedServings: Record<string, number> = {};
  for (let index = 0; index < WEEK_PLAN_DAYS; index += 1) {
    const fromKey = sourceDayKeys[index];
    const toKey = nextDayKeys[index];
    if (!fromKey || !toKey) continue;
    const ids = active.days[fromKey] ?? [];
    if (ids.length > 0) remappedDays[toKey] = [...ids];
    const servings = weekPlanDayServings(active, fromKey);
    if (servings > 1 && ids.length > 0) remappedServings[toKey] = servings;
  }
  const nextDays = normalizeDays(remappedDays);
  const nextServings = normalizeServings(remappedServings, nextDays);
  const nextAddedExtras = normalizeAddedExtras(active.addedExtras);
  const nextWeek: PantryWeekPlanWeek = {
    startKey: nextStartKey,
    days: nextDays,
    ...(nextServings ? { servings: nextServings } : {}),
    ...(nextAddedExtras ? { addedExtras: nextAddedExtras } : {}),
  };
  if (rawBefore.startKey === startKey && deepEqual(rawBefore.nextWeek, nextWeek)) {
    return { ok: false, error: "Next week is already copied from this week." };
  }
  const planAfter = slicePlan(
    startKey,
    active.days,
    active.servings,
    active.addedExtras,
    nextWeek,
  );
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasBefore, {
    added: [], updated: [], removed: [],
  }, { assignedCount: copiedRows });
}

/** Adds missing ingredients for planned days to the shopping list. */
export function applyAddWeekPlanMissing<T extends PantryWeekPlanData>(
  data: T,
  now: Date,
  makeId: () => string,
): PantryWeekPlanOutcome<T> {
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  const active = activeWeekPlan(rawBefore, now);
  const assignedCount = planRowCount(active);
  if (assignedCount === 0) {
    return { ok: false, error: "Assign food to a day first." };
  }
  const dayKeys = weekPlanDayKeys(now);
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const refresh = refreshWeekPlanExtras(data, active, dayKeys, now, makeId);
  if (refresh.added.length === 0 && refresh.updated.length === 0 && refresh.removed.length === 0) {
    return { ok: false, error: "No missing ingredients to add." };
  }
  const planAfter = slicePlan(
    startKey,
    active.days,
    active.servings,
    refresh.managedIds,
    preservedNextWeek(rawBefore, startKey),
  );
  const extrasAfter = normalizeShoppingExtras({ extras: refresh.extrasAfter }).extras;
  return buildWeekPlanOutcome(data, rawBefore, planAfter, extrasBefore, extrasAfter, refresh, { assignedCount });
}

/**
 * Marks one planned day Cooked: lowers each stocked planned row by the day's
 * servings, logs one Used history row per lowered card, clears the day, and
 * refreshes plan-managed shopping extras. Undo puts stock, history, plan, and
 * extras back in one copy.
 */
export function applyCookWeekPlanDay<T extends PantryWeekPlanData>(
  data: T,
  dayKey: string,
  now: Date,
  makeId: () => string = () => "unused",
): PantryWeekPlanOutcome<T> {
  const rawBefore = normalizePantryWeekPlan(weekPlanFromData(data));
  const startKey = weekPlanStartKey(now);
  if (!isWeekPlanDayKey(startKey, dayKey)) {
    return { ok: false, error: "Pick a day in the next 7 days." };
  }
  const activeBefore = activeWeekPlan(rawBefore, now);
  if ((activeBefore.days[dayKey] ?? []).length === 0) {
    return { ok: false, error: "Nothing planned on that day to cook." };
  }
  const assigned = assignedItemsForDay(data.items, activeBefore.days, dayKey);
  if (assigned.length === 0) {
    return { ok: false, error: "No stocked food planned on that day to cook." };
  }
  const servings = weekPlanDayServings(activeBefore, dayKey);
  const itemsBefore = data.items;
  const updated = new Map<string, Item>();
  const historyEntries: ItemHistoryEntry[] = [];
  for (const item of assigned) {
    const quantity = Math.max(0, Math.round((item.quantity - servings) * 100) / 100);
    const after: Item = { ...item, quantity };
    updated.set(item.id, after);
    historyEntries.push({ ...buildUsedHistoryEntry(item, after, now.toISOString(), makeId()), origin: "week-plan" });
  }
  const items = itemsBefore.map((item) => updated.get(item.id) ?? item);
  const historyBefore = data.itemHistory ?? [];
  const historyAfter = recordItemHistory(historyBefore, historyEntries);
  const dayKeys = weekPlanDayKeys(now);
  const days: Record<string, string[]> = {};
  for (const key of dayKeys) {
    const ids = activeBefore.days[key] ?? [];
    if (key !== dayKey && ids.length > 0) days[key] = [...ids];
  }
  const nextServings: Record<string, number> = { ...(activeBefore.servings ?? {}) };
  delete nextServings[dayKey];
  const baseAfter = slicePlan(startKey, days, nextServings, activeBefore.addedExtras);
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const refresh = refreshWeekPlanExtras(
    { ...data, items, itemHistory: historyAfter },
    baseAfter,
    dayKeys,
    now,
    makeId,
  );
  const planAfter = slicePlan(
    startKey,
    baseAfter.days,
    baseAfter.servings,
    refresh.managedIds,
    preservedNextWeek(rawBefore, startKey),
  );
  const extrasAfter = normalizeShoppingExtras({ extras: refresh.extrasAfter }).extras;
  const restockState = data.restockState
    ? pruneRestockState(data.restockState, items, now)
    : undefined;
  const nextData = {
    ...data,
    items,
    itemHistory: historyAfter,
    ...(restockState ? { restockState } : {}),
  } as T;
  return buildWeekPlanOutcome(nextData, rawBefore, planAfter, extrasBefore, extrasAfter, refresh, {
    cooked: {
      cooked: assigned.length,
      itemsBefore,
      itemsAfter: items,
      historyBefore,
      historyAfter,
    },
    cookedLog: recordCookedLog(rawBefore.cookedLog, historyBefore, assigned.length, now),
  });
}

function changedCookedItemIds(change: PantryWeekPlanChange): string[] {
  if (!change.itemsBefore || !change.itemsAfter) return [];
  const beforeById = new Map(change.itemsBefore.map((item) => [item.id, item]));
  const afterById = new Map(change.itemsAfter.map((item) => [item.id, item]));
  const ids = new Set([...beforeById.keys(), ...afterById.keys()]);
  return [...ids].filter((id) => !deepEqual(beforeById.get(id), afterById.get(id)));
}

function cookedHistoryEntryIds(change: PantryWeekPlanChange): Set<string> {
  const beforeIds = new Set((change.historyBefore ?? []).map((entry) => entry.id));
  return new Set(
    (change.historyAfter ?? []).filter((entry) => !beforeIds.has(entry.id)).map((entry) => entry.id),
  );
}

/** Restores the plan, shopping extras, and the stock and history rows changed by Cooked. */
export function undoPantryWeekPlanChange<T extends PantryWeekPlanData>(
  data: T,
  change: PantryWeekPlanChange,
): T {
  let items = data.items;
  if (change.itemsBefore && change.itemsAfter) {
    const changedIds = new Set(changedCookedItemIds(change));
    const beforeById = new Map(change.itemsBefore.map((item) => [item.id, item]));
    items = data.items.map((item) => changedIds.has(item.id) ? beforeById.get(item.id) ?? item : item);
  } else if (change.itemsBefore) {
    items = change.itemsBefore;
  }
  let itemHistory = data.itemHistory;
  if (change.historyBefore && change.historyAfter) {
    const cookedIds = cookedHistoryEntryIds(change);
    itemHistory = normalizeItemHistory(
      (data.itemHistory ?? []).filter((entry) => !cookedIds.has(entry.id)),
    );
  } else if (change.historyBefore) {
    itemHistory = normalizeItemHistory(change.historyBefore);
  }
  return {
    ...data,
    items,
    ...(itemHistory ? { itemHistory } : {}),
    weekPlan: normalizePantryWeekPlan(change.planBefore),
    shoppingExtras: normalizeShoppingExtras({ extras: change.extrasBefore }),
  };
}

export function isPantryWeekPlanChangeUsable(
  data: PantryWeekPlanData,
  change: PantryWeekPlanChange,
): boolean {
  const currentPlan = normalizePantryWeekPlan(weekPlanFromData(data));
  const currentExtras = normalizeShoppingExtras(data.shoppingExtras).extras;
  const planMatches =
    deepEqual(currentPlan, normalizePantryWeekPlan(change.planAfter)) &&
    deepEqual(currentExtras, change.extrasAfter);
  if (!planMatches) return false;
  if (change.itemsAfter) {
    const afterById = new Map(change.itemsAfter.map((item) => [item.id, item]));
    for (const id of changedCookedItemIds(change)) {
      const current = data.items.find((item) => item.id === id);
      if (!deepEqual(current, afterById.get(id))) return false;
    }
  }
  if (change.historyAfter) {
    const currentHistory = data.itemHistory ?? [];
    const cookedIds = cookedHistoryEntryIds(change);
    for (const entry of change.historyAfter) {
      if (!cookedIds.has(entry.id)) continue;
      if (!currentHistory.some((current) => deepEqual(current, entry))) return false;
    }
  }
  return true;
}

/** Number of cards lowered by a Cooked change, or zero for other changes. */
export function cookedCountForChange(change: PantryWeekPlanChange): number {
  return change.cooked ?? 0;
}

function extrasDiffer(before: ManualShoppingExtra, after: ManualShoppingExtra): boolean {
  return before.title !== after.title || before.quantity !== after.quantity || before.unit !== after.unit;
}

export function weekPlanChangeCounts(change: PantryWeekPlanChange): {
  rows: number;
  extras: number;
  cooked?: number;
} {
  const beforeById = new Map(change.extrasBefore.map((extra) => [extra.id, extra]));
  const afterById = new Map(change.extrasAfter.map((extra) => [extra.id, extra]));
  let extras = 0;
  for (const [id, extra] of afterById) {
    const before = beforeById.get(id);
    if (!before || extrasDiffer(before, extra)) extras += 1;
  }
  for (const id of beforeById.keys()) {
    if (!afterById.has(id)) extras += 1;
  }
  const cooked = cookedCountForChange(change);
  return {
    rows: planRowCount(normalizePantryWeekPlan(change.planAfter)),
    extras,
    ...(cooked > 0 ? { cooked } : {}),
  };
}
