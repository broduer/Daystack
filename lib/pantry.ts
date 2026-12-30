import { z } from "zod";
import type { Item } from "./types";
import {
  addDays,
  calendarDayDiff,
  expiryLabel,
  formatShortDate,
  fromDateInputValue,
  parseIso,
  startOfDay,
  toDateInputValue,
} from "./dates";
import { isItemActive } from "./stack";

export type ExpiryState = "expired" | "urgent" | "soon" | "week" | "fresh" | "none";

export interface ExpiryInfo {
  state: ExpiryState;
  days: number | null;
  label: string;
}

export type ShoppingGroup = "restock" | "low" | "use-first" | "manual";

export interface ShoppingItem {
  key: string;
  title: string;
  quantity: number;
  unit: string | null;
  group: ShoppingGroup;
  reasons: string[];
  /** Set on bought restock rows so the list can clear them. */
  purchaseId?: string;
  /** Set when the shopper marked this normal row Not found. */
  notFound?: boolean;
  /** Set on a manual extra row; the id of the stored extra. */
  extraId?: string;
}

export const RESTOCK_STATE_STORAGE_KEY = "daystack:pantry-restock:v1";
export const RESTOCK_LATER_DAYS = 3;
export const RESTOCK_DEFAULT_EXPIRY_DAYS = 7;
export const RESTOCK_PURCHASE_LIMIT = 50;

export interface RestockPurchase {
  id: string;
  itemId: string;
  title: string;
  quantity: number;
  unit: string | null;
  /** Local yyyy-mm-dd date for the new packet. */
  newExpiry: string;
  /** Item quantity when bought, so a later quantity increase clears the row. */
  stockAtPurchase: number;
  createdAt: string;
}

export interface RestockState {
  /** Item id to the ISO time until which its restock card stays hidden. */
  hiddenUntil: Record<string, string>;
  purchases: RestockPurchase[];
}

export interface RestockCard {
  itemId: string;
  title: string;
  quantity: number;
  unit: string | null;
  suggestedQuantity: number;
  /** Suggested local yyyy-mm-dd date for the new packet. */
  suggestedExpiry: string;
  low: boolean;
  expiring: boolean;
  expiringLabel: string | null;
  reasons: string[];
}

export interface MealIdea {
  title: string;
  description: string;
  minutes: number;
  uses: string[];
}

export function pantryItems(items: Item[], now: Date): Item[] {
  return items
    .filter((item) => item.category === "Food" && isItemActive(item, now))
    .sort((a, b) => {
      const aExp = parseIso(a.expiresAt)?.getTime() ?? Number.POSITIVE_INFINITY;
      const bExp = parseIso(b.expiresAt)?.getTime() ?? Number.POSITIVE_INFINITY;
      if (aExp !== bExp) return aExp - bExp;
      return a.title.localeCompare(b.title);
    });
}

export function daysUntilExpiry(item: Item, now: Date): number | null {
  const expires = parseIso(item.expiresAt);
  if (!expires) return null;
  return calendarDayDiff(expires, now);
}

export function expiryInfo(item: Item, now: Date): ExpiryInfo {
  const expires = parseIso(item.expiresAt);
  const days = daysUntilExpiry(item, now);
  if (!expires || days === null) {
    return { state: "none", days: null, label: "No expiry date" };
  }
  if (days < 0) {
    return { state: "expired", days, label: expiryLabel(expires, now) };
  }
  if (days <= 1) {
    return { state: "urgent", days, label: expiryLabel(expires, now) };
  }
  if (days <= 3) {
    return { state: "soon", days, label: `Expires in ${days} days` };
  }
  if (days <= 7) {
    return { state: "week", days, label: `Expires in ${days} days` };
  }
  return { state: "fresh", days, label: `Expires in ${days} days` };
}

export function lowStockThreshold(item: Item): number {
  return item.lowStockThreshold ?? 1;
}

export function isLowStock(item: Item): boolean {
  return item.quantity <= lowStockThreshold(item);
}

export function isOutOfStock(item: Item): boolean {
  return item.quantity <= 0;
}

/** Pantry items you still have. Out-of-stock (quantity 0) items stay in the inventory list but not in stock counts, meal ideas, or expiry warnings. */
export function stockedPantryItems(items: Item[], now: Date): Item[] {
  return pantryItems(items, now).filter((item) => !isOutOfStock(item));
}

/** True for a stocked item that should be used in the next three days and is not already expired. */
export function isUseSoonItem(item: Item, now: Date): boolean {
  if (isOutOfStock(item)) return false;
  const days = daysUntilExpiry(item, now);
  return days !== null && days >= 0 && days <= 3;
}

/** True for a stocked item that is past its expiry date. */
export function isExpiredItem(item: Item, now: Date): boolean {
  if (isOutOfStock(item)) return false;
  const days = daysUntilExpiry(item, now);
  return days !== null && days < 0;
}

/** Items you still have that should be used in the next three days and are not already expired. */
export function useSoonItems(items: Item[], now: Date): Item[] {
  return pantryItems(items, now).filter((item) => isUseSoonItem(item, now));
}

export function expiredItems(items: Item[], now: Date): Item[] {
  return pantryItems(items, now).filter((item) => isExpiredItem(item, now));
}

export function lowStockItems(items: Item[], now: Date): Item[] {
  return pantryItems(items, now).filter(isLowStock);
}

const UNIT_PLURALS: Record<string, string> = {
  egg: "eggs",
  eggs: "eggs",
  pack: "packs",
  bag: "bags",
  bottle: "bottles",
  box: "boxes",
  bunch: "bunches",
  can: "cans",
  carton: "cartons",
  jar: "jars",
  tub: "tubs",
  portion: "portions",
  loaf: "loaves",
  piece: "pieces",
  pc: "pcs",
  ct: "ct",
  pcs: "pcs",
  dozen: "dozen",
  l: "L",
  ml: "mL",
  kg: "kg",
  g: "g",
  lb: "lb",
  oz: "oz",
};

const UNIT_SINGULARS: Record<string, string> = {
  eggs: "egg",
  packs: "pack",
  bags: "bag",
  bottles: "bottle",
  boxes: "box",
  bunches: "bunch",
  cans: "can",
  cartons: "carton",
  jars: "jar",
  tubs: "tub",
  portions: "portion",
  loaves: "loaf",
  pieces: "piece",
  pcs: "pc",
};

export function emptyRestockState(): RestockState {
  return { hiddenUntil: {}, purchases: [] };
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

export const restockPurchaseSchema = z.object({
  id: z.string().min(1).max(120),
  itemId: z.string().min(1),
  title: z.string().min(1).max(200),
  quantity: z.number().finite().positive().max(999),
  unit: z.string().max(24).nullable(),
  newExpiry: z.string().refine((value) => fromDateInputValue(value) !== null, {
    message: "Invalid date key",
  }),
  stockAtPurchase: z.number().finite().min(0).max(999),
  createdAt: isoString,
});

export const restockStateBackupSchema = z.object({
  hiddenUntil: z.record(z.string().min(1), isoString),
  purchases: z.array(restockPurchaseSchema).max(100),
});

const restockStateFileSchema = z.object({
  version: z.literal(1),
  ...restockStateBackupSchema.shape,
});

export function normalizeRestockState(state: RestockState): RestockState {
  const hiddenUntil: Record<string, string> = {};
  for (const [itemId, until] of Object.entries(state.hiddenUntil)) {
    if (!itemId) continue;
    if (Number.isNaN(new Date(until).getTime())) continue;
    hiddenUntil[itemId] = new Date(until).toISOString();
  }
  const seen = new Set<string>();
  const purchases: RestockPurchase[] = [];
  for (const purchase of state.purchases) {
    if (seen.has(purchase.id)) continue;
    seen.add(purchase.id);
    purchases.push(purchase);
  }
  return { hiddenUntil, purchases: purchases.slice(0, RESTOCK_PURCHASE_LIMIT) };
}

export function parseRestockState(raw: string | null): RestockState {
  if (!raw) return emptyRestockState();
  try {
    const parsed = restockStateFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return emptyRestockState();
    return normalizeRestockState({
      hiddenUntil: parsed.data.hiddenUntil,
      purchases: parsed.data.purchases,
    });
  } catch {
    return emptyRestockState();
  }
}

export function serializeRestockState(state: RestockState): string {
  const normalized = normalizeRestockState(state);
  return JSON.stringify({ version: 1, ...normalized });
}

/** Local yyyy-mm-dd new expiry date seven days ahead. */
export function suggestedRestockExpiry(now: Date): string {
  return toDateInputValue(addDays(now, RESTOCK_DEFAULT_EXPIRY_DAYS));
}

/** A valid new expiry date must be today or later; otherwise use the default. */
export function normalizeRestockNewExpiry(value: string | null | undefined, now: Date): string {
  if (value) {
    const parsed = fromDateInputValue(value);
    if (parsed && parsed.getTime() >= startOfDay(now).getTime()) return value;
  }
  return suggestedRestockExpiry(now);
}

/** How many units to buy for a low or expiring item. */
export function suggestedRestockQuantity(item: Item): number {
  if (!isLowStock(item)) return 1;
  return Math.max(1, Math.ceil(lowStockThreshold(item) + 1 - item.quantity));
}

/** Turns one low-stock or expiring active food item into a restock card. */
export function restockCardCandidate(item: Item, now: Date): RestockCard | null {
  if (item.category !== "Food" || !isItemActive(item, now)) return null;
  const low = isLowStock(item);
  const info = expiryInfo(item, now);
  const expiring = info.state === "expired" || info.state === "urgent" || info.state === "soon";
  if (!low && !expiring) return null;
  const reasons: string[] = [];
  if (low) reasons.push(isOutOfStock(item) ? "Out of stock" : "Low stock");
  if (expiring) reasons.push(info.label);
  return {
    itemId: item.id,
    title: item.title,
    quantity: item.quantity,
    unit: item.unit ?? null,
    suggestedQuantity: suggestedRestockQuantity(item),
    suggestedExpiry: suggestedRestockExpiry(now),
    low,
    expiring,
    expiringLabel: expiring ? info.label : null,
    reasons,
  };
}

/**
 * Drops stale restock state: purchases whose item is gone, done, edited to a
 * fresh item, or restocked above its quantity at purchase time, and Later
 * windows that have already passed. Returns the same state when nothing changes.
 */
export function pruneRestockState(state: RestockState, items: Item[], now: Date): RestockState {
  const byId = new Map(items.map((item) => [item.id, item]));
  const nowMs = now.getTime();
  const purchases = state.purchases.filter((purchase) => {
    const item = byId.get(purchase.itemId);
    if (!item || item.category !== "Food" || !isItemActive(item, now)) return false;
    if (item.quantity > purchase.stockAtPurchase) return false;
    return restockCardCandidate(item, now) !== null;
  });
  const hiddenUntil: Record<string, string> = {};
  for (const [itemId, until] of Object.entries(state.hiddenUntil)) {
    const parsed = parseIso(until);
    if (parsed && parsed.getTime() > nowMs) hiddenUntil[itemId] = state.hiddenUntil[itemId];
  }
  const hiddenKeys = Object.keys(hiddenUntil);
  const sameHidden =
    hiddenKeys.length === Object.keys(state.hiddenUntil).length &&
    hiddenKeys.every((key) => hiddenUntil[key] === state.hiddenUntil[key]);
  if (sameHidden && purchases.length === state.purchases.length) return state;
  return { hiddenUntil, purchases };
}

/**
 * Active restock cards in pantry expiry order. Later hides a card for three
 * days, and a bought card leaves the list once its item is on the shopping list.
 */
export function buildRestockCards(
  items: Item[],
  now: Date,
  state: RestockState = emptyRestockState(),
): RestockCard[] {
  const current = pruneRestockState(state, items, now);
  const purchased = new Set(current.purchases.map((purchase) => purchase.itemId));
  const nowMs = now.getTime();
  const cards: RestockCard[] = [];
  for (const item of pantryItems(items, now)) {
    if (purchased.has(item.id)) continue;
    const hidden = parseIso(current.hiddenUntil[item.id]);
    if (hidden && hidden.getTime() > nowMs) continue;
    const card = restockCardCandidate(item, now);
    if (card) cards.push(card);
  }
  return cards;
}

/** Later: hides the restock card for three days from now. */
export function hideRestockCard(state: RestockState, itemId: string, now: Date): RestockState {
  const hiddenUntil = addDays(now, RESTOCK_LATER_DAYS).toISOString();
  return { ...state, hiddenUntil: { ...state.hiddenUntil, [itemId]: hiddenUntil } };
}

function cleanRestockQuantity(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(999, Math.round(value * 100) / 100);
}

/** Builds the shopping-list purchase for a bought restock card. */
export function buildRestockPurchase(
  item: Item,
  now: Date,
  id: string,
  newExpiry?: string | null,
  quantity?: number,
): RestockPurchase | null {
  const card = restockCardCandidate(item, now);
  if (!card) return null;
  const safeQuantity = cleanRestockQuantity(quantity) ?? card.suggestedQuantity;
  return {
    id,
    itemId: item.id,
    title: item.title,
    quantity: safeQuantity,
    unit: item.unit ?? null,
    newExpiry: normalizeRestockNewExpiry(newExpiry, now),
    stockAtPurchase: item.quantity,
    createdAt: now.toISOString(),
  };
}

/** Buy: adds one purchase to the shopping list and removes the card. */
export function addRestockPurchase(state: RestockState, purchase: RestockPurchase): RestockState {
  const hiddenUntil = { ...state.hiddenUntil };
  delete hiddenUntil[purchase.itemId];
  const purchases = [purchase, ...state.purchases.filter((entry) => entry.itemId !== purchase.itemId)];
  return normalizeRestockState({ hiddenUntil, purchases });
}

export function removeRestockPurchase(state: RestockState, purchaseId: string): RestockState {
  const purchases = state.purchases.filter((entry) => entry.id !== purchaseId);
  if (purchases.length === state.purchases.length) return state;
  return { ...state, purchases };
}

export interface RestockPurchaseEdit {
  quantity?: number;
  newExpiry?: string;
}

/**
 * Edits one field or both fields of a Restock row. Untouched fields keep their
 * current value. Invalid amounts or dates leave the state unchanged.
 */
export function updateRestockPurchase(
  state: RestockState,
  purchaseId: string,
  edit: RestockPurchaseEdit,
  now: Date,
): RestockState {
  const target = state.purchases.find((entry) => entry.id === purchaseId);
  if (!target) return state;
  let quantity = target.quantity;
  if (edit.quantity !== undefined) {
    const clean = cleanRestockQuantity(edit.quantity);
    if (clean === null) return state;
    quantity = clean;
  }
  let newExpiry = target.newExpiry;
  if (edit.newExpiry !== undefined) {
    const parsed = fromDateInputValue(edit.newExpiry);
    if (!parsed || parsed.getTime() < startOfDay(now).getTime()) return state;
    newExpiry = edit.newExpiry;
  }
  if (quantity === target.quantity && newExpiry === target.newExpiry) return state;
  return {
    ...state,
    purchases: state.purchases.map((entry) =>
      entry.id === purchaseId ? { ...entry, quantity, newExpiry } : entry,
    ),
  };
}

export interface RestockCompletion {
  purchase: RestockPurchase;
  before: Item;
  after: Item;
}

export interface RestockCompletionOutcome {
  /** State after dropping the completed or stale purchase. */
  state: RestockState;
  /** Null when the purchase or its active Pantry item is missing or stale. */
  completion: RestockCompletion | null;
}

/**
 * Completes one Restock row: adds its amount to the item's Pantry stock and sets
 * the item's expiry to the row's new expiry. A missing or inactive item, or an
 * item already raised above its purchase quantity, drops the stale row and
 * leaves stock unchanged.
 */
export function completeRestockPurchase(
  state: RestockState,
  purchaseId: string,
  items: Item[],
  now: Date,
): RestockCompletionOutcome {
  const purchase = state.purchases.find((entry) => entry.id === purchaseId);
  if (!purchase) return { state, completion: null };
  const nextState = removeRestockPurchase(state, purchaseId);
  const before = items.find((item) => item.id === purchase.itemId);
  if (!before || before.category !== "Food" || !isItemActive(before, now)) {
    return { state: nextState, completion: null };
  }
  if (before.quantity > purchase.stockAtPurchase) {
    return { state: nextState, completion: null };
  }
  const expiry = fromDateInputValue(purchase.newExpiry);
  const added = cleanRestockQuantity(purchase.quantity);
  if (!expiry || added === null) {
    return { state: nextState, completion: null };
  }
  const after: Item = {
    ...before,
    quantity: Math.min(999, Math.round((before.quantity + added) * 100) / 100),
    expiresAt: expiry.toISOString(),
  };
  return { state: nextState, completion: { purchase, before, after } };
}

export function quantityLabel(item: Pick<Item, "quantity" | "unit">): string {
  const qty = Number.isInteger(item.quantity) ? String(item.quantity) : item.quantity.toFixed(1);
  if (!item.unit) return qty;
  const lower = item.unit.trim().toLowerCase();
  if (!lower) return qty;
  let unit = item.unit.trim();
  if (item.quantity === 1 && UNIT_SINGULARS[lower]) unit = UNIT_SINGULARS[lower];
  else if (item.quantity !== 1 && UNIT_PLURALS[lower]) unit = UNIT_PLURALS[lower];
  return `${qty} ${unit}`;
}

/**
 * Builds the shopping list from bought restock cards, low-stock items, and items
 * expiring within two days. A bought restock card replaces that item's auto row.
 */
export function buildShoppingList(
  items: Item[],
  now: Date,
  restock: RestockState = emptyRestockState(),
): ShoppingItem[] {
  const list: ShoppingItem[] = [];
  const current = pruneRestockState(restock, items, now);
  const queued = new Set(current.purchases.map((purchase) => purchase.itemId));
  for (const item of pantryItems(items, now)) {
    if (queued.has(item.id)) continue;
    const info = expiryInfo(item, now);
    const low = isLowStock(item);
    const expiring = info.state === "expired" || info.state === "urgent";
    if (!low && !expiring) continue;

    const reasons: string[] = [];
    if (low) {
      reasons.push(isOutOfStock(item) ? "Out of stock" : "Low stock");
    }
    if (info.state === "expired") reasons.push(info.label);
    else if (info.state === "urgent") reasons.push(info.label);

    const quantity = low ? suggestedRestockQuantity(item) : 1;
    list.push({
      key: item.id,
      title: item.title,
      quantity,
      unit: item.unit ?? null,
      group: low ? "low" : "use-first",
      reasons,
    });
  }
  for (const purchase of current.purchases) {
    const expiry = fromDateInputValue(purchase.newExpiry);
    const reasons = ["Restock card"];
    if (expiry) reasons.push(`New expiry ${formatShortDate(expiry)}`);
    list.push({
      key: `restock:${purchase.id}`,
      title: purchase.title,
      quantity: purchase.quantity,
      unit: purchase.unit,
      group: "restock",
      reasons,
      purchaseId: purchase.id,
    });
  }
  return list;
}

export function shoppingListText(list: ShoppingItem[]): string {
  if (list.length === 0) return "Daystack shopping list\nNothing to buy right now.";
  const lines = ["Daystack shopping list", ""];
  const restock = list.filter((item) => item.group === "restock");
  const low = list.filter((item) => item.group === "low");
  const useFirst = list.filter((item) => item.group === "use-first");
  const manual = list.filter((item) => item.group === "manual");
  const flag = (item: ShoppingItem) => (item.notFound ? " — Not found" : "");
  if (restock.length > 0) {
    lines.push("Restock");
    for (const item of restock) {
      lines.push(`- ${item.title} x${item.quantity}${item.unit ? ` ${item.unit}` : ""} (${item.reasons.join(", ")})${flag(item)}`);
    }
  }
  if (low.length > 0) {
    if (restock.length > 0) lines.push("");
    lines.push("Running low");
    for (const item of low) {
      lines.push(`- ${item.title} x${item.quantity}${item.unit ? ` ${item.unit}` : ""} (${item.reasons.join(", ")})${flag(item)}`);
    }
  }
  if (useFirst.length > 0) {
    if (restock.length > 0 || low.length > 0) lines.push("");
    lines.push("Use first, or replace");
    for (const item of useFirst) {
      lines.push(`- ${item.title} x${item.quantity}${item.unit ? ` ${item.unit}` : ""} (${item.reasons.join(", ")})${flag(item)}`);
    }
  }
  if (manual.length > 0) {
    if (restock.length > 0 || low.length > 0 || useFirst.length > 0) lines.push("");
    lines.push("Added by you");
    for (const item of manual) {
      lines.push(`- ${item.title} x${item.quantity}${item.unit ? ` ${item.unit}` : ""} (${item.reasons.join(", ")})${flag(item)}`);
    }
  }
  return lines.join("\n");
}

function titleHas(items: Item[], pattern: RegExp): boolean {
  return items.some((item) => pattern.test(item.title.toLowerCase()));
}

function displayName(title: string): string {
  return title.toLowerCase();
}

/** Simple, honest meal suggestions built only from what is actually expiring. */
export function buildMealIdeas(items: Item[], now: Date): MealIdea[] {
  const soon = useSoonItems(items, now);
  if (soon.length === 0) return [];
  const names = soon.slice(0, 4).map((item) => displayName(item.title));
  const uses = soon.slice(0, 4).map((item) => item.title);
  const hasEggs = titleHas(soon, /egg/);
  const hasMilk = titleHas(soon, /milk|cream|yogurt/);
  const hasMeat = titleHas(soon, /chicken|beef|pork|turkey|fish|salmon|tofu/);
  const hasBread = titleHas(soon, /bread|toast|tortilla|wrap|bagel/);
  const hasGrain = titleHas(soon, /rice|pasta|noodle|quinoa|couscous/);
  const hasGreens = titleHas(soon, /spinach|lettuce|kale|greens|herb/);
  const ideas: MealIdea[] = [];

  if (hasEggs && hasMeat) {
    ideas.push({
      title: "One-pan chicken & egg skillet",
      description: hasMilk
        ? "Brown the chicken, pour in beaten eggs with a splash of milk, and cook gently until just set. Add greens at the end if you have them."
        : "Brown the chicken, pour in beaten eggs, and cook gently until just set. Add greens at the end if you have them.",
      minutes: 20,
      uses,
    });
  } else if (hasEggs) {
    ideas.push({
      title: hasMilk ? "Pantry frittata" : "Use-it-up scramble",
      description: hasMilk
        ? "Whisk the eggs with a splash of milk, fold in anything chopped, and cook low and slow until set."
        : "Scramble the eggs with anything chopped, and cook low and slow until just set.",
      minutes: 15,
      uses,
    });
  }

  if (hasBread) {
    ideas.push({
      title: "Toasted rescue sandwich",
      description: "Toast the bread and layer on whatever needs finishing. Press it in a hot pan for a minute until crisp.",
      minutes: 10,
      uses,
    });
  }

  if (hasGrain) {
    ideas.push({
      title: "Clean-out fried rice",
      description: `Toss the grains with ${names.filter((n) => !/rice|pasta|noodle|quinoa|couscous/.test(n)).join(" and ") || "chopped leftovers"} in a hot pan. Season with soy sauce or salt and top with a fried egg if you have one.`,
      minutes: 15,
      uses,
    });
  }

  if (!hasMeat && !hasEggs && (hasGreens || soon.length >= 2)) {
    ideas.push({
      title: "Roasted use-it-up tray",
      description: `Chop ${names.slice(0, 3).join(", ")} into similar-sized pieces, toss with oil and salt, and roast at 220°C / 425°F until tender.`,
      minutes: 25,
      uses,
    });
  }

  if (ideas.length === 0) {
    ideas.push({
      title: "Use-it-up skillet",
      description: `Cook ${names.slice(0, 3).join(", ")} together in one pan with oil, salt, and pepper. Taste as you go and finish with whatever sauce you have.`,
      minutes: 20,
      uses,
    });
  }

  if (ideas.length === 1) {
    ideas.push({
      title: "low-effort use-it-up bowl",
      description: `Warm ${names.slice(0, 3).join(", ")} and serve everything in one bowl with a drizzle of oil and a pinch of salt.`,
      minutes: 12,
      uses,
    });
  }

  return ideas.map((idea, index) =>
    index === 1 ? { ...idea, title: idea.title.charAt(0).toUpperCase() + idea.title.slice(1) } : idea,
  );
}
