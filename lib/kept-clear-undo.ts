import { z } from "zod";
import { keptUndoExpiresAt, type KeptClearUndoInfo } from "./kept-undo";
import { createKeptUndoStore, type KeptUndoStore } from "./kept-undo-store";

export interface KeptClearUndoRecord<T> {
  /** ISO time when the log was cleared. The kept Undo lasts 24 hours. */
  clearedAt: string;
  entries: T[];
}

export interface KeptClearUndoHelper<T> {
  key: string;
  store: KeptUndoStore<KeptClearUndoRecord<T>>;
  create(entries: T[], now?: Date): KeptClearUndoRecord<T>;
  info(record: KeptClearUndoRecord<T>): KeptClearUndoInfo;
  expiresAt(record: KeptClearUndoRecord<T>): number;
  isActive(record: KeptClearUndoRecord<T>, now: Date): boolean;
  serialize(record: KeptClearUndoRecord<T>): string;
  parse(raw: string | null, now?: Date): KeptClearUndoRecord<T> | null;
}

interface KeptClearUndoConfig<T> {
  key: string;
  /** Checks the stored entries array and returns it, or null when invalid. */
  parseEntries: (value: unknown) => T[] | null;
  normalizeEntries: (entries: T[]) => T[];
  /** Optional cleanup of parsed entries before they are normalized. */
  prepareParsed?: (entries: T[]) => T[];
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const clearFileSchema = z.object({
  version: z.literal(1),
  clearedAt: isoString,
  entries: z.array(z.unknown()),
});

/**
 * Shared store for cleared-log Undo copies. The stored shape stays
 * `{ version: 1, clearedAt, entries }`, so old storage keys keep working.
 */
export function createKeptClearUndoHelper<T>(config: KeptClearUndoConfig<T>): KeptClearUndoHelper<T> {
  const helperStore = createKeptUndoStore<
    KeptClearUndoRecord<T>,
    { version: 1; clearedAt: string; entries: T[] }
  >({
    key: config.key,
    parseFile(value) {
      const parsed = clearFileSchema.safeParse(value);
      if (!parsed.success) return null;
      const entries = config.parseEntries(parsed.data.entries);
      if (!entries) return null;
      return {
        version: 1,
        clearedAt: new Date(parsed.data.clearedAt).toISOString(),
        entries: config.prepareParsed ? config.prepareParsed(entries) : entries,
      };
    },
    savedAtOf: (record) => record.clearedAt,
    fromFile(file) {
      return {
        clearedAt: file.clearedAt,
        entries: config.normalizeEntries(file.entries),
      };
    },
    toFile(record) {
      return {
        version: 1,
        clearedAt: new Date(record.clearedAt).toISOString(),
        entries: config.normalizeEntries(record.entries),
      };
    },
    isUsable: (record) => record.entries.length > 0,
  });

  const create = (entries: T[], now: Date = new Date()): KeptClearUndoRecord<T> => ({
    clearedAt: now.toISOString(),
    entries: config.normalizeEntries(JSON.parse(JSON.stringify(entries)) as T[]),
  });

  const info = (record: KeptClearUndoRecord<T>): KeptClearUndoInfo => ({
    clearedAt: record.clearedAt,
    expiresAt: keptUndoExpiresAt(record.clearedAt),
    count: record.entries.length,
  });

  return {
    key: config.key,
    store: helperStore,
    create,
    info,
    expiresAt: (record) => helperStore.expiresAt(record),
    isActive: (record, now) => helperStore.isActive(record, now),
    serialize: (record) => helperStore.serialize(record),
    parse: (raw, now = new Date()) => helperStore.parse(raw, now),
  };
}
