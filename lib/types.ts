export const CATEGORIES = ["Food", "Home", "Money", "Errand", "People", "Other"] as const;
export type Category = (typeof CATEGORIES)[number];

export const REPEAT_CYCLES = [
  "none",
  "daily",
  "weekly",
  "biweekly",
  "monthly",
  "quarterly",
  "biannual",
  "yearly",
] as const;
export type RepeatCycle = (typeof REPEAT_CYCLES)[number];

export const ITEM_STATUSES = ["open", "done", "snoozed"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

export const ITEM_SOURCES = ["text", "photo", "voice", "demo", "manual"] as const;
export type ItemSource = (typeof ITEM_SOURCES)[number];

export interface Item {
  id: string;
  title: string;
  category: Category;
  nextAction: string;
  dueAt: string | null;
  /** Optional local due time as "HH:mm", used for timed calendar events and alarms. */
  dueTime?: string | null;
  expiresAt: string | null;
  amount: number | null;
  effortMins: number;
  locationHint: string | null;
  repeatCycle: RepeatCycle;
  /** While true, completing a repeating card closes it without creating the next one. */
  repeatPaused?: boolean;
  /** Who paused the repeat, such as "you". */
  repeatPausedBy?: string | null;
  /** Local date (yyyy-mm-dd) when a pause ends; the repeat resumes after this day. */
  repeatPausedUntil?: string | null;
  quantity: number;
  status: ItemStatus;
  source: ItemSource;
  confidence: number;
  createdAt: string;
  /** Set when an item is marked done. */
  completedAt?: string | null;
  /** When the previous copy of a repeating card was finished, so the new copy can show it. */
  lastDoneAt?: string | null;
  /** Set when an item is snoozed. The item wakes up automatically after this time. */
  snoozedUntil?: string | null;
  unit?: string | null;
  /** Pantry items at or below this quantity are flagged as low stock. */
  lowStockThreshold?: number | null;
  /** Estimated replacement value, used to calculate money saved from food not wasted. */
  estimatedValue?: number | null;
  /** Links a 2-minute first step back to the card it was split from. */
  firstStepOf?: string | null;
}

/** An item returned by a parser before it is saved into the local stack. */
export type ItemDraft = Pick<
  Item,
  | "title"
  | "category"
  | "nextAction"
  | "dueAt"
  | "expiresAt"
  | "amount"
  | "effortMins"
  | "locationHint"
  | "repeatCycle"
  | "quantity"
  | "confidence"
> & {
  dueTime?: string | null;
  unit?: string | null;
  lowStockThreshold?: number | null;
  estimatedValue?: number | null;
};

export type ParseEngine = "ai" | "mock";

export interface ParseOutcome {
  engine: ParseEngine;
  items: ItemDraft[];
  notice?: string;
}

export const REPEAT_LABELS: Record<RepeatCycle, string> = {
  none: "Does not repeat",
  daily: "Every day",
  weekly: "Every week",
  biweekly: "Every 2 weeks",
  monthly: "Every month",
  quarterly: "Every 3 months",
  biannual: "Every 6 months",
  yearly: "Every year",
};

export function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}

export function isRepeatCycle(value: unknown): value is RepeatCycle {
  return typeof value === "string" && (REPEAT_CYCLES as readonly string[]).includes(value);
}
