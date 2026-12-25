import type { KeptUndoRecoveryEntry } from "./kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import type { KeptUndoStorage } from "./kept-undo";

export const SKIPPED_UNDO_ALL_STORAGE_KEY = "daystack:undo-all-skipped:v1";

/** One skipped Undo-all copy, identified across reloads by its exact content. */
export interface SkippedUndoAllCopy {
  id: KeptUndoRecoveryEntry["id"];
  savedAt: string;
  fingerprint: string;
  label: string;
}

type SkippedCopyStorage = Pick<KeptUndoStorage, "getItem" | "setItem" | "removeItem">;

export function skippedUndoAllCopyKey(copy: {
  id: string;
  savedAt: string;
  fingerprint: string;
}): string {
  return `${copy.id}\u0000${copy.savedAt}\u0000${copy.fingerprint}`;
}

function isSavedAt(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(new Date(value).getTime());
}

function parseSkippedCopies(raw: string | null): SkippedUndoAllCopy[] | null {
  if (raw === null) return [];
  try {
    const file = JSON.parse(raw) as { version?: unknown; skipped?: unknown };
    if (file.version !== 1 || !Array.isArray(file.skipped)) return null;
    const copies: SkippedUndoAllCopy[] = [];
    const seen = new Set<string>();
    for (const entry of file.skipped.slice(0, 64)) {
      if (!entry || typeof entry !== "object") return null;
      const candidate = entry as Record<string, unknown>;
      if (
        typeof candidate.id !== "string" ||
        !(candidate.id in KEPT_UNDO_KEYS) ||
        !isSavedAt(candidate.savedAt) ||
        typeof candidate.fingerprint !== "string" ||
        candidate.fingerprint.length === 0 ||
        typeof candidate.label !== "string" ||
        candidate.label.length === 0
      ) {
        return null;
      }
      const copy: SkippedUndoAllCopy = {
        id: candidate.id as SkippedUndoAllCopy["id"],
        savedAt: candidate.savedAt,
        fingerprint: candidate.fingerprint,
        label: candidate.label,
      };
      const key = skippedUndoAllCopyKey(copy);
      if (seen.has(key)) continue;
      seen.add(key);
      copies.push(copy);
    }
    return copies;
  } catch {
    return null;
  }
}

/** Reads saved skipped copies. A malformed value is removed from storage. */
export function readStoredSkippedUndoAllCopies(storage: SkippedCopyStorage | null): SkippedUndoAllCopy[] {
  if (!storage) return [];
  let raw: string | null = null;
  try {
    raw = storage.getItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];
  const parsed = parseSkippedCopies(raw);
  if (parsed === null) {
    try {
      storage.removeItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
    } catch {
      // Storage may be blocked; the live skipped list still starts empty.
    }
    return [];
  }
  return parsed;
}

/** Saves skipped copies across reloads. An empty list removes the key. */
export function persistStoredSkippedUndoAllCopies(
  storage: SkippedCopyStorage | null,
  copies: readonly SkippedUndoAllCopy[],
): void {
  if (!storage) return;
  try {
    if (copies.length === 0) {
      storage.removeItem(SKIPPED_UNDO_ALL_STORAGE_KEY);
      return;
    }
    storage.setItem(
      SKIPPED_UNDO_ALL_STORAGE_KEY,
      JSON.stringify({ version: 1, skipped: copies }),
    );
  } catch {
    // Storage may be blocked; in-memory skips still apply to this screen.
  }
}

/**
 * Keeps only skips whose exact copy (same slot and made time) is still active.
 * A skip is cleared when its copy was replaced or cleared, so a new copy in
 * the same slot is never skipped.
 */
export function reconcileSkippedUndoAllCopies(
  skipped: readonly SkippedUndoAllCopy[],
  entries: readonly Pick<KeptUndoRecoveryEntry, "id" | "savedAt" | "fingerprint">[],
): SkippedUndoAllCopy[] {
  const active = new Set(entries.map(skippedUndoAllCopyKey));
  const seen = new Set<string>();
  const result: SkippedUndoAllCopy[] = [];
  for (const copy of skipped) {
    const key = skippedUndoAllCopyKey(copy);
    if (!active.has(key) || seen.has(key)) continue;
    seen.add(key);
    result.push(copy);
  }
  return result;
}

/** Adds one skipped copy, replacing any earlier skip for the same exact copy. */
export function addSkippedUndoAllCopy(
  skipped: readonly SkippedUndoAllCopy[],
  copy: SkippedUndoAllCopy,
): SkippedUndoAllCopy[] {
  const key = skippedUndoAllCopyKey(copy);
  const rest = skipped.filter((entry) => skippedUndoAllCopyKey(entry) !== key);
  return [...rest, copy];
}

export function sameSkippedUndoAllCopies(
  left: readonly SkippedUndoAllCopy[],
  right: readonly SkippedUndoAllCopy[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((copy, index) => {
    const other = right[index];
    return (
      other !== undefined &&
      copy.id === other.id &&
      copy.savedAt === other.savedAt &&
      copy.fingerprint === other.fingerprint &&
      copy.label === other.label
    );
  });
}
