import { z } from "zod";
import {
  CATEGORIES,
  REPEAT_CYCLES,
  type Category,
  type ItemDraft,
  type ParseEngine,
  type ParseOutcome,
  type RepeatCycle,
} from "./types";
import {
  addDays,
  addMonths,
  dayLabel,
  endOfDay,
  nextWeekday,
  normalizeDueTime,
  startOfDay,
  weekdayNextWeek,
} from "./dates";

export const GROCERY_RECEIPT_TEXT = [
  "Fresh Mart run",
  "Milk 1 L $4.50 exp tomorrow",
  "Eggs 6 ct $5.20 expires in 3 days",
  "Chicken breast 1 pack $9.80 use today",
  "Spinach 1 bag $3.20 exp in 2 days",
  "Total $22.70",
].join("\n");

export const DUMP_EXAMPLES = [
  {
    id: "receipt",
    label: "Grocery receipt",
    hint: "Milk, eggs, chicken, spinach",
    kind: "receipt",
    text: GROCERY_RECEIPT_TEXT,
  },
  {
    id: "bill",
    label: "Electric bill",
    hint: "$142 due Friday",
    kind: "text",
    text: "Electric bill $142 due Friday",
  },
  {
    id: "errand",
    label: "Furnace filter",
    hint: "Buy at Home Depot",
    kind: "text",
    text: "Buy furnace filter at Home Depot",
  },
  {
    id: "renewal",
    label: "Car registration",
    hint: "$89, renews next Tuesday",
    kind: "text",
    text: "Car registration $89 renews next Tuesday",
  },
] as const;

export type DumpExampleId = (typeof DUMP_EXAMPLES)[number]["id"];

/* -------------------------------------------------------------------------- */
/* Validation                                                                 */
/* -------------------------------------------------------------------------- */

const nullableText = z
  .string()
  .nullish()
  .transform((value) => {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  });

export const itemDraftSchema = z.object({
  title: z.string().trim().min(1).max(160),
  category: z.enum(CATEGORIES),
  nextAction: z
    .string()
    .trim()
    .max(240)
    .optional()
    .transform((value) => value || "Take the next small step"),
  dueAt: nullableText,
  dueTime: z
    .string()
    .nullish()
    .transform((value) => normalizeDueTime(value)),
  expiresAt: nullableText,
  amount: z.coerce.number().finite().min(0).max(1_000_000).nullish(),
  effortMins: z.coerce.number().finite().min(1).max(480).optional(),
  locationHint: nullableText,
  repeatCycle: z.enum(REPEAT_CYCLES).optional(),
  quantity: z.coerce.number().finite().min(0).max(999).optional(),
  confidence: z.coerce.number().finite().min(0).max(1).optional(),
  unit: nullableText,
  lowStockThreshold: z.coerce.number().finite().min(0).max(99).nullish(),
  estimatedValue: z.coerce.number().finite().min(0).max(1_000_000).nullish(),
});

const rawDraftSchema = z.object({
  title: z.string(),
  category: z.enum(CATEGORIES),
  nextAction: z.string().optional(),
  dueAt: z.string().nullish(),
  dueTime: z.string().nullish(),
  expiresAt: z.string().nullish(),
  amount: z.union([z.number(), z.string()]).nullish(),
  effortMins: z.union([z.number(), z.string()]).optional(),
  locationHint: z.string().nullish(),
  repeatCycle: z.enum(REPEAT_CYCLES).optional(),
  quantity: z.union([z.number(), z.string()]).optional(),
  confidence: z.union([z.number(), z.string()]).optional(),
  unit: z.string().nullish(),
  lowStockThreshold: z.union([z.number(), z.string()]).nullish(),
  estimatedValue: z.union([z.number(), z.string()]).nullish(),
});

export const parseOutcomeSchema = z.object({
  engine: z.enum(["ai", "mock"]),
  items: z.array(itemDraftSchema).max(20),
  notice: z.string().optional(),
});

function finiteOr(value: unknown, fallback: number): number {
  const num = typeof value === "string" ? Number(value) : value;
  return typeof num === "number" && Number.isFinite(num) ? num : fallback;
}

function validIsoOrNull(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Cleans and clamps any parsed or AI-produced draft before it reaches local storage. */
export function normalizeDraft(input: unknown): ItemDraft | null {
  const parsed = rawDraftSchema.safeParse(input);
  if (!parsed.success) return null;
  const raw = parsed.data;
  const title = raw.title.replace(/\s+/g, " ").trim().slice(0, 160);
  if (!title) return null;
  const category: Category = raw.category;
  const repeatCycle: RepeatCycle = raw.repeatCycle ?? "none";
  const nextAction = (raw.nextAction ?? "").replace(/\s+/g, " ").trim().slice(0, 240);
  const amountRaw = finiteOr(raw.amount, Number.NaN);
  const estimatedRaw = finiteOr(raw.estimatedValue, Number.NaN);
  const thresholdRaw = finiteOr(raw.lowStockThreshold, Number.NaN);
  return {
    title,
    category,
    nextAction: nextAction || "Take the next small step",
    dueAt: validIsoOrNull(raw.dueAt),
    dueTime: normalizeDueTime(raw.dueTime),
    expiresAt: validIsoOrNull(raw.expiresAt),
    amount: Number.isFinite(amountRaw) ? Math.max(0, Math.round(amountRaw * 100) / 100) : null,
    effortMins: Math.min(480, Math.max(1, Math.round(finiteOr(raw.effortMins, 10)))),
    locationHint: raw.locationHint?.trim().slice(0, 80) || null,
    repeatCycle,
    quantity: Math.max(0, Math.round(finiteOr(raw.quantity, 1) * 100) / 100),
    confidence: Math.min(1, Math.max(0, finiteOr(raw.confidence, 0.75))),
    unit: raw.unit?.trim().slice(0, 24) || null,
    lowStockThreshold:
      category === "Food"
        ? Number.isFinite(thresholdRaw)
          ? Math.max(0, thresholdRaw)
          : 1
        : null,
    estimatedValue: Number.isFinite(estimatedRaw)
      ? Math.max(0, Math.round(estimatedRaw * 100) / 100)
      : category === "Food" && Number.isFinite(amountRaw)
        ? Math.max(0, Math.round(amountRaw * 100) / 100)
        : null,
  };
}

export function normalizeDrafts(input: unknown[]): ItemDraft[] {
  return input
    .map((entry) => normalizeDraft(entry))
    .filter((entry): entry is ItemDraft => entry !== null);
}

export function parseOutcomeFromUnknown(input: unknown): ParseOutcome | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const engine: ParseEngine = record.engine === "ai" ? "ai" : "mock";
  if (!Array.isArray(record.items)) return null;
  const items = normalizeDrafts(record.items);
  const notice = typeof record.notice === "string" ? record.notice : undefined;
  return { engine, items, ...(notice ? { notice } : {}) };
}

/* -------------------------------------------------------------------------- */
/* Mock parser                                                                */
/* -------------------------------------------------------------------------- */

const UNIT_ALIASES: Record<string, string> = {
  l: "L",
  liter: "L",
  liters: "L",
  litre: "L",
  litres: "L",
  ml: "mL",
  kg: "kg",
  g: "g",
  lb: "lb",
  lbs: "lb",
  oz: "oz",
  pack: "pack",
  packs: "pack",
  pk: "pack",
  ct: "ct",
  count: "ct",
  bag: "bag",
  bags: "bag",
  bunch: "bunch",
  bunches: "bunch",
  box: "box",
  boxes: "box",
  can: "can",
  cans: "can",
  bottle: "bottle",
  bottles: "bottle",
  carton: "carton",
  cartons: "carton",
  jar: "jar",
  jars: "jar",
  loaf: "loaf",
  loaves: "loaf",
  dozen: "dozen",
  pcs: "pcs",
  pc: "pc",
  piece: "pc",
  pieces: "pc",
};

const UNIT_PATTERN =
  "liters?|litres?|l|ml|kg|g|lb|lbs|oz|packs?|pk|ct|count|bags?|bunch(?:es)?|box(?:es)?|cans?|bottles?|cartons?|jars?|loaves|loaf|dozen|pcs|pc|pieces?";
const QTY_UNIT_RE = new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s*(${UNIT_PATTERN})\\b`, "i");

const LOCATION_ALIASES: Array<[string, string]> = [
  ["home depot", "Home Depot"],
  ["lowes", "Lowe's"],
  ["lowe's", "Lowe's"],
  ["trader joes", "Trader Joe's"],
  ["trader joe's", "Trader Joe's"],
  ["whole foods", "Whole Foods"],
  ["post office", "Post Office"],
  ["hardware store", "Hardware Store"],
  ["grocery store", "Grocery Store"],
  ["supermarket", "Supermarket"],
  ["doctor's office", "Doctor's Office"],
  ["dry cleaner", "Dry Cleaner"],
  ["apple store", "Apple Store"],
  ["best buy", "Best Buy"],
  ["rite aid", "Rite Aid"],
  ["car wash", "Car Wash"],
  ["walgreens", "Walgreens"],
  ["walmart", "Walmart"],
  ["target", "Target"],
  ["costco", "Costco"],
  ["kroger", "Kroger"],
  ["safeway", "Safeway"],
  ["aldi", "Aldi"],
  ["staples", "Staples"],
  ["ikea", "IKEA"],
  ["cvs", "CVS"],
  ["ups", "UPS"],
  ["fedex", "FedEx"],
  ["dmv", "DMV"],
  ["library", "Library"],
  ["pharmacy", "Pharmacy"],
  ["bank", "Bank"],
  ["mall", "Mall"],
  ["vet", "Vet"],
  ["gym", "Gym"],
  ["school", "School"],
  ["office", "Office"],
  ["home", "Home"],
  ["work", "Work"],
  ["online", "Online"],
].sort((a, b) => b[0].length - a[0].length) as Array<[string, string]>;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const LOCATION_RE = new RegExp(
  `\\b(?:at|from|near|to)\\s+(?:the\\s+)?(${LOCATION_ALIASES.map(([alias]) => escapeRegex(alias)).join("|")})\\b`,
  "i",
);

const KEYWORDS: Record<Exclude<Category, "Other">, string[]> = {
  Food: [
    "milk",
    "egg",
    "eggs",
    "chicken",
    "beef",
    "fish",
    "salmon",
    "tofu",
    "bread",
    "spinach",
    "lettuce",
    "cheese",
    "yogurt",
    "butter",
    "cream",
    "rice",
    "pasta",
    "noodles",
    "fruit",
    "apple",
    "apples",
    "banana",
    "bananas",
    "berries",
    "avocado",
    "tomato",
    "tomatoes",
    "onion",
    "onions",
    "potato",
    "potatoes",
    "carrot",
    "carrots",
    "vegetable",
    "vegetables",
    "veggie",
    "veggies",
    "grocery",
    "groceries",
    "pantry",
    "leftover",
    "leftovers",
    "seeds",
    "nuts",
    "oats",
    "flour",
    "sugar",
    "oil",
    "coffee",
    "juice",
    "cereal",
    "soup",
    "snack",
    "tortilla",
    "beans",
    "meal",
    "recipe",
    "freezer",
    "fridge",
    "cook",
  ],
  Money: [
    "bill",
    "invoice",
    "rent",
    "electric",
    "electricity",
    "utility",
    "utilities",
    "internet",
    "wifi",
    "wi-fi",
    "insurance",
    "registration",
    "renewal",
    "renew",
    "subscription",
    "tax",
    "taxes",
    "loan",
    "credit card",
    "mortgage",
    "payment",
    "pay",
    "premium",
    "tuition",
    "fee",
    "fine",
    "toll",
    "membership",
    "refund",
    "deposit",
    "bank",
  ],
  Home: [
    "furnace",
    "filter",
    "plants",
    "plant",
    "water plants",
    "laundry",
    "trash",
    "garbage",
    "recycling",
    "dishes",
    "vacuum",
    "mop",
    "clean",
    "tidy",
    "declutter",
    "organize",
    "sink",
    "repair",
    "fix",
    "light bulb",
    "bulb",
    "batteries",
    "smoke detector",
    "carpet",
    "sheets",
    "towels",
    "garage",
    "yard",
    "mow",
    "lawn",
    "kitchen",
    "bathroom",
    "bed",
  ],
  Errand: [
    "buy",
    "pick up",
    "pickup",
    "drop off",
    "dropoff",
    "return",
    "mail",
    "ship",
    "package",
    "parcel",
    "errand",
    "dmv",
    "oil change",
    "car wash",
    "dry clean",
    "donate",
    "library",
    "appointment",
    "schedule",
    "reserve",
    "order",
    "inspection",
  ],
  People: [
    "landlord",
    "reply",
    "text",
    "call",
    "email",
    "message",
    "mom",
    "dad",
    "mother",
    "father",
    "parent",
    "parents",
    "friend",
    "birthday",
    "anniversary",
    "gift",
    "rsvp",
    "invite",
    "thank",
    "family",
    "sister",
    "brother",
    "partner",
    "wife",
    "husband",
    "neighbor",
    "teacher",
    "coach",
    "boss",
    "coworker",
    "dentist",
    "doctor",
    "therapist",
    "kids",
    "son",
    "daughter",
    "grandma",
    "grandpa",
    "aunt",
    "uncle",
    "cousin",
    "catch up",
  ],
};

const MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const WEEKDAY_ALIASES: Record<string, number> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

const WEEKDAY_ALT =
  "monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun";
const MONTH_ALT =
  "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec";

const DATE_CORE_SOURCE = [
  "next\\s+(?:week|month)",
  `next\\s+(?:${WEEKDAY_ALT})`,
  `this\\s+(?:${WEEKDAY_ALT})`,
  `(?:${WEEKDAY_ALT})`,
  "today|tonight|tomorrow",
  "in\\s+(?:\\d+|a|an|one)\\s+(?:days?|weeks?|months?)",
  "\\d{4}-\\d{2}-\\d{2}",
  `(?:${MONTH_ALT})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?`,
  "\\d{1,2}\\/\\d{1,2}(?:\\/\\d{2,4})?",
  "the\\s+\\d{1,2}(?:st|nd|rd|th)",
].join("|");

// Used to split a single line that clearly holds several dated or priced items.
const STRONG_CLAUSE_RE = new RegExp(
  [
    "\\$\\s*\\d",
    "\\d+\\s*(?:dollars?|bucks?|usd)",
    "\\b(?:expires?|expiring|exp|use\\s+by|use\\s+before|best\\s+before|due|renews?|renewing|pay\\s+by|tomorrow|tonight|today)\\b",
    "\\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thur|thu|fri|sat|sun)\\b",
    "\\b\\d{4}-\\d{2}-\\d{2}\\b",
    "\\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\\.?\\s+\\d{1,2}\\b",
    "\\bin\\s+(?:\\d+|a|an|one)\\s+(?:days?|weeks?|months?)\\b",
  ].join("|"),
  "i",
);

const EXPIRY_CUE_RE =
  /(?:^|\s)(expires?|expiring|exp|use\s+by|use\s+before|best\s+before|use)\s*$/i;
const DUE_CUE_RE =
  /(?:^|\s)(due|renews?|renewing|renewal|pay\s+by|pay|by|before|on)\s*$/i;

type DateKind = "due" | "expiry";
type CueKind = DateKind | null;

interface DateMention {
  date: Date;
  kind: DateKind | null;
  removalStart: number;
  removalEnd: number;
}

function parseDateCore(core: string, now: Date): Date | null {
  const value = core.trim().toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ");
  const today = startOfDay(now);

  if (value === "today" || value === "tonight") return today;
  if (value === "tomorrow") return addDays(today, 1);
  if (value === "next week") return addDays(today, 7);
  if (value === "next month") return addMonths(today, 1);

  const weekdayMatch = /^(next|this)?\s*([a-z]+)$/.exec(value);
  if (weekdayMatch && weekdayMatch[2] in WEEKDAY_ALIASES) {
    const modifier = weekdayMatch[1];
    const weekday = WEEKDAY_ALIASES[weekdayMatch[2]];
    if (modifier === "next") return weekdayNextWeek(now, weekday);
    return nextWeekday(now, weekday, true);
  }

  const inMatch = /^in\s+(\d+|a|an|one)\s+(days?|weeks?|months?)$/.exec(value);
  if (inMatch) {
    const amount = /^\d+$/.test(inMatch[1]) ? Number(inMatch[1]) : 1;
    if (inMatch[2].startsWith("day")) return addDays(today, amount);
    if (inMatch[2].startsWith("week")) return addDays(today, amount * 7);
    return addMonths(today, amount);
  }

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (isoMatch) {
    const date = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    if (
      date.getFullYear() === Number(isoMatch[1]) &&
      date.getMonth() === Number(isoMatch[2]) - 1 &&
      date.getDate() === Number(isoMatch[3])
    ) {
      return date;
    }
    return null;
  }

  const monthMatch = new RegExp(`^(${MONTH_ALT})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(\\d{4})?$`).exec(value);
  if (monthMatch) {
    const month = MONTHS[monthMatch[1]];
    const day = Number(monthMatch[2]);
    const explicitYear = monthMatch[3] ? Number(monthMatch[3]) : null;
    let year = explicitYear ?? today.getFullYear();
    const make = (y: number) => new Date(y, month, day);
    let date = make(year);
    if (date.getMonth() !== month || date.getDate() !== day) return null;
    if (!explicitYear && date.getTime() < today.getTime()) {
      year += 1;
      date = make(year);
    }
    return date;
  }

  // Ordinal dates such as "due on the 1st" mean the next matching day of the month.
  const ordinalMatch = /^(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)$/.exec(value);
  if (ordinalMatch) {
    const day = Number(ordinalMatch[1]);
    if (day < 1 || day > 31) return null;
    for (let offset = 0; offset < 24; offset += 1) {
      const candidate = new Date(today.getFullYear(), today.getMonth() + offset, day);
      if (candidate.getDate() !== day) continue;
      if (candidate.getTime() >= today.getTime()) return candidate;
    }
    return null;
  }

  const slashMatch = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(value);
  if (slashMatch) {
    const month = Number(slashMatch[1]) - 1;
    const day = Number(slashMatch[2]);
    let year = slashMatch[3] ? Number(slashMatch[3]) : today.getFullYear();
    if (slashMatch[3] && slashMatch[3].length === 2) year += 2000;
    let date = new Date(year, month, day);
    if (date.getMonth() !== month || date.getDate() !== day) return null;
    if (!slashMatch[3] && date.getTime() < today.getTime()) {
      date = new Date(year + 1, month, day);
    }
    return date;
  }

  return null;
}

function findDateMention(text: string, now: Date): DateMention | null {
  const re = new RegExp(DATE_CORE_SOURCE, "gi");
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    // Skip words that only start with a weekday or date token (monthly, sunflower, fried).
    const before = match.index > 0 ? text[match.index - 1] : "";
    if (before && /[a-z0-9]/i.test(before)) continue;
    const afterIndex = match.index + match[0].length;
    const after = afterIndex < text.length ? text[afterIndex] : "";
    if (after && /[a-z0-9]/i.test(after)) continue;
    const core = match[0];
    const date = parseDateCore(core, now);
    if (!date) continue;
    const prefix = text.slice(0, match.index);
    let cueKind: CueKind = null;
    let removalStart = match.index;
    const expiryCue = EXPIRY_CUE_RE.exec(prefix);
    if (expiryCue) {
      cueKind = "expiry";
      const trimmed = expiryCue[0].replace(/\s+$/, "");
      removalStart = match.index - trimmed.length;
    } else {
      const dueCue = DUE_CUE_RE.exec(prefix);
      if (dueCue) {
        cueKind = "due";
        const trimmed = dueCue[0].replace(/\s+$/, "");
        removalStart = match.index - trimmed.length;
      }
    }
    return {
      date,
      kind: cueKind,
      removalStart: Math.max(0, removalStart),
      removalEnd: match.index + core.length,
    };
  }
  return null;
}

interface MoneyMention {
  amount: number;
  start: number;
  end: number;
}

function findMoneyMention(text: string): MoneyMention | null {
  const matches: MoneyMention[] = [];
  const dollar = /(?:\$|usd\s*)\s*(\d[\d,]*(?:\.\d{1,2})?)/gi;
  let m: RegExpExecArray | null;
  while ((m = dollar.exec(text)) !== null) {
    const amount = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(amount)) matches.push({ amount, start: m.index, end: m.index + m[0].length });
  }
  const words = /(\d[\d,]*(?:\.\d{1,2})?)\s*(?:dollars?|bucks?|usd)\b/gi;
  while ((m = words.exec(text)) !== null) {
    const amount = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(amount)) matches.push({ amount, start: m.index, end: m.index + m[0].length });
  }
  if (matches.length === 0) return null;
  matches.sort((a, b) => a.start - b.start);
  return matches[0];
}

interface LocationMention {
  location: string;
  start: number;
  end: number;
}

function findLocation(text: string): LocationMention | null {
  const known = LOCATION_RE.exec(text);
  if (known) {
    const alias = known[1].toLowerCase();
    const canonical =
      LOCATION_ALIASES.find(([key]) => key === alias)?.[1] ?? known[1].replace(/\b\w/g, (c) => c.toUpperCase());
    if (alias === "online") {
      return { location: canonical, start: known.index, end: known.index + known[0].length };
    }
    return { location: canonical, start: known.index, end: known.index + known[0].length };
  }
  const online = /\b(?:online|on the website|via the app|on the app)\b/i.exec(text);
  if (online) {
    return { location: "Online", start: online.index, end: online.index + online[0].length };
  }
  const proper = /\b(?:at|from)\s+([A-Z][\w'&.-]*(?:\s+[A-Z][\w'&.-]*){0,2})/.exec(text);
  if (proper) {
    return {
      location: proper[1].trim(),
      start: proper.index,
      end: proper.index + proper[0].length,
    };
  }
  return null;
}

function removeRange(text: string, start: number, end: number): string {
  return `${text.slice(0, start)} ${text.slice(end)}`.replace(/\s+/g, " ").trim();
}

function cleanPhrase(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—•*:,.]+|[\s\-–—:,.]+$/g, "")
    .trim();
}

function stripLeadingFiller(text: string): string {
  let current = text.trim();
  const filler =
    /^(?:hey|hi|ok|okay|so|um+|please|pls|don'?t forget(?: to)?|remember(?: to)?|i need to|i have to|i should|i must|i need|need to|remind me to|todo:?|to do:?)[\s,:]+/i;
  let guard = 0;
  while (filler.test(current) && guard < 4) {
    current = current.replace(filler, "");
    guard += 1;
  }
  return current.trim();
}

function scoreKeywords(lower: string, keywords: string[]): number {
  let score = 0;
  for (const keyword of keywords) {
    const pattern = new RegExp(`(?:^|[^a-z])${escapeRegex(keyword)}(?:$|[^a-z])`, "i");
    if (pattern.test(lower)) score += 1;
  }
  return score;
}

const PURCHASE_VERBS = /^(?:buy|pick\s*up|pickup|drop\s*off|dropoff|grab|get|order|collect|return|mail|ship|take|renew|pay)\b/i;
const COMMUNICATION_VERBS = /^(?:call|text|email|reply|message|ask|thank|invite|wish|check in|catch up|talk|speak|meet)\b/i;
const HOME_ACTION_VERBS = /^(?:water|clean|fix|replace|change|vacuum|mop|do|wash|tidy|organize|declutter|mow|take|empty|wipe|dust|check|test|swap|repair)\b/i;

function categorize(text: string, locationHint: string | null): Category {
  const lower = text.toLowerCase();
  const people = scoreKeywords(lower, KEYWORDS.People);
  const money = scoreKeywords(lower, KEYWORDS.Money);
  const food = scoreKeywords(lower, KEYWORDS.Food);
  const home = scoreKeywords(lower, KEYWORDS.Home);
  const errand = scoreKeywords(lower, KEYWORDS.Errand);
  const startsPurchase = PURCHASE_VERBS.test(lower);

  if (people >= 2 && people >= money && people >= food && people >= home) return "People";
  if (money >= 1 && money >= food && money >= home) return "Money";
  if (food >= 1) return "Food";
  if (startsPurchase && errand >= 1 && people < 2) return "Errand";
  if (home >= 1) return "Home";
  if (errand >= 1) return "Errand";
  if (people >= 1) return "People";
  if (locationHint) return "Errand";
  return "Other";
}

function smartTitle(text: string): string {
  let value = cleanPhrase(text);
  if (!value) return value;
  if (value === value.toUpperCase() && /[A-Z]{3,}/.test(value)) {
    value = value.toLowerCase();
  }
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function lowerFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function estimateEffort(lower: string, category: Category): number {
  if (/\bwater\b.*\bplants?\b/.test(lower)) return 2;
  if (/\b(?:call|text|reply|email|message|rsvp|thank|invite)\b/.test(lower)) return 5;
  if (/registration|passport|renew license|tax return|taxes\b|file tax/.test(lower)) return 15;
  if (/\b(?:pay|bill|rent|transfer|subscription)\b/.test(lower)) return 4;
  if (/\b(?:buy|pick\s*up|pickup|drop\s*off|return|order|store|shop|errand|filter)\b/.test(lower)) return 20;
  if (/\b(?:clean|vacuum|mop|laundry|tidy|organize|declutter|garage|yard|mow)\b/.test(lower)) return 30;
  if (/\b(?:cook|dinner|meal prep|bake)\b/.test(lower)) return 25;
  switch (category) {
    case "Food":
      return 10;
    case "Money":
      return 5;
    case "Home":
      return 15;
    case "Errand":
      return 15;
    case "People":
      return 5;
    default:
      return 10;
  }
}

function detectRepeatCycle(lower: string, category: Category): RepeatCycle {
  if (/furnace filter|air filter|hvac filter|water filter/.test(lower)) return "quarterly";
  if (/\b(?:every\s+other\s+week|biweekly|bi-weekly|fortnight|every\s+two\s+weeks|every\s+2\s+weeks|every\s+14\s+days)\b/.test(lower))
    return "biweekly";
  if (/\b(?:every\s+3\s+months|every\s+three\s+months|quarterly|every\s+90\s+days)\b/.test(lower)) return "quarterly";
  if (/\b(?:every\s+6\s+months|every\s+six\s+months|biannual|semi-?annual|twice\s+a\s+year)\b/.test(lower))
    return "biannual";
  if (/\b(?:daily|every\s+day)\b/.test(lower)) return "daily";
  if (/\b(?:weekly|every\s+week|each\s+week)\b/.test(lower)) return "weekly";
  if (/\b(?:monthly|every\s+month|each\s+month)\b/.test(lower)) return "monthly";
  if (/\b(?:yearly|every\s+year|annually|each\s+year)\b/.test(lower)) return "yearly";
  if (/\bwater\b.*\bplants?\b/.test(lower)) return "weekly";
  if (category === "Money") {
    if (/car registration|vehicle registration|registration renewal|passport|annual/.test(lower)) return "yearly";
    if (
      /\b(?:rent|electric(?:ity)?|water\s+bill|internet|wifi|wi-fi|phone\s+bill|utility|utilities|subscription|membership|insurance|mortgage|loan\s+payment)\b/.test(
        lower,
      )
    ) {
      return "monthly";
    }
  }
  return "none";
}

function foodNextAction(title: string, expires: Date | null, now: Date): string {
  const name = lowerFirst(title);
  if (!expires) return `Add ${name} to a meal this week`;
  const days = Math.round((startOfDay(expires).getTime() - startOfDay(now).getTime()) / 86_400_000);
  if (days < 0) return `Check ${name} and toss it if spoiled`;
  if (days === 0) return `Use or cook ${name} today`;
  if (days === 1) return `Use ${name} before tomorrow night`;
  if (days <= 3) return `Plan a meal with ${name} in the next ${days} days`;
  return `Use ${name} before ${dayLabel(expires, now).toLowerCase()}`;
}

function moneyNextAction(title: string, cleanedLower: string): string {
  const lower = lowerFirst(title);
  if (/^renew\b/.test(cleanedLower)) return `Renew ${lower.replace(/^renew\s+/, "")}`;
  if (/^pay\b/.test(cleanedLower)) return `Pay ${lower.replace(/^pay\s+/, "")}`;
  // Keep the user's own verb for tasks like "Submit tax form" or "Call insurance".
  if (/^(?:submit|file|send|schedule|book|cancel|check|call|email|text|transfer|dispute|order|buy|pick\s+up)\b/i.test(cleanedLower)) {
    return smartTitle(title);
  }
  if (/registration|license|passport|renewal|subscription|membership/.test(lower)) return `Renew ${lower}`;
  if (/bill|rent|invoice|insurance|premium|electric|internet|phone|tuition|fee|fine|toll|loan|mortgage|tax/.test(lower)) {
    return `Pay ${lower}`;
  }
  return `Take care of ${lower}`;
}

function stripLeadingPattern(text: string, pattern: RegExp): string {
  return cleanPhrase(text.replace(pattern, ""));
}

function parseEntry(
  entry: string,
  now: Date,
  receiptLine = false,
): { draft: ItemDraft; hasAmount: boolean; hasDate: boolean } | null {
  let text = stripLeadingFiller(cleanPhrase(entry));
  if (!text) return null;

  const rawLower = text.toLowerCase();
  const money = findMoneyMention(text);
  let hasAmount = false;
  if (money) {
    text = removeRange(text, money.start, money.end);
    hasAmount = true;
  }

  const qtyMatch = QTY_UNIT_RE.exec(text);
  let quantity = 1;
  let unit: string | null = null;
  if (qtyMatch) {
    const parsedQty = Number(qtyMatch[1]);
    if (Number.isFinite(parsedQty) && parsedQty > 0 && parsedQty <= 999) quantity = parsedQty;
    unit = UNIT_ALIASES[qtyMatch[2].toLowerCase()] ?? qtyMatch[2].toLowerCase();
    text = removeRange(text, qtyMatch.index, qtyMatch.index + qtyMatch[0].length);
  }

  const dateMention = findDateMention(text, now);
  let explicitKind: DateKind | null = null;
  if (dateMention) {
    explicitKind = dateMention.kind;
    text = removeRange(text, dateMention.removalStart, dateMention.removalEnd);
  }

  const location = findLocation(text);
  let locationHint: string | null = null;
  if (location) {
    locationHint = location.location;
    text = removeRange(text, location.start, location.end);
  }

  // Remove leftover prepositions and duplicate punctuation after stripping phrases.
  text = cleanPhrase(
    text
      .replace(/\b(?:is|are|was|went|goes)\s*$/i, "")
      .replace(/(?:\s+(?:at|on|by|for|from|to|due|expires?|expiring|exp))+\s*$/i, "")
      .replace(/\s{2,}/g, " "),
  );
  if (!text) text = cleanPhrase(stripLeadingFiller(entry));

  const lower = text.toLowerCase();
  const category = categorize(text, locationHint);
  const hasDate = Boolean(dateMention);

  if (receiptLine && !hasAmount && !hasDate && !qtyMatch && !(category === "Food" && rawLower.length < 60)) {
    return null;
  }

  let kind: DateKind | null = explicitKind;
  if (dateMention && !kind) kind = category === "Food" ? "expiry" : "due";
  const dueAt = dateMention && kind === "due" ? endOfDay(dateMention.date).toISOString() : null;
  const expiresAt = dateMention && kind === "expiry" ? endOfDay(dateMention.date).toISOString() : null;

  let title = text;
  let nextAction = text;

  if (category === "Money") {
    title = stripLeadingPattern(text, /^(?:please\s+)?(?:pay|renew|sort\s+out|handle|take\s+care\s+of)\s+/i);
    if (!title) title = text;
    title = smartTitle(title);
    nextAction = moneyNextAction(title, lower);
  } else if (category === "Food") {
    const startsPurchase = /^(?:buy|get|pick\s*up|pickup|grab|order|collect)\b/i.test(lower);
    if (startsPurchase) {
      title = smartTitle(stripLeadingPattern(text, /^(?:buy|get|pick\s*up|pickup|grab|order|collect)\s+(?:a\s+|an\s+|the\s+|some\s+|my\s+)?/i) || text);
      nextAction = `${smartTitle(text)}${locationHint ? ` at ${locationHint}` : ""}`;
    } else {
      title = smartTitle(text);
      nextAction = /^(?:eat|cook|bake|make|finish|use)\b/i.test(lower)
        ? smartTitle(text)
        : foodNextAction(title, dateMention?.date ?? null, now);
    }
  } else if (category === "Errand") {
    const stripped = stripLeadingPattern(
      text,
      /^(?:buy|pick\s*up|pickup|drop\s*off|dropoff|grab|get|order|collect|return|mail|ship|take)\s+(?:(?:a|an|the|some|my)\s+)?/i,
    );
    title = smartTitle(stripped || text);
    if (PURCHASE_VERBS.test(lower)) {
      // Keep the original action verb but do not repeat location if none was found.
      nextAction = `${smartTitle(text)}${locationHint ? ` at ${locationHint}` : ""}`;
    } else {
      nextAction = locationHint
        ? `Pick up ${lowerFirst(title)} at ${locationHint}`
        : `Take care of ${lowerFirst(title)}`;
    }
  } else if (category === "People") {
    if (COMMUNICATION_VERBS.test(lower) && /\s+(?:about|regarding|re:?)\s+/i.test(text)) {
      title = smartTitle(text.replace(/\s+(?:about|regarding|re:?)\s+.*$/i, ""));
    } else {
      title = smartTitle(text);
    }
    nextAction = smartTitle(
      COMMUNICATION_VERBS.test(lower) ? text : `Reach out to ${lowerFirst(text)}`,
    );
  } else if (category === "Home") {
    title = smartTitle(text);
    if (/^water\s+(?:the\s+)?plants$/i.test(title)) {
      nextAction = "Water the plants";
      title = "Water plants";
    } else if (HOME_ACTION_VERBS.test(lower)) {
      nextAction = smartTitle(text);
    } else if (/filter/.test(lower)) {
      nextAction = `Replace the ${lowerFirst(title)}`;
    } else {
      nextAction = `Take care of ${lowerFirst(title)}`;
    }
  } else {
    title = smartTitle(text);
    nextAction = HOME_ACTION_VERBS.test(lower) || PURCHASE_VERBS.test(lower)
      ? smartTitle(text)
      : `Take care of ${lowerFirst(text)}`;
  }

  if (!title) title = "Quick note";
  if (title.length > 90) title = `${title.slice(0, 87).trimEnd()}…`;

  const effortMins = estimateEffort(rawLower, category);
  const repeatCycle = detectRepeatCycle(rawLower, category);
  // Track low stock for staples by default. Fresh meat and produce get 0 so one pack is not
  // immediately flagged as "running low".
  const staple = /\b(?:milk|eggs?|bread|butter|cheese|yogurt|rice|pasta|coffee|juice|cereal|tortillas?|flour|sugar|oil)\b/i.test(
    title,
  );
  const amount = money ? Math.round(money.amount * 100) / 100 : null;
  const hasSignal = hasDate || hasAmount || category !== "Other";
  let confidence = 0.66;
  if (category !== "Other") confidence += 0.12;
  if (hasDate) confidence += 0.08;
  if (hasAmount) confidence += 0.06;
  confidence = Math.min(0.96, Math.round(confidence * 100) / 100);

  return {
    draft: {
      title,
      category,
      nextAction,
      dueAt,
      expiresAt,
      amount,
      effortMins,
      locationHint,
      repeatCycle,
      quantity,
      confidence: hasSignal ? confidence : 0.45,
      unit,
      lowStockThreshold: category === "Food" ? (staple ? 1 : 0) : null,
      estimatedValue: category === "Food" ? amount : null,
    },
    hasAmount,
    hasDate,
  };
}

const RECEIPT_SKIP_RE =
  /^(?:sub[\s-]?total|total|tax|sales\s+tax|balance|amount\s+due|card|visa|mastercard|amex|cash|change|savings|you\s+saved|thank|receipt|invoice|order|date|time|cashier|store|qty|item|price)/i;

function parseReceiptText(text: string, now: Date): ItemDraft[] | null {
  const lines = text
    .split(/\r?\n/)
    .map((line) => cleanPhrase(line.replace(/^[\s\-–—•*\d.)]+(?=\D)/, "")))
    .filter((line) => line.length > 0 && !RECEIPT_SKIP_RE.test(line) && !/^[\s\-=_*#.]+$/.test(line));
  if (lines.length < 2) return null;

  const parsed: Array<{ draft: ItemDraft; hasAmount: boolean; hasDate: boolean }> = [];
  for (const line of lines) {
    const result = parseEntry(line, now, true);
    if (result) parsed.push(result);
  }
  const strongCount = parsed.filter((entry) => entry.hasAmount || entry.hasDate).length;
  const pricedCount = parsed.filter((entry) => entry.hasAmount).length;
  const looksLikeReceipt = /\b(?:receipt|sub[\s-]?total|total)\b/i.test(text);
  if (parsed.length < 2 || strongCount < 2) return null;
  if (pricedCount < 2 && !looksLikeReceipt) return null;
  return parsed.map((entry) => entry.draft);
}

function splitCompoundLine(line: string): string[] {
  const pieces = line
    .split(/\s*(?:,|;|\band\b)\s*/i)
    .map((piece) => piece.trim())
    .filter(Boolean);
  if (pieces.length < 2) return [line];
  // Only split when every clause stands on its own (date, price, or expiry cue).
  // This keeps lists like "Buy milk, eggs, and bread" together while separating
  // "Eggs expire Friday, bread expires Saturday".
  return pieces.every((piece) => STRONG_CLAUSE_RE.test(piece)) ? pieces : [line];
}

function splitEntries(text: string): string[] {
  const pieces = text
    .split(/\r?\n+|(?<=[.!?;])\s+/)
    .map((piece) => piece.trim())
    .filter(Boolean)
    .flatMap((piece) => splitCompoundLine(piece));
  return pieces.length > 0 ? pieces : [text];
}

/** The always-available parser. It never needs an API key or a network connection. */
export function mockParseDump(
  input: { text?: string | null; imageDataUrl?: string | null },
  now: Date = new Date(),
): ItemDraft[] {
  const text = (input.text ?? "").trim();
  const imageOnly = Boolean(input.imageDataUrl) && !text;
  if (imageOnly) {
    return parseReceiptText(GROCERY_RECEIPT_TEXT, now) ?? [];
  }
  if (!text) return [];

  const receiptItems = parseReceiptText(text, now);
  if (receiptItems) return receiptItems;

  const entries = splitEntries(text);
  const drafts: ItemDraft[] = [];
  for (const entry of entries) {
    const result = parseEntry(entry, now);
    if (result) drafts.push(result.draft);
  }
  return drafts.slice(0, 20);
}

/* -------------------------------------------------------------------------- */
/* Path A: server AI parser (called through /api/parse) + automatic fallback   */
/* -------------------------------------------------------------------------- */

function parseEndpoint(): string | null {
  const configured = process.env.NEXT_PUBLIC_PARSE_API_URL?.trim();
  if (configured) return `${configured.replace(/\/+$/, "")}/api/parse`;
  if (process.env.NEXT_PUBLIC_STATIC_BUILD === "1") return null;
  return "/api/parse";
}

export interface ParseDumpOptions {
  now?: Date;
  signal?: AbortSignal;
}

/**
 * Path A: calls the server parser when one is available.
 * Path B: falls back to the mock parser on any error, timeout, or static build.
 */
export async function parseDump(
  input: { text?: string | null; imageDataUrl?: string | null },
  options: ParseDumpOptions = {},
): Promise<ParseOutcome> {
  const text = (input.text ?? "").trim();
  const recentPhoto = Boolean(input.imageDataUrl);
  if (!text && !recentPhoto) {
    throw new Error("Add a note or a photo first.");
  }
  const now = options.now ?? new Date();
  const endpoint = parseEndpoint();

  if (endpoint) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    const onAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text,
          imageDataUrl: input.imageDataUrl ?? null,
          now: now.toISOString(),
          utcOffsetMinutes: now.getTimezoneOffset(),
        }),
        signal: controller.signal,
      });
      if (response.ok) {
        const json: unknown = await response.json();
        const outcome = parseOutcomeFromUnknown(json);
        if (outcome) {
          // Server clocks can sit in a different timezone. Re-run the cheap mock parser on this
          // device so "tomorrow" and "today" always land on the user's local calendar day.
          if (outcome.engine === "mock") {
            return { ...outcome, items: mockParseDump(input, now) };
          }
          return outcome;
        }
      }
    } catch (error) {
      if (!options.signal?.aborted) {
        console.warn("[daystack] Server parser unavailable, using the built-in parser.", error);
      }
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  }

  const items = mockParseDump(input, now);
  const notice =
    imageOnlyNotice(input, text) ??
    (endpoint ? "The server parser was not available, so Daystack used its built-in parser." : undefined);
  return { engine: "mock", items, ...(notice ? { notice } : {}) };
}

function imageOnlyNotice(input: { text?: string | null; imageDataUrl?: string | null }, text: string): string | undefined {
  if (input.imageDataUrl && !text && process.env.NEXT_PUBLIC_STATIC_BUILD === "1") {
    return "No AI parser is connected in this offline build, so this is a sample receipt result. Edit it to match your photo.";
  }
  return undefined;
}

/** Creates the strict JSON schema used for AI structured output. */
export const AI_RESPONSE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      minItems: 0,
      maxItems: 12,
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "title",
          "category",
          "nextAction",
          "dueAt",
          "dueTime",
          "expiresAt",
          "amount",
          "effortMins",
          "locationHint",
          "repeatCycle",
          "quantity",
          "unit",
          "confidence",
          "lowStockThreshold",
          "estimatedValue",
        ],
        properties: {
          title: { type: "string" },
          category: { type: "string", enum: [...CATEGORIES] },
          nextAction: { type: "string" },
          dueAt: { type: ["string", "null"] },
          dueTime: { type: ["string", "null"] },
          expiresAt: { type: ["string", "null"] },
          amount: { type: ["number", "null"] },
          effortMins: { type: "integer" },
          locationHint: { type: ["string", "null"] },
          repeatCycle: { type: "string", enum: [...REPEAT_CYCLES] },
          quantity: { type: "number" },
          unit: { type: ["string", "null"] },
          confidence: { type: "number" },
          lowStockThreshold: { type: ["number", "null"] },
          estimatedValue: { type: ["number", "null"] },
        },
      },
    },
  },
} as const;
