import { createKeptClearUndoHelper, type KeptClearUndoRecord } from "./kept-clear-undo";
import { focusLogEntrySchema, normalizeFocusLogEntries, type FocusLogEntry } from "./focus-log";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import type { KeptClearUndoInfo, KeptUndoStorage } from "./kept-undo";

export const FOCUS_CLEAR_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.focusHistory;

export type FocusClearUndoRecord = KeptClearUndoRecord<FocusLogEntry>;

const focusClearUndo = createKeptClearUndoHelper<FocusLogEntry>({
  key: FOCUS_CLEAR_UNDO_STORAGE_KEY,
  parseEntries(value) {
    const parsed = focusLogEntrySchema.array().safeParse(value);
    return parsed.success ? parsed.data : null;
  },
  normalizeEntries: normalizeFocusLogEntries,
});

export const focusClearUndoStore = focusClearUndo.store;

export function createFocusClearUndoRecord(
  entries: FocusLogEntry[],
  now: Date = new Date(),
): FocusClearUndoRecord {
  return focusClearUndo.create(entries, now);
}

export function focusClearUndoInfo(record: FocusClearUndoRecord): KeptClearUndoInfo {
  return focusClearUndo.info(record);
}

export function isFocusClearUndoActive(record: FocusClearUndoRecord, now: Date): boolean {
  return focusClearUndo.isActive(record, now);
}

export function serializeFocusClearUndo(record: FocusClearUndoRecord): string {
  return focusClearUndo.serialize(record);
}

export function parseFocusClearUndo(
  raw: string | null,
  now: Date = new Date(),
): FocusClearUndoRecord | null {
  return focusClearUndo.parse(raw, now);
}

export function loadStoredFocusClearUndo(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): FocusClearUndoRecord | null {
  return focusClearUndo.store.load(storage, now);
}

export function clearStoredFocusClearUndo(
  storage: Pick<KeptUndoStorage, "removeItem"> | null | undefined,
): void {
  focusClearUndo.store.clear(storage);
}
