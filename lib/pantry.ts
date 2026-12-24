import type { Item } from "./types";
import { calendarDayDiff, expiryLabel, parseIso } from "./dates";
import { isItemActive } from "./stack";

export type ExpiryState = "expired" | "urgent" | "soon" | "week" | "fresh" | "none";

export interface ExpiryInfo {
  state: ExpiryState;
  days: number | null;
  label: string;
}

export interface ShoppingItem {
  key: string;
  title: string;
  quantity: number;
  unit: string | null;
  group: "low" | "use-first";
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

/** Items you still have that should be used in the next three days and are not already expired. */
export function useSoonItems(items: Item[], now: Date): Item[] {
  return stockedPantryItems(items, now).filter((item) => {
    const days = daysUntilExpiry(item, now);
    return days !== null && days >= 0 && days <= 3;
  });
}

export function expiredItems(items: Item[], now: Date): Item[] {
  return stockedPantryItems(items, now).filter((item) => {
    const days = daysUntilExpiry(item, now);
    return days !== null && days < 0;
  });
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
 * Builds the shopping list from low-stock items and items expiring within two days.
 * Low-stock items come first; urgent expiring items are listed as "use first or replace".
 */
export function buildShoppingList(items: Item[], now: Date): ShoppingItem[] {
  const list: ShoppingItem[] = [];
  for (const item of pantryItems(items, now)) {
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

    const threshold = lowStockThreshold(item);
    const quantity = low ? Math.max(1, Math.ceil(threshold + 1 - item.quantity)) : 1;
    list.push({
      key: item.id,
      title: item.title,
      quantity,
      unit: item.unit ?? null,
      group: low ? "low" : "use-first",
      reasons,
    });
  }
  return list;
}

export function shoppingListText(list: ShoppingItem[]): string {
  if (list.length === 0) return "Daystack shopping list\nNothing to buy right now.";
  const lines = ["Daystack shopping list", ""];
  const low = list.filter((item) => item.group === "low");
  const useFirst = list.filter((item) => item.group === "use-first");
  if (low.length > 0) {
    lines.push("Running low");
    for (const item of low) {
      lines.push(`- ${item.title} x${item.quantity}${item.unit ? ` ${item.unit}` : ""} (${item.reasons.join(", ")})`);
    }
  }
  if (useFirst.length > 0) {
    if (low.length > 0) lines.push("");
    lines.push("Use first, or replace");
    for (const item of useFirst) {
      lines.push(`- ${item.title} x${item.quantity}${item.unit ? ` ${item.unit}` : ""} (${item.reasons.join(", ")})`);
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
