import {
  loadKeptUndoRecoveryEntries,
  type KeptUndoRecoveryEntry,
} from "./kept-undo-catalog";
import type { KeptUndoStorage } from "./kept-undo";
import {
  formatCopyLabels,
  skippedUndoAllCopyFrom,
  skippedUndoAllCopyKey,
  toSkippedUndoAllCopy,
  type SkippedUndoAllCopy,
} from "./kept-undo-skipped";

export const PENDING_UNDO_ALL_STORAGE_KEY = "daystack:undo-all-pending:v1";
/** Same-tab signal so notices update when the saved pending run changes. */
export const PENDING_UNDO_ALL_CHANGED_EVENT = "daystack:undo-all-pending-changed";

function notifyPendingChanged(): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  try {
    window.dispatchEvent(new Event(PENDING_UNDO_ALL_CHANGED_EVENT));
  } catch {
    // An environment without events has no mounted notice to update.
  }
}

type PendingCopyStorage = Pick<KeptUndoStorage, "getItem" | "setItem" | "removeItem">;

/** A stopped Continue run, saved by exact copy identity for the next reload. */
export interface StoredPendingUndoAll {
  stopped: SkippedUndoAllCopy | null;
  remaining: SkippedUndoAllCopy[];
  skipped: SkippedUndoAllCopy[];
}

function parseCopyList(value: unknown): SkippedUndoAllCopy[] | null {
  if (!Array.isArray(value)) return null;
  const copies: SkippedUndoAllCopy[] = [];
  const seen = new Set<string>();
  for (const entry of value.slice(0, 64)) {
    const copy = toSkippedUndoAllCopy(entry);
    if (!copy) return null;
    const key = skippedUndoAllCopyKey(copy);
    if (seen.has(key)) continue;
    seen.add(key);
    copies.push(copy);
  }
  return copies;
}

function parsePending(raw: string): StoredPendingUndoAll | null {
  try {
    const file = JSON.parse(raw) as {
      version?: unknown;
      stopped?: unknown;
      remaining?: unknown;
      skipped?: unknown;
    };
    if (file.version !== 1) return null;
    const remaining = parseCopyList(file.remaining);
    const skipped = parseCopyList(file.skipped);
    if (remaining === null || skipped === null) return null;
    let stopped: SkippedUndoAllCopy | null = null;
    if (file.stopped !== null && file.stopped !== undefined) {
      stopped = toSkippedUndoAllCopy(file.stopped);
      if (!stopped) return null;
    }
    return { stopped, remaining, skipped };
  } catch {
    return null;
  }
}

/**
 * Keeps only saved copies whose exact identity is still active. Changed or
 * expired copies are dropped. Null means no remaining copy can continue.
 */
export function matchStoredPendingUndoAll(
  stored: StoredPendingUndoAll | null,
  entries: readonly Pick<KeptUndoRecoveryEntry, "id" | "savedAt" | "fingerprint">[],
): StoredPendingUndoAll | null {
  if (!stored) return null;
  const active = new Set(entries.map(skippedUndoAllCopyKey));
  const remaining = stored.remaining.filter((copy) =>
    active.has(skippedUndoAllCopyKey(copy)),
  );
  if (remaining.length === 0) return null;
  const stopped =
    stored.stopped && active.has(skippedUndoAllCopyKey(stored.stopped))
      ? stored.stopped
      : null;
  const skipped = stored.skipped.filter((copy) =>
    active.has(skippedUndoAllCopyKey(copy)),
  );
  return { stopped, remaining, skipped };
}

/** Reads a saved Continue run. A malformed value is removed from storage. */
export function readStoredPendingUndoAll(
  storage: PendingCopyStorage | null,
): StoredPendingUndoAll | null {
  if (!storage) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(PENDING_UNDO_ALL_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const parsed = parsePending(raw);
  if (parsed === null) {
    try {
      storage.removeItem(PENDING_UNDO_ALL_STORAGE_KEY);
    } catch {
      // Storage may be blocked; no pending run is restored.
    }
    return null;
  }
  return parsed;
}

/** The live pending run shape that is saved for the next reload. */
export interface PendingUndoAllLike<
  TCandidate extends { readonly entry: KeptUndoRecoveryEntry },
> {
  stopped: SkippedUndoAllCopy | null;
  remaining: readonly TCandidate[];
  skipped: readonly SkippedUndoAllCopy[];
}

/**
 * One mapper from the live pending Continue run to its stored copy shape.
 * Null stays null so callers can pass the state directly.
 */
export function toStoredPendingUndoAll<
  TCandidate extends { readonly entry: KeptUndoRecoveryEntry },
>(pending: PendingUndoAllLike<TCandidate> | null): StoredPendingUndoAll | null {
  if (pending === null) return null;
  return {
    stopped: pending.stopped,
    remaining: pending.remaining.map((candidate) => skippedUndoAllCopyFrom(candidate.entry)),
    skipped: [...pending.skipped],
  };
}

/**
 * Saves a pending Continue run in this tab across reloads. Null removes it.
 * Returns false when the write fails; the pending run still works on screen.
 */
export function persistStoredPendingUndoAll(
  storage: PendingCopyStorage | null,
  pending: StoredPendingUndoAll | null,
): boolean {
  if (!storage) return true;
  let saved = true;
  try {
    if (pending === null) {
      storage.removeItem(PENDING_UNDO_ALL_STORAGE_KEY);
    } else {
      storage.setItem(
        PENDING_UNDO_ALL_STORAGE_KEY,
        JSON.stringify({ version: 1, ...pending }),
      );
    }
  } catch {
    // Storage may be full or blocked; the pending run still works on screen.
    saved = false;
  }
  notifyPendingChanged();
  return saved;
}

/** Plain words for a pending Continue run shown outside Settings. */
export function pendingContinueNoticeMessage(
  stored: StoredPendingUndoAll | null,
): string | null {
  if (!stored || stored.remaining.length === 0) return null;
  const names = formatCopyLabels(stored.remaining.map((copy) => copy.label));
  const waiting =
    stored.remaining.length === 1 ? `1 copy: ${names}` : `${stored.remaining.length} copies: ${names}`;
  return `Continue is ready for ${waiting}. Open Recovery to finish.`;
}

/**
 * Notice text for this tab's saved run, but only while its copies are still
 * active. Null when there is no run or another tab cleared or replaced them.
 */
export function readStoredPendingContinueNotice(
  session: PendingCopyStorage | null,
  undo: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): string | null {
  const stored = readStoredPendingUndoAll(session);
  if (!stored) return null;
  try {
    const active = loadKeptUndoRecoveryEntries(undo, now);
    return pendingContinueNoticeMessage(matchStoredPendingUndoAll(stored, active));
  } catch {
    // If the list cannot be read, still show the saved run on this tab.
    return pendingContinueNoticeMessage(stored);
  }
}
