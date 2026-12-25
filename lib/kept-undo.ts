import type { KeptUndoKeyName } from "./kept-undo-keys";

export const KEPT_UNDO_TTL_MS = 24 * 60 * 60 * 1000;
export const KEPT_UNDO_FUTURE_SKEW_MS = 5 * 60 * 1000;

export type KeptUndoFailureReason =
  | "expired"
  | "replaced"
  | "changed"
  | "missing"
  | "unavailable";

export interface KeptUndoOutcome {
  undone: boolean;
  reason?: KeptUndoFailureReason;
}

export interface KeptUndoNoticeCopy {
  message: string;
  actionLabel: string;
}

export interface KeptUndoCopyMeta {
  /** Plain words for the action this copy undoes, e.g. “Card edit to “Milk””. */
  command: string;
  /** Shared notice shown on every screen for this copy. */
  notice: KeptUndoNoticeCopy;
  success: { title: string; description: string; tone?: "default" | "success" };
  failureTitle: string;
  /** Why this copy can no longer restore because local data changed. */
  failureChanged: string;
}

export interface KeptUndoActiveCopy {
  id: KeptUndoKeyName;
  /** Slot token; combine with the id through keptUndoCopyToken for commands. */
  token: string;
  savedAt: string;
  expiresAt: number;
  /** Content identity, so previews detect a same-time replacement. */
  fingerprint: string;
  copy: KeptUndoCopyMeta;
}

/** One displayed copy in newest-first order for the Recovery "Undo all" command. */
export interface KeptUndoAllCommand {
  id: KeptUndoKeyName;
  savedAt: string;
  token: string | null;
}

export interface KeptUndoAllResult {
  /** Copies restored before the run stopped or finished. */
  undone: number;
  /** Copies the command tried to restore, newest first. */
  total: number;
  /** The first copy that could not restore and its refusal. */
  stopped?: {
    id: KeptUndoKeyName;
    savedAt: string;
    outcome: KeptUndoOutcome;
  };
}

export interface KeptUndoToastOptions {
  title: string;
  description: string;
  tone: "default" | "success" | "danger";
}

/** Stable identity for one active copy, used by the newest-copy command. */
export function keptUndoCopyToken(copy: Pick<KeptUndoActiveCopy, "id" | "token">): string {
  return `${copy.id}:${copy.token}`;
}

/** Tells the user why an Undo call did nothing. */
export function keptUndoFailureDescription(
  reason: KeptUndoFailureReason | undefined,
  copy: Pick<KeptUndoCopyMeta, "failureChanged">,
): string {
  switch (reason) {
    case "expired":
      return "The 24-hour Undo copy has expired. Nothing changed.";
    case "replaced":
      return "A newer change replaced this copy. Nothing changed.";
    case "changed":
      return `${copy.failureChanged} Nothing changed.`;
    case "missing":
      return "This Undo copy is no longer available. Nothing changed.";
    case "unavailable":
      return "Undo is not ready yet. Try again in a moment.";
    default:
      return "This Undo copy can no longer run. Nothing changed.";
  }
}

/** Turns one Undo outcome and its slot metadata into toast copy. */
export function keptUndoOutcomeToast(
  outcome: KeptUndoOutcome,
  copy: Pick<KeptUndoCopyMeta, "success" | "failureTitle" | "failureChanged">,
  failureTitle?: string,
): KeptUndoToastOptions {
  if (outcome.undone) {
    return {
      title: copy.success.title,
      description: copy.success.description,
      tone: copy.success.tone ?? "default",
    };
  }
  return {
    title: failureTitle ?? copy.failureTitle,
    description: keptUndoFailureDescription(outcome.reason, copy),
    tone: "danger",
  };
}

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
