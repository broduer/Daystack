import {
  isKeptUndoActive,
  keptUndoExpiresAt,
  readStoredKeptUndo,
  removeStoredKeptUndo,
  type KeptUndoStorage,
} from "./kept-undo";

export interface KeptUndoStore<TRecord> {
  key: string;
  parse(raw: string | null, now?: Date): TRecord | null;
  load(storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null, now?: Date): TRecord | null;
  persist(storage: Pick<KeptUndoStorage, "setItem"> | null, record: TRecord): void;
  clear(storage?: Pick<KeptUndoStorage, "removeItem"> | null): void;
  serialize(record: TRecord): string;
  savedAt(record: TRecord): string;
  expiresAt(record: TRecord): number;
  isActive(record: TRecord, now: Date): boolean;
}

export interface KeptUndoStoreSpec<TRecord, TFile> {
  key: string;
  /** Validates one stored JSON value and returns the file shape, or null. */
  parseFile: (value: unknown) => TFile | null;
  savedAtOf: (record: TRecord) => string;
  fromFile: (file: TFile) => TRecord;
  toFile: (record: TRecord) => TFile;
  isUsable?: (record: TRecord) => boolean;
}

/**
 * One storage helper for every kept Undo copy. It keeps the 24-hour window,
 * schema checks, storage reads and writes, and expiry math in one place.
 */
export function createKeptUndoStore<TRecord, TFile>(
  spec: KeptUndoStoreSpec<TRecord, TFile>,
): KeptUndoStore<TRecord> {
  const isActive = (record: TRecord, now: Date) =>
    isKeptUndoActive(spec.savedAtOf(record), now) && (spec.isUsable?.(record) ?? true);

  const parse = (raw: string | null, now: Date = new Date()): TRecord | null => {
    if (!raw) return null;
    try {
      const file = spec.parseFile(JSON.parse(raw));
      if (!file) return null;
      const record = spec.fromFile(file);
      return isActive(record, now) ? record : null;
    } catch {
      return null;
    }
  };

  const serialize = (record: TRecord): string => JSON.stringify(spec.toFile(record));

  return {
    key: spec.key,
    parse,
    load(storage, now = new Date()) {
      return readStoredKeptUndo(storage, spec.key, (raw, at) => parse(raw, at), now);
    },
    persist(storage, record) {
      if (!storage) return;
      storage.setItem(spec.key, serialize(record));
    },
    clear(storage) {
      removeStoredKeptUndo(storage, spec.key);
    },
    serialize,
    savedAt: spec.savedAtOf,
    expiresAt(record) {
      return keptUndoExpiresAt(spec.savedAtOf(record));
    },
    isActive,
  };
}
