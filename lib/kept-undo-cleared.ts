import type { KeptUndoStorage } from "./kept-undo";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import {
  persistStoredSkippedUndoAllCopies,
  readStoredSkippedUndoAllCopies,
  sameSkippedUndoAllCopies,
  skippedUndoAllCopyKey,
  toSkippedUndoAllCopy,
  type SkippedUndoAllCopy,
} from "./kept-undo-skipped";

export const CLEARED_UNDO_ALL_STORAGE_KEY = "daystack:undo-all-cleared:v1";
export const CLEARED_UNDO_ALL_TTL_MS = 5 * 60 * 1000;

type ClearedStorage = Pick<KeptUndoStorage, "getItem" | "setItem" | "removeItem">;

export interface ClearedUndoCopy {
  key: string;
  raw: string;
}

/** Short-lived safety copy of cleared Undo records, made before a clear. */
export interface ClearedUndoSnapshot {
  kind: "all" | "one";
  clearedAt: number;
  copies: ClearedUndoCopy[];
  skipped: SkippedUndoAllCopy[];
}

const KEPT_UNDO_KEY_VALUES = Object.values(KEPT_UNDO_KEYS) as string[];

function isKnownKey(key: unknown): key is string {
  return typeof key === "string" && KEPT_UNDO_KEY_VALUES.includes(key);
}

function parseSnapshot(raw: string | null): ClearedUndoSnapshot | null {
  if (raw === null) return null;
  try {
    const file = JSON.parse(raw) as {
      version?: unknown;
      kind?: unknown;
      clearedAt?: unknown;
      copies?: unknown;
      skipped?: unknown;
    };
    if (
      file.version !== 1 ||
      (file.kind !== "all" && file.kind !== "one") ||
      typeof file.clearedAt !== "number" ||
      !Number.isFinite(file.clearedAt) ||
      !Array.isArray(file.copies) ||
      !Array.isArray(file.skipped)
    ) {
      return null;
    }
    const copies: ClearedUndoCopy[] = [];
    const seenKeys = new Set<string>();
    for (const entry of file.copies.slice(0, 64)) {
      if (!entry || typeof entry !== "object") return null;
      const copy = entry as { key?: unknown; raw?: unknown };
      if (!isKnownKey(copy.key) || typeof copy.raw !== "string") return null;
      if (seenKeys.has(copy.key)) continue;
      seenKeys.add(copy.key);
      copies.push({ key: copy.key, raw: copy.raw });
    }
    const skipped: SkippedUndoAllCopy[] = [];
    const seenSkips = new Set<string>();
    for (const entry of file.skipped.slice(0, 64)) {
      const copy = toSkippedUndoAllCopy(entry);
      if (!copy) return null;
      const key = skippedUndoAllCopyKey(copy);
      if (seenSkips.has(key)) continue;
      seenSkips.add(key);
      skipped.push(copy);
    }
    return { kind: file.kind, clearedAt: file.clearedAt, copies, skipped };
  } catch {
    return null;
  }
}

/** Captures the kept Undo records that a clear is about to remove. */
export function captureClearedUndoSnapshot(
  storage: ClearedStorage | null,
  kind: "all" | "one",
  nowMs: number,
  onlyKey?: string,
): ClearedUndoSnapshot {
  const keys = kind === "one" && onlyKey ? [onlyKey] : KEPT_UNDO_KEY_VALUES;
  const copies: ClearedUndoCopy[] = [];
  if (storage) {
    for (const key of keys) {
      try {
        const raw = storage.getItem(key);
        if (raw !== null) copies.push({ key, raw });
      } catch {
        // Storage may be blocked; no raw copy can be saved for this key.
      }
    }
  }
  const skipped = readStoredSkippedUndoAllCopies(storage);
  const wanted = kind === "one" && onlyKey ? onlyKey : null;
  return {
    kind,
    clearedAt: nowMs,
    copies,
    skipped: wanted
      ? skipped.filter((copy) => KEPT_UNDO_KEYS[copy.id] === wanted)
      : skipped,
  };
}

export function persistClearedUndoSnapshot(
  storage: ClearedStorage | null,
  snapshot: ClearedUndoSnapshot | null,
): boolean {
  if (!storage) return snapshot === null;
  try {
    if (snapshot === null) {
      storage.removeItem(CLEARED_UNDO_ALL_STORAGE_KEY);
      return true;
    }
    storage.setItem(
      CLEARED_UNDO_ALL_STORAGE_KEY,
      JSON.stringify({ version: 1, ...snapshot }),
    );
    return true;
  } catch {
    // Storage may be full or blocked; the caller keeps the copies on screen.
    return false;
  }
}

/**
 * Reads the short-lived cleared snapshot. Null when missing, malformed, or
 * older than five minutes. Malformed or expired values are removed.
 */
export function readClearedUndoSnapshot(
  storage: ClearedStorage | null,
  nowMs: number,
): ClearedUndoSnapshot | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(CLEARED_UNDO_ALL_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const snapshot = parseSnapshot(raw);
  if (snapshot === null || snapshot.clearedAt + CLEARED_UNDO_ALL_TTL_MS <= nowMs) {
    try {
      storage.removeItem(CLEARED_UNDO_ALL_STORAGE_KEY);
    } catch {
      // Storage may be blocked; no snapshot is restored.
    }
    return null;
  }
  return snapshot;
}

export interface RestoreClearedUndoResult {
  restoredKeys: string[];
  keptKeys: string[];
  /** True when a write failed; any written copies were rolled back. */
  storageFailed: boolean;
  skipped: SkippedUndoAllCopy[];
  skippedChanged: boolean;
}

function removeWrittenKeys(storage: ClearedStorage | null, keys: readonly string[]): void {
  if (!storage) return;
  for (const key of [...keys].reverse()) {
    try {
      storage.removeItem(key);
    } catch {
      // Storage is already failing; the rollback is best effort.
    }
  }
}

/**
 * Puts cleared records back into empty slots only. A newer copy in the same
 * slot stays in place. Saved skips return for copies that are active again.
 * A failed write rolls back every copy this call wrote and keeps the safety
 * copy in storage.
 */
export function restoreClearedUndoSnapshot(
  storage: ClearedStorage | null,
  snapshot: ClearedUndoSnapshot,
): RestoreClearedUndoResult {
  const restoredKeys: string[] = [];
  const keptKeys: string[] = [];
  const writtenKeys: string[] = [];
  let storageFailed = false;
  if (storage) {
    for (const copy of snapshot.copies) {
      try {
        const current = storage.getItem(copy.key);
        if (current === null) {
          storage.setItem(copy.key, copy.raw);
          restoredKeys.push(copy.key);
          writtenKeys.push(copy.key);
        } else {
          keptKeys.push(copy.key);
        }
      } catch {
        storageFailed = true;
        break;
      }
    }
  }
  if (storageFailed) {
    removeWrittenKeys(storage, writtenKeys);
    const skipped = readStoredSkippedUndoAllCopies(storage);
    return {
      restoredKeys: [],
      keptKeys,
      storageFailed: true,
      skipped,
      skippedChanged: false,
    };
  }
  const currentSkipped = readStoredSkippedUndoAllCopies(storage);
  let skipped = currentSkipped;
  if (storage) {
    const presentKeys = new Set<string>();
    for (const copy of snapshot.skipped) {
      const key = KEPT_UNDO_KEYS[copy.id];
      let present = false;
      try {
        present = storage.getItem(key) !== null;
      } catch {
        present = false;
      }
      if (present) presentKeys.add(key);
    }
    for (const copy of snapshot.skipped) {
      if (!presentKeys.has(KEPT_UNDO_KEYS[copy.id])) continue;
      if (skipped.some((entry) => skippedUndoAllCopyKey(entry) === skippedUndoAllCopyKey(copy))) {
        continue;
      }
      skipped = [...skipped, copy];
    }
    if (!sameSkippedUndoAllCopies(skipped, currentSkipped)) {
      if (!persistStoredSkippedUndoAllCopies(storage, skipped)) {
        removeWrittenKeys(storage, writtenKeys);
        return {
          restoredKeys: [],
          keptKeys,
          storageFailed: true,
          skipped: currentSkipped,
          skippedChanged: false,
        };
      }
    }
  }
  return {
    restoredKeys,
    keptKeys,
    storageFailed: false,
    skipped,
    skippedChanged: !sameSkippedUndoAllCopies(skipped, currentSkipped),
  };
}

function copiesText(count: number): string {
  return count === 1 ? "1 copy" : `${count} copies`;
}

/** Plain words for the result after Undo clear puts copies back. */
export function restoreClearedUndoResultMessage(restoredCount: number, keptCount: number): string {
  if (restoredCount > 0 && keptCount === 0) {
    return restoredCount === 1
      ? "Restored 1 cleared copy."
      : `Restored ${restoredCount} cleared copies.`;
  }
  const newer = keptCount === 1 ? "1 newer copy stays" : `${keptCount} newer copies stay`;
  if (restoredCount > 0) {
    return `Restored ${copiesText(restoredCount)}. ${newer} in place.`;
  }
  if (keptCount > 0) {
    return `No cleared copies are back. ${newer} in place.`;
  }
  return "No cleared copies are left to restore.";
}
