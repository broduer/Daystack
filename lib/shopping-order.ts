import { z } from "zod";
import { deepEqual } from "./deep-equal";
import type { PantryDataState } from "./pantry-actions";
import type { ShoppingItem } from "./pantry";

export const SHOPPING_ORDER_STORAGE_KEY = "daystack:shopping-order:v1";

export const SHOPPING_SECTIONS = [
  { id: "produce", title: "Produce" },
  { id: "dairy", title: "Dairy" },
  { id: "frozen", title: "Frozen" },
  { id: "bakery", title: "Bakery" },
  { id: "pantry", title: "Pantry" },
  { id: "drinks", title: "Drinks" },
  { id: "household", title: "Household" },
  { id: "other", title: "Other" },
] as const;

export type ShoppingSectionId = (typeof SHOPPING_SECTIONS)[number]["id"];

export const DEFAULT_SHOPPING_SECTION_ORDER: readonly ShoppingSectionId[] =
  SHOPPING_SECTIONS.map((section) => section.id);

const SECTION_IDS = new Set<string>(DEFAULT_SHOPPING_SECTION_ORDER);
const MAX_ASSIGNMENTS = 500;
const MAX_KEY_LENGTH = 160;

export type ShoppingRowOrder = Partial<Record<ShoppingSectionId, string[]>>;

export interface ShoppingOrderState {
  version: 1;
  enabled: boolean;
  /** Every known section, in shop order. */
  sections: ShoppingSectionId[];
  /** Optional per-row section overrides, keyed by shopping row key. */
  assignments: Record<string, ShoppingSectionId>;
  /** Optional row order inside each section, keyed by shopping row key. */
  rowOrder?: ShoppingRowOrder;
}

/** Backup schema for the local shop order and row order. */
export const shoppingOrderBackupSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean(),
  sections: z.array(z.string().max(40)).max(20),
  assignments: z.record(z.string(), z.string()).optional(),
  rowOrder: z.record(z.string(), z.array(z.string())).optional(),
});

export interface ShoppingOrderChange {
  before: ShoppingOrderState;
  after: ShoppingOrderState;
}

export interface ShoppingSectionGroup {
  id: ShoppingSectionId;
  title: string;
  items: ShoppingItem[];
}

const SECTION_TITLES = new Map<ShoppingSectionId, string>(
  SHOPPING_SECTIONS.map((section) => [section.id, section.title]),
);

/** Keyword groups checked in order; first word match wins. */
const SECTION_KEYWORDS: ReadonlyArray<{
  id: ShoppingSectionId;
  words: readonly string[];
}> = [
  {
    id: "household",
    words: [
      "soap",
      "shampoo",
      "conditioner",
      "detergent",
      "cleaner",
      "bleach",
      "sponge",
      "tissue",
      "tissues",
      "toilet",
      "trash",
      "foil",
      "wrap",
      "battery",
      "batteries",
      "bulb",
      "bulbs",
      "candle",
      "towels",
      "towel",
      "mop",
      "broom",
      "toothpaste",
      "dish",
    ],
  },
  {
    id: "frozen",
    words: ["frozen", "popsicle", "popsicles"],
  },
  {
    id: "drinks",
    words: [
      "juice",
      "soda",
      "cola",
      "water",
      "tea",
      "coffee",
      "beer",
      "wine",
      "seltzer",
      "lemonade",
      "cider",
      "smoothie",
      "drink",
      "drinks",
      "kombucha",
    ],
  },
  {
    id: "dairy",
    words: [
      "milk",
      "cheese",
      "yogurt",
      "yoghurt",
      "butter",
      "cream",
      "egg",
      "eggs",
      "kefir",
      "curd",
      "paneer",
    ],
  },
  {
    id: "bakery",
    words: [
      "bread",
      "bagel",
      "bagels",
      "bun",
      "buns",
      "roll",
      "rolls",
      "tortilla",
      "tortillas",
      "pita",
      "croissant",
      "croissants",
      "muffin",
      "muffins",
      "cake",
      "loaf",
      "baguette",
      "sourdough",
    ],
  },
  {
    id: "pantry",
    words: [
      "rice",
      "pasta",
      "noodle",
      "noodles",
      "flour",
      "sugar",
      "salt",
      "oil",
      "cereal",
      "oats",
      "oatmeal",
      "sauce",
      "soup",
      "beans",
      "chickpeas",
      "lentils",
      "tuna",
      "canned",
      "can",
      "cans",
      "peanut",
      "jam",
      "honey",
      "spice",
      "spices",
      "vinegar",
      "cracker",
      "crackers",
      "chips",
      "snack",
      "snacks",
    ],
  },
  {
    id: "produce",
    words: [
      "apple",
      "apples",
      "banana",
      "bananas",
      "orange",
      "oranges",
      "lemon",
      "lemons",
      "lime",
      "limes",
      "berry",
      "berries",
      "strawberry",
      "strawberries",
      "blueberry",
      "blueberries",
      "grape",
      "grapes",
      "lettuce",
      "spinach",
      "kale",
      "tomato",
      "tomatoes",
      "potato",
      "potatoes",
      "onion",
      "onions",
      "garlic",
      "carrot",
      "carrots",
      "broccoli",
      "cucumber",
      "cucumbers",
      "pepper",
      "peppers",
      "avocado",
      "avocados",
      "mushroom",
      "mushrooms",
      "fruit",
      "vegetable",
      "vegetables",
      "salad",
      "herb",
      "herbs",
      "cilantro",
      "parsley",
      "zucchini",
      "celery",
      "corn",
      "peach",
      "peaches",
      "pear",
      "pears",
      "mango",
      "pineapple",
      "melon",
    ],
  },
];

function isSectionId(value: unknown): value is ShoppingSectionId {
  return typeof value === "string" && SECTION_IDS.has(value);
}

export function shoppingSectionTitle(id: ShoppingSectionId): string {
  return SECTION_TITLES.get(id) ?? "Other";
}

export function emptyShoppingOrder(): ShoppingOrderState {
  return {
    version: 1,
    enabled: false,
    sections: [...DEFAULT_SHOPPING_SECTION_ORDER],
    assignments: {},
    rowOrder: {},
  };
}

/** Keeps every known section once, in the given order, then appends missing ones. */
export function normalizeShoppingSections(value: unknown): ShoppingSectionId[] {
  const result: ShoppingSectionId[] = [];
  const seen = new Set<ShoppingSectionId>();
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (!isSectionId(entry) || seen.has(entry)) continue;
      seen.add(entry);
      result.push(entry);
    }
  }
  for (const id of DEFAULT_SHOPPING_SECTION_ORDER) {
    if (!seen.has(id)) result.push(id);
  }
  return result;
}

export function normalizeShoppingAssignments(
  value: unknown,
): Record<string, ShoppingSectionId> {
  const result: Record<string, ShoppingSectionId> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  let count = 0;
  for (const [rawKey, rawSection] of Object.entries(value)) {
    if (count >= MAX_ASSIGNMENTS) break;
    const key = rawKey.trim();
    if (!key || key.length > MAX_KEY_LENGTH || !isSectionId(rawSection)) continue;
    result[key] = rawSection;
    count += 1;
  }
  return result;
}

export function normalizeShoppingRowOrder(value: unknown): ShoppingRowOrder {
  const result: ShoppingRowOrder = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  let total = 0;
  for (const id of DEFAULT_SHOPPING_SECTION_ORDER) {
    const raw = (value as Record<string, unknown>)[id];
    if (!Array.isArray(raw)) continue;
    const seen = new Set<string>();
    const keys: string[] = [];
    for (const entry of raw) {
      if (total >= MAX_ASSIGNMENTS) break;
      if (typeof entry !== "string") continue;
      const key = entry.trim();
      if (!key || key.length > MAX_KEY_LENGTH || seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
      total += 1;
    }
    if (keys.length > 0) result[id] = keys;
  }
  return result;
}

export function normalizeShoppingOrder(state: ShoppingOrderState): ShoppingOrderState {
  return {
    version: 1,
    enabled: state.enabled === true,
    sections: normalizeShoppingSections(state.sections),
    assignments: normalizeShoppingAssignments(state.assignments),
    rowOrder: normalizeShoppingRowOrder(state.rowOrder),
  };
}

/** Normalizes an untrusted stored object into a safe shop order. */
export function parseShoppingOrderValue(value: unknown): ShoppingOrderState {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return emptyShoppingOrder();
  }
  const record = value as Record<string, unknown>;
  if (record.version !== 1) return emptyShoppingOrder();
  return normalizeShoppingOrder({
    version: 1,
    enabled: record.enabled === true,
    sections: normalizeShoppingSections(record.sections),
    assignments: normalizeShoppingAssignments(record.assignments),
    rowOrder: normalizeShoppingRowOrder(record.rowOrder),
  });
}

/** Parses the stored shop order. Bad or missing values fall back to the plain list. */
export function parseShoppingOrder(raw: string | null): ShoppingOrderState {
  if (!raw) return emptyShoppingOrder();
  try {
    return parseShoppingOrderValue(JSON.parse(raw));
  } catch {
    return emptyShoppingOrder();
  }
}

export function serializeShoppingOrder(state: ShoppingOrderState): string {
  return JSON.stringify(normalizeShoppingOrder(state));
}

/** Guess one simple section from a row title. */
export function classifyShoppingTitle(title: string): ShoppingSectionId {
  const text = ` ${title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  if (text.includes(" peanut butter ")) return "pantry";
  if (text.includes(" ice cream ")) return "frozen";
  for (const rule of SECTION_KEYWORDS) {
    if (rule.words.some((word) => text.includes(` ${word} `))) return rule.id;
  }
  return "other";
}

/** The section for a shopping row: its saved override, else its title keywords. */
export function shoppingSectionForItem(
  item: Pick<ShoppingItem, "key" | "title">,
  assignments: Record<string, ShoppingSectionId> = {},
): ShoppingSectionId {
  const assigned = assignments[item.key];
  if (assigned && isSectionId(assigned)) return assigned;
  return classifyShoppingTitle(item.title);
}

/** Applies saved row order to one section's rows, then keeps the rest in source order. */
function orderSectionRows(items: ShoppingItem[], keys: string[] | undefined): ShoppingItem[] {
  if (!keys || keys.length === 0) return items;
  const rank = new Map(keys.map((key, index) => [key, index]));
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => {
      const leftRank = rank.get(left.item.key);
      const rightRank = rank.get(right.item.key);
      if (leftRank === undefined && rightRank === undefined) return left.index - right.index;
      if (leftRank === undefined) return 1;
      if (rightRank === undefined) return -1;
      return leftRank - rightRank;
    })
    .map((entry) => entry.item);
}

/** Non-empty groups in the saved shop order, with row order inside each group. */
export function buildShoppingSectionGroups(
  list: readonly ShoppingItem[],
  order: ShoppingOrderState,
): ShoppingSectionGroup[] {
  const normalized = normalizeShoppingOrder(order);
  const grouped = new Map<ShoppingSectionId, ShoppingItem[]>();
  for (const id of normalized.sections) grouped.set(id, []);
  for (const item of list) {
    const section = shoppingSectionForItem(item, normalized.assignments);
    grouped.get(section)?.push(item);
  }
  const groups: ShoppingSectionGroup[] = [];
  for (const id of normalized.sections) {
    const items = orderSectionRows(grouped.get(id) ?? [], normalized.rowOrder?.[id]);
    if (items.length > 0) groups.push({ id, title: shoppingSectionTitle(id), items });
  }
  return groups;
}

/** Moves one row one step up or down inside its section and returns a normalized copy. */
export function moveShoppingRow(
  order: ShoppingOrderState,
  list: readonly ShoppingItem[],
  sectionId: ShoppingSectionId,
  rowKey: string,
  direction: -1 | 1,
): ShoppingOrderState {
  const normalized = normalizeShoppingOrder(order);
  if (!isSectionId(sectionId)) return normalized;
  const sectionItems = orderSectionRows(
    list.filter((item) => shoppingSectionForItem(item, normalized.assignments) === sectionId),
    normalized.rowOrder?.[sectionId],
  );
  const index = sectionItems.findIndex((item) => item.key === rowKey);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= sectionItems.length) return normalized;
  const keys = sectionItems.map((item) => item.key);
  [keys[index], keys[target]] = [keys[target], keys[index]];
  return normalizeShoppingOrder({
    ...normalized,
    rowOrder: { ...(normalized.rowOrder ?? {}), [sectionId]: keys },
  });
}

/** Moves one section one step up or down and returns a normalized copy. */
export function moveShoppingSection(
  order: ShoppingOrderState,
  sectionId: ShoppingSectionId,
  direction: -1 | 1,
): ShoppingOrderState {
  const normalized = normalizeShoppingOrder(order);
  const index = normalized.sections.indexOf(sectionId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= normalized.sections.length) return normalized;
  const sections = [...normalized.sections];
  [sections[index], sections[target]] = [sections[target], sections[index]];
  return { ...normalized, sections };
}

/** Plain list text in saved section order, matching the Copy shopping list style. */
export function shoppingListTextForOrder(
  list: readonly ShoppingItem[],
  order: ShoppingOrderState,
): string {
  if (!order.enabled) return "";
  const lines = ["Daystack shopping list", ""];
  const groups = buildShoppingSectionGroups(list, order);
  for (const group of groups) {
    if (lines.length > 2) lines.push("");
    lines.push(group.title);
    for (const item of group.items) {
      const flag = item.notFound ? " — Not found" : "";
      lines.push(
        `- ${item.title} x${item.quantity}${item.unit ? ` ${item.unit}` : ""} (${item.reasons.join(", ")})${flag}`,
      );
    }
  }
  return lines.join("\n");
}

/** Saves a new shop order once and returns the before/after copy for Undo. */
export function applyShoppingOrderChange(
  data: PantryDataState,
  next: ShoppingOrderState,
): { data: PantryDataState; change: ShoppingOrderChange } | null {
  const before = normalizeShoppingOrder(data.shoppingOrder ?? emptyShoppingOrder());
  const after = normalizeShoppingOrder(next);
  if (deepEqual(before, after)) return null;
  return {
    data: { ...data, shoppingOrder: after },
    change: { before, after },
  };
}

export function isShoppingOrderChangeUsable(
  data: PantryDataState,
  change: ShoppingOrderChange,
): boolean {
  return deepEqual(
    normalizeShoppingOrder(data.shoppingOrder ?? emptyShoppingOrder()),
    normalizeShoppingOrder(change.after),
  );
}

/** Puts the shop order back to before the saved change, or null when it moved on. */
export function undoShoppingOrderChange(
  data: PantryDataState,
  change: ShoppingOrderChange,
): PantryDataState | null {
  if (!isShoppingOrderChangeUsable(data, change)) return null;
  return { ...data, shoppingOrder: normalizeShoppingOrder(change.before) };
}
