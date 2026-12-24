import { z } from "zod";
import { CATEGORIES, ITEM_SOURCES, ITEM_STATUSES, REPEAT_CYCLES, type Item } from "./types";
import { normalizeDueTime, weekKey } from "./dates";

export const STORAGE_KEY = "daystack:v1";
export const STORAGE_VERSION = 1;
export const BACKUP_MAX_BYTES = 5_000_000;

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const itemSchema = z.object({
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
  quantity: z.number().finite(),
  status: z.enum(ITEM_STATUSES),
  source: z.enum(ITEM_SOURCES),
  confidence: z.number().finite(),
  createdAt: isoString,
  completedAt: isoString.nullable().optional(),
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

const persistedSchema = z.object({
  version: z.literal(STORAGE_VERSION),
  exportedAt: isoString.optional(),
  items: uniqueItems,
  reset: z
    .object({
      weekKey: z.string(),
      done: z.array(z.string()),
    })
    .optional(),
});

export function emptyReset(now: Date = new Date()): ResetState {
  return { weekKey: weekKey(now), done: [] };
}

export function parsePersisted(raw: string | null, now: Date = new Date()): PersistedState | null {
  if (!raw) return null;
  try {
    const json: unknown = JSON.parse(raw);
    const parsed = persistedSchema.safeParse(json);
    if (!parsed.success) return null;
    const reset =
      parsed.data.reset && parsed.data.reset.weekKey === weekKey(now)
        ? parsed.data.reset
        : emptyReset(now);
    return {
      items: parsed.data.items as Item[],
      reset,
    };
  } catch {
    return null;
  }
}

export function serializePersisted(state: PersistedState): string {
  return JSON.stringify({ version: STORAGE_VERSION, items: state.items, reset: state.reset });
}

/** Human-readable JSON file for manual backup. Imports use the same schema as storage. */
export function serializeBackup(state: PersistedState, now: Date = new Date()): string {
  return JSON.stringify(
    {
      version: STORAGE_VERSION,
      exportedAt: now.toISOString(),
      items: state.items,
      reset: state.reset,
    },
    null,
    2,
  );
}

export function backupFilename(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `daystack-backup-${year}-${month}-${day}.json`;
}
