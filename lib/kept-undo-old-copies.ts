import type { KeptUndoStorage } from "./kept-undo";
import { CLEARED_UNDO_ALL_STORAGE_KEY } from "./kept-undo-cleared";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import { PENDING_UNDO_ALL_STORAGE_KEY } from "./kept-undo-pending";
import { SKIPPED_UNDO_ALL_STORAGE_KEY } from "./kept-undo-skipped";

/** Count and localStorage bytes that Clear old copies removes. */
export interface OldKeptUndoCopies {
  copies: number;
  bytes: number;
}

type OldCopyStorage = Pick<KeptUndoStorage, "getItem" | "removeItem"> | null;

const KEPT_UNDO_KEY_VALUES: string[] = Object.values(KEPT_UNDO_KEYS);
const CLEANUP_KEYS = [
  ...KEPT_UNDO_KEY_VALUES,
  CLEARED_UNDO_ALL_STORAGE_KEY,
  SKIPPED_UNDO_ALL_STORAGE_KEY,
];

function storageBytes(key: string, raw: string): number {
  // Browser storage counts UTF-16 code units at two bytes each.
  return (key.length + raw.length) * 2;
}

function readKey(storage: OldCopyStorage, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function countSnapshotCopies(raw: string | null, activeKeys: ReadonlySet<string>): number {
  if (raw === null) return 0;
  try {
    const parsed = JSON.parse(raw) as { copies?: unknown };
    if (!Array.isArray(parsed.copies)) return 0;
    const keys = new Set<string>();
    for (const entry of parsed.copies) {
      if (!entry || typeof entry !== "object") continue;
      const key = (entry as { key?: unknown }).key;
      if (typeof key === "string" && KEPT_UNDO_KEY_VALUES.includes(key)) keys.add(key);
    }
    let extra = 0;
    for (const key of keys) {
      if (!activeKeys.has(key)) extra += 1;
    }
    return extra;
  } catch {
    return 0;
  }
}

/**
 * Counts the kept copies held in browser storage, including a cleared safety
 * copy for a slot that no longer has an active copy, and the bytes that
 * Clear old copies frees from localStorage.
 */
export function measureOldKeptUndoCopies(storage: OldCopyStorage): OldKeptUndoCopies {
  if (!storage) return { copies: 0, bytes: 0 };
  let copies = 0;
  let bytes = 0;
  const activeKeys = new Set<string>();
  for (const key of KEPT_UNDO_KEY_VALUES) {
    const raw = readKey(storage, key);
    if (raw === null) continue;
    activeKeys.add(key);
    copies += 1;
    bytes += storageBytes(key, raw);
  }
  const clearedRaw = readKey(storage, CLEARED_UNDO_ALL_STORAGE_KEY);
  if (clearedRaw !== null) {
    bytes += storageBytes(CLEARED_UNDO_ALL_STORAGE_KEY, clearedRaw);
    copies += countSnapshotCopies(clearedRaw, activeKeys);
  }
  const skippedRaw = readKey(storage, SKIPPED_UNDO_ALL_STORAGE_KEY);
  if (skippedRaw !== null) bytes += storageBytes(SKIPPED_UNDO_ALL_STORAGE_KEY, skippedRaw);
  return { copies, bytes };
}

/**
 * Removes every stored kept Undo copy, the cleared safety copy, the skip list,
 * and the saved pending run. It only removes keys, so it works when storage is
 * full and a new write would fail.
 */
export function clearOldKeptUndoCopies(
  storage: OldCopyStorage,
  session: Pick<KeptUndoStorage, "removeItem"> | null = null,
): OldKeptUndoCopies {
  const before = measureOldKeptUndoCopies(storage);
  if (storage) {
    for (const key of CLEANUP_KEYS) {
      try {
        storage.removeItem(key);
      } catch {
        // Keep removing the other keys when one key refuses to go.
      }
    }
  }
  try {
    session?.removeItem(PENDING_UNDO_ALL_STORAGE_KEY);
  } catch {
    // The live pending run in memory still clears with the card state.
  }
  const after = measureOldKeptUndoCopies(storage);
  return {
    copies: Math.max(0, before.copies - after.copies),
    bytes: Math.max(0, before.bytes - after.bytes),
  };
}

export function formatStorageSize(bytes: number): string {
  const safe = Math.max(0, Math.round(bytes));
  if (safe < 1024) return `${safe} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function copyCount(copies: number, singular: string, plural: string): string {
  return `${copies} ${copies === 1 ? singular : plural}`;
}

/** Text for the shortcut button and its short summary, such as “2 copies, 2.5 KB”. */
export function oldCopiesButtonText(summary: OldKeptUndoCopies): string {
  return `Clear old copies (${copyCount(summary.copies, "copy", "copies")}, ${formatStorageSize(summary.bytes)})`;
}

export function clearOldCopiesDialogDescription(summary: OldKeptUndoCopies): string {
  return `This removes ${copyCount(summary.copies, "old kept copy", "old kept copies")} and frees about ${formatStorageSize(summary.bytes)} from browser storage. You cannot undo this clear.`;
}

export function clearedOldCopiesMessage(summary: OldKeptUndoCopies): string {
  return `Cleared ${copyCount(summary.copies, "old copy", "old copies")} and freed ${formatStorageSize(summary.bytes)}.`;
}
