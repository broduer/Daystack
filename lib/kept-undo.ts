export const KEPT_UNDO_TTL_MS = 24 * 60 * 60 * 1000;
export const KEPT_UNDO_FUTURE_SKEW_MS = 5 * 60 * 1000;

export interface KeptUndoStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface KeptClearUndoInfo {
  clearedAt: string;
  expiresAt: number;
  count: number;
}

/** Millisecond time when a kept Undo snapshot expires. */
export function keptUndoExpiresAt(savedAt: string): number {
  return new Date(savedAt).getTime() + KEPT_UNDO_TTL_MS;
}

/** True until 24 hours after the snapshot time. A far-future time is invalid. */
export function isKeptUndoActive(savedAt: string, now: Date): boolean {
  const saved = new Date(savedAt).getTime();
  if (Number.isNaN(saved)) return false;
  if (saved > now.getTime() + KEPT_UNDO_FUTURE_SKEW_MS) return false;
  return now.getTime() < saved + KEPT_UNDO_TTL_MS;
}

/** Reads a kept Undo record and removes a malformed or expired value. */
export function readStoredKeptUndo<T>(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  key: string,
  parse: (raw: string | null, now: Date) => T | null,
  now: Date = new Date(),
): T | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const record = parse(raw, now);
  if (!record) {
    try {
      storage.removeItem(key);
    } catch {
      // Storage may be unavailable; the kept copy still starts empty.
    }
  }
  return record;
}

export function removeStoredKeptUndo(
  storage: Pick<KeptUndoStorage, "removeItem"> | null | undefined,
  key: string,
): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Storage may be blocked; the live copy still clears.
  }
}
