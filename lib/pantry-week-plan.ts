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
import { daysUntilExpiry, expiryInfo } from "./pantry";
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

export interface PantryWeekPlan {
  version: 1;
  /** Local yyyy-mm-dd of the first day. A plan for another day starts fresh. */
  startKey: string;
  /** Local yyyy-mm-dd day to assigned Food item ids. */
  days: Record<string, string[]>;
}

export const EMPTY_PANTRY_WEEK_PLAN: PantryWeekPlan = { version: 1, startKey: "", days: {} };

export function emptyPantryWeekPlan(): PantryWeekPlan {
  return { version: 1, startKey: "", days: {} };
}

export interface PantryWeekPlanDayView {
  key: string;
  index: number;
  weekday: string;
  dateLabel: string;
  items: Item[];
  missing: string[];
  mealTitle: string;
}

export interface PantryWeekPlanView {
  startKey: string;
  hasPlan: boolean;
  assignedCount: number;
  expiring: Item[];
  days: PantryWeekPlanDayView[];
  missingIngredients: string[];
  activePlan: PantryWeekPlan;
}

export interface PantryWeekPlanChange {
  planBefore: PantryWeekPlan;
  planAfter: PantryWeekPlan;
  extrasBefore: ManualShoppingExtra[];
  extrasAfter: ManualShoppingExtra[];
  addedIngredients: string[];
}

export interface PantryWeekPlanData {
  items: Item[];
  shoppingExtras: ShoppingExtrasState;
  weekPlan?: PantryWeekPlan;
}

export type PantryWeekPlanOutcome<T extends PantryWeekPlanData> =
  | {
      ok: true;
      data: T;
      change: PantryWeekPlanChange;
      assignedCount: number;
      addedCount: number;
    }
  | { ok: false; error: string };

const localDateKey = z
  .string()
  .refine((value) => fromDateInputValue(value) !== null, { message: "Invalid date key" });

const pantryWeekPlanFileSchema = z.object({
  version: z.literal(1),
  startKey: z.union([z.literal(""), localDateKey]),
  days: z.record(localDateKey, z.array(z.string().min(1).max(120)).max(WEEK_PLAN_MAX_ITEMS_PER_DAY)),
});

export function normalizePantryWeekPlan(value: unknown): PantryWeekPlan {
  const parsed = pantryWeekPlanFileSchema.safeParse(value);
  if (!parsed.success) return emptyPantryWeekPlan();
  const days: Record<string, string[]> = {};
  for (const key of Object.keys(parsed.data.days).sort()) {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const id of parsed.data.days[key]) {
      if (seen.has(id) || ids.length >= WEEK_PLAN_MAX_ITEMS_PER_DAY) continue;
      seen.add(id);
      ids.push(id);
    }
    if (ids.length > 0) days[key] = ids;
  }
  return { version: 1, startKey: parsed.data.startKey, days };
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

export function weekPlanDayKeys(now: Date = new Date()): string[] {
  const start = startOfDay(now);
  return Array.from({ length: WEEK_PLAN_DAYS }, (_, index) => toDateInputValue(addDays(start, index)));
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

export function activeWeekPlan(plan: PantryWeekPlan, now: Date = new Date()): PantryWeekPlan {
  const normalized = normalizePantryWeekPlan(plan);
  return normalized.startKey === weekPlanStartKey(now) ? normalized : emptyPantryWeekPlan();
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

function mealTitleFor(assigned: readonly Item[]): string {
  if (assigned.length === 0) return "Nothing planned";
  const names = assigned.slice(0, 3).map((item) => item.title);
  return `Use-it-up ${names.join(", ")}`;
}

/** Active expiring rows, day assignments, and missing ingredients for the UI. */
export function buildPantryWeekPlanView(
  items: readonly Item[],
  plan: PantryWeekPlan,
  now: Date,
): PantryWeekPlanView {
  const startKey = weekPlanStartKey(now);
  const activePlan = activeWeekPlan(plan, now);
  const expiring = weekPlanExpiringItems(items, now);
  const dayKeys = weekPlanDayKeys(now);
  const start = startOfDay(now);
  const missingAll: string[] = [];
  const missingSeen = new Set<string>();
  let assignedCount = 0;

  const days = dayKeys.map((key, index) => {
    const ids = activePlan.days[key] ?? [];
    const assigned = ids
      .map((id) => items.find((item) => item.id === id))
      .filter((item): item is Item => Boolean(item && item.category === "Food" && item.quantity > 0));
    assignedCount += assigned.length;
    const missing = missingIngredientsForItems(items, assigned);
    for (const ingredient of missing) {
      const normalized = canonicalIngredient(ingredient);
      if (missingSeen.has(normalized)) continue;
      missingSeen.add(normalized);
      missingAll.push(ingredient);
    }
    const date = addDays(start, index);
    return {
      key,
      index,
      weekday: WEEKDAY_SHORT[date.getDay()],
      dateLabel: formatShortDate(date),
      items: assigned,
      missing,
      mealTitle: mealTitleFor(assigned),
    };
  });

  return {
    startKey,
    hasPlan: assignedCount > 0,
    assignedCount,
    expiring,
    days,
    missingIngredients: missingAll,
    activePlan,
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

function addWeekPlanExtras(
  data: PantryWeekPlanData,
  plan: PantryWeekPlan,
  now: Date,
  makeId: () => string,
): { extrasAfter: ManualShoppingExtra[]; added: string[] } {
  const days = weekPlanDayKeys(now);
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const dayKey of days) {
    const assigned = (plan.days[dayKey] ?? [])
      .map((id) => data.items.find((item) => item.id === id))
      .filter((item): item is Item => Boolean(item && item.category === "Food"));
    for (const ingredient of missingIngredientsForItems(data.items, assigned)) {
      const key = canonicalIngredient(ingredient);
      if (seen.has(key)) continue;
      seen.add(key);
      missing.push(ingredient);
    }
  }

  const existingExtras = normalizeShoppingExtras(data.shoppingExtras).extras;
  const existingTitles = new Set(existingExtras.map((extra) => canonicalIngredient(extra.title)));
  let extrasState: ShoppingExtrasState = { extras: existingExtras };
  const added: string[] = [];
  for (const ingredient of missing) {
    const key = canonicalIngredient(ingredient);
    if (existingTitles.has(key)) continue;
    const outcome = addShoppingExtra(extrasState, { title: ingredient }, now, makeId);
    if (!outcome) break;
    extrasState = outcome.state;
    existingTitles.add(key);
    added.push(ingredient);
  }
  return { extrasAfter: extrasState.extras, added };
}

/** Number of assigned rows across every day in the plan. */
export function weekPlanRowCount(plan: PantryWeekPlan): number {
  return planRowCount(normalizePantryWeekPlan(plan));
}

function planRowCount(plan: PantryWeekPlan): number {
  return Object.values(plan.days).reduce((total, ids) => total + ids.length, 0);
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
  const planBefore = weekPlanFromData(data);
  const planAfter = autoAssignWeekPlan(data.items, now);
  const assignedCount = planRowCount(planAfter);
  if (assignedCount === 0) {
    return { ok: false, error: "No food expires in the next 7 days." };
  }
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const { extrasAfter, added } = addWeekPlanExtras(data, planAfter, now, makeId);
  if (deepEqual(planBefore, planAfter) && deepEqual(extrasBefore, extrasAfter)) {
    return { ok: false, error: "The week plan is already up to date." };
  }
  return {
    ok: true,
    data: {
      ...data,
      weekPlan: planAfter,
      shoppingExtras: normalizeShoppingExtras({ extras: extrasAfter }),
    },
    change: {
      planBefore,
      planAfter,
      extrasBefore,
      extrasAfter,
      addedIngredients: added,
    },
    assignedCount,
    addedCount: added.length,
  };
}

/** Moves one expiring row to a day in the next seven days. */
export function applyAssignWeekPlanItem<T extends PantryWeekPlanData>(
  data: T,
  itemId: string,
  dayKey: string,
  now: Date,
): PantryWeekPlanOutcome<T> {
  const item = data.items.find((entry) => entry.id === itemId);
  if (!item || !weekPlanExpiringItems(data.items, now).some((entry) => entry.id === itemId)) {
    return { ok: false, error: "Only food expiring in the next 7 days can be planned." };
  }
  const rawBefore = weekPlanFromData(data);
  const startKey = weekPlanStartKey(now);
  if (!isWeekPlanDayKey(startKey, dayKey)) {
    return { ok: false, error: "Pick a day in the next 7 days." };
  }
  const dayKeys = weekPlanDayKeys(now);
  const activeBefore = rawBefore.startKey === startKey ? normalizePantryWeekPlan(rawBefore) : null;
  if ((activeBefore?.days[dayKey] ?? []).includes(itemId)) {
    return { ok: false, error: "This food is already planned for that day." };
  }
  const targetCount = (activeBefore?.days[dayKey] ?? []).filter((id) => id !== itemId).length;
  if (targetCount >= WEEK_PLAN_MAX_ITEMS_PER_DAY) {
    return {
      ok: false,
      error: `That day already has ${WEEK_PLAN_MAX_ITEMS_PER_DAY} planned rows. Pick another day.`,
    };
  }
  const days: Record<string, string[]> = {};
  for (const key of dayKeys) {
    const ids = (activeBefore?.days[key] ?? []).filter((id) => id !== itemId);
    if (key === dayKey) ids.push(itemId);
    if (ids.length > 0) days[key] = ids;
  }
  const planAfter: PantryWeekPlan = { version: 1, startKey, days };
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const assignedCount = planRowCount(planAfter);
  return {
    ok: true,
    data: {
      ...data,
      weekPlan: planAfter,
      shoppingExtras: { extras: extrasBefore },
    },
    change: {
      planBefore: activeBefore ?? rawBefore,
      planAfter,
      extrasBefore,
      extrasAfter: extrasBefore,
      addedIngredients: [],
    },
    assignedCount,
    addedCount: 0,
  };
}

/** Adds missing ingredients for planned days to the shopping list. */
export function applyAddWeekPlanMissing<T extends PantryWeekPlanData>(
  data: T,
  now: Date,
  makeId: () => string,
): PantryWeekPlanOutcome<T> {
  const planBefore = activeWeekPlan(weekPlanFromData(data), now);
  const assignedCount = planRowCount(planBefore);
  if (assignedCount === 0) {
    return { ok: false, error: "Assign food to a day first." };
  }
  const extrasBefore = normalizeShoppingExtras(data.shoppingExtras).extras;
  const { extrasAfter, added } = addWeekPlanExtras(data, planBefore, now, makeId);
  if (added.length === 0) {
    return { ok: false, error: "No missing ingredients to add." };
  }
  return {
    ok: true,
    data: {
      ...data,
      weekPlan: planBefore,
      shoppingExtras: normalizeShoppingExtras({ extras: extrasAfter }),
    },
    change: {
      planBefore: weekPlanFromData(data),
      planAfter: planBefore,
      extrasBefore,
      extrasAfter,
      addedIngredients: added,
    },
    assignedCount,
    addedCount: added.length,
  };
}

/** Restores the plan and shopping extras from before the last week plan change. */
export function undoPantryWeekPlanChange<T extends PantryWeekPlanData>(
  data: T,
  change: PantryWeekPlanChange,
): T {
  return {
    ...data,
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
  return (
    deepEqual(currentPlan, normalizePantryWeekPlan(change.planAfter)) &&
    deepEqual(currentExtras, change.extrasAfter)
  );
}

export function weekPlanChangeCounts(change: PantryWeekPlanChange): {
  rows: number;
  extras: number;
} {
  return {
    rows: planRowCount(normalizePantryWeekPlan(change.planAfter)),
    extras: Math.max(0, change.extrasAfter.length - change.extrasBefore.length),
  };
}

