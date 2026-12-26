import type { KeptUndoRecoveryEntry, KeptUndoRecoveryId } from "./kept-undo-catalog";
import {
  formatCopyLabels,
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "./kept-undo-skipped";

/** One copy dropped by the pre-write check, with a plain reason. */
export interface PreviewDroppedCopy {
  label: string;
  description: string;
}

export interface BatchCopyIdentity {
  id: KeptUndoRecoveryId;
  savedAt: string;
  fingerprint: string;
  label: string;
}

export function copyKey(copy: { id: string; savedAt: string; fingerprint?: string }): string {
  return `${copy.id}\u0000${copy.savedAt}\u0000${copy.fingerprint ?? ""}`;
}

/** One rule for which pending Continue copies are still usable. */
export function filterPendingCandidates<T extends { entry: KeptUndoRecoveryEntry; token: string | null }>(
  candidates: readonly T[],
  {
    entries,
    skippedKeys,
    pendingSkipped,
    tokenFor,
  }: {
    entries: readonly KeptUndoRecoveryEntry[];
    skippedKeys: ReadonlySet<string>;
    pendingSkipped: readonly SkippedUndoAllCopy[];
    tokenFor: (id: KeptUndoRecoveryId) => string | null;
  },
): T[] {
  const blocked = new Set(skippedKeys);
  for (const copy of pendingSkipped) blocked.add(skippedUndoAllCopyKey(copy));
  const entryIds = new Set(entries.map((entry) => entry.id));
  return candidates.filter((candidate) => {
    if (blocked.has(skippedUndoAllCopyKey(candidate.entry))) return false;
    if (!entryIds.has(candidate.entry.id)) return false;
    return tokenFor(candidate.entry.id) === candidate.token;
  });
}

export function undoAllFinishedMessage(undone: number, skippedLabels: readonly string[]): string {
  const skipped = formatCopyLabels(skippedLabels);
  const base =
    undone === 0
      ? "No more copies to undo."
      : undone === 1
        ? "1 kept copy undone."
        : `${undone} kept copies undone.`;
  return skipped ? `Skipped ${skipped}. ${base}` : base;
}

export function undoAllStoppedMessage(
  undone: number,
  total: number,
  label: string,
  description: string,
  skippedLabels: readonly string[],
): string {
  const skipped = formatCopyLabels(skippedLabels);
  const skippedPart = skipped ? ` Skipped ${skipped}.` : "";
  return `Undid ${undone} of ${total}.${skippedPart} Stopped at ${label}: ${description}`;
}

export function pendingContinueRestoredMessage(
  waiting: readonly { entry: KeptUndoRecoveryEntry }[],
  skippedLabels: readonly string[],
): string {
  const names = formatCopyLabels(waiting.map((candidate) => candidate.entry.label));
  const waitingText =
    waiting.length === 1 ? `1 copy: ${names}` : `${waiting.length} copies: ${names}`;
  const skipped = formatCopyLabels(skippedLabels);
  return skipped
    ? `Continue is ready for ${waitingText}. Skipped ${skipped}.`
    : `Continue is ready for ${waitingText}.`;
}

export function formatPreviewDropped(dropped: readonly PreviewDroppedCopy[]): string {
  return dropped
    .map((copy) => `Dropped ${copy.label}: ${copy.description}`)
    .join(" ");
}

export function withDroppedMessage(
  message: string,
  dropped: readonly PreviewDroppedCopy[],
): string {
  const droppedText = formatPreviewDropped(dropped);
  return droppedText ? `${message} ${droppedText}` : message;
}

export function noCopiesRestoredMessage(dropped: readonly PreviewDroppedCopy[]): string {
  const droppedText = formatPreviewDropped(dropped);
  return droppedText ? `No copies restored. ${droppedText}` : "No more copies to undo.";
}

/** Wait this long so a burst of storage events counts as one change. */
export const REMOTE_CHANGE_SETTLE_MS = 60;

/** Plain words when another tab already owns a running batch. */
export function batchBusyMessage(): string {
  return "Another tab is running a batch. Wait a moment and try again.";
}

/**
 * Plain words for a Recovery copy removed or replaced in another tab, or null
 * when nothing visible was removed or replaced.
 */
export function describeRemoteKeptUndoChange(
  previous: readonly BatchCopyIdentity[],
  next: readonly BatchCopyIdentity[],
): string | null {
  if (previous.length === 0) return null;
  const nextKeys = new Set(next.map(skippedUndoAllCopyKey));
  const nextIds = new Set(next.map((entry) => entry.id));
  const removed: string[] = [];
  const replaced: string[] = [];
  for (const entry of previous) {
    if (nextKeys.has(skippedUndoAllCopyKey(entry))) continue;
    if (nextIds.has(entry.id)) replaced.push(entry.label);
    else removed.push(entry.label);
  }
  if (removed.length === 0 && replaced.length === 0) return null;
  if (next.length === 0) {
    return previous.length === 1
      ? "Another tab cleared the Recovery copy."
      : "Another tab cleared all Recovery copies.";
  }
  if (removed.length > 0 && replaced.length === 0) {
    return `Another tab removed ${formatCopyLabels(removed)}.`;
  }
  if (replaced.length > 0 && removed.length === 0) {
    return `Another tab replaced ${formatCopyLabels(replaced)}.`;
  }
  const parts: string[] = [];
  if (removed.length > 0) parts.push(`removed ${formatCopyLabels(removed)}`);
  if (replaced.length > 0) parts.push(`replaced ${formatCopyLabels(replaced)}`);
  return `Another tab changed Recovery copies: ${parts.join(", ")}.`;
}

const MAX_TIMER_DELAY = 2_147_483_648;

/** Delay until the soonest kept copy expires, or null when there are none. */
export function nextKeptUndoExpiryDelay(
  entries: readonly { expiresAt: number }[],
  nowMs: number,
): number | null {
  if (entries.length === 0) return null;
  const soonestExpiry = Math.min(...entries.map((entry) => entry.expiresAt));
  return Math.max(0, Math.min(soonestExpiry - nowMs + 25, MAX_TIMER_DELAY));
}
