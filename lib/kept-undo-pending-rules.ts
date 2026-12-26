import { filterPendingCandidates } from "./kept-undo-batch";
import type {
  KeptUndoRecoveryEntry,
  KeptUndoRecoveryId,
} from "./kept-undo-catalog";
import {
  matchStoredPendingUndoAll,
  type StoredPendingUndoAll,
} from "./kept-undo-pending";
import {
  addSkippedUndoAllCopy,
  skippedUndoAllCopyKey,
  type SkippedUndoAllCopy,
} from "./kept-undo-skipped";

export interface UndoAllCandidate {
  entry: KeptUndoRecoveryEntry;
  token: string | null;
}

export interface PendingUndoAll {
  /** Null after the user brings the stopped copy back into the batch. */
  stopped: SkippedUndoAllCopy | null;
  remaining: UndoAllCandidate[];
  /** Skipped copies in this Continue run, kept for batch messages. */
  skipped: SkippedUndoAllCopy[];
}

export interface ContinueSkipPlan {
  /** Saved skips, pending skips, and the stopped copy for this Continue batch. */
  batchSkipped: SkippedUndoAllCopy[];
  /** Stored skips after the stopped copy is saved, or the same input. */
  savedSkips: readonly SkippedUndoAllCopy[];
  stoppedCopy: SkippedUndoAllCopy | null;
}

/** Result of one skip rule, before the hook saves any state change. */
export interface PendingSkipRuleResult {
  /** Live pending run after the skip, or null when the run ends. */
  pending: PendingUndoAll | null;
  /** Skip list to save after the skip. */
  skipped: readonly SkippedUndoAllCopy[];
  ended: boolean;
}

/** Rebuild result for a saved Continue run, or null when none can continue. */
export interface RestoredPendingRun {
  pending: PendingUndoAll;
  waiting: UndoAllCandidate[];
  skippedLabels: string[];
}

type TokenFor = (id: KeptUndoRecoveryId) => string | null;

function mergeSkippedCopies(
  stored: readonly SkippedUndoAllCopy[],
  copies: readonly SkippedUndoAllCopy[],
): SkippedUndoAllCopy[] {
  let next = [...stored];
  for (const copy of copies) next = addSkippedUndoAllCopy(next, copy);
  return next;
}

/** Skipped and stopped copies held by one pending run. */
export function pendingHeldCopiesOf(pending: PendingUndoAll | null): SkippedUndoAllCopy[] {
  if (!pending) return [];
  return mergeSkippedCopies(
    [],
    pending.stopped ? [...pending.skipped, pending.stopped] : pending.skipped,
  );
}

/** Waiting copies that still match an active entry, skip list, and token. */
export function pendingCandidatesFor(
  pending: PendingUndoAll | null,
  entries: readonly KeptUndoRecoveryEntry[],
  skippedKeys: ReadonlySet<string>,
  tokenFor: TokenFor,
): UndoAllCandidate[] {
  if (!pending) return [];
  return filterPendingCandidates(pending.remaining, {
    entries,
    skippedKeys,
    pendingSkipped: pending.skipped,
    tokenFor,
  });
}

/** Waiting copies whose exact copy or token no longer matches. */
export function pendingDroppedFor(
  pending: PendingUndoAll | null,
  pendingCandidates: readonly UndoAllCandidate[],
): UndoAllCandidate[] {
  if (!pending) return [];
  return pending.remaining.filter((candidate) => !pendingCandidates.includes(candidate));
}

/** Removes one restored copy from the waiting run; null ends the run. */
export function removePendingCopyUpdate(
  pending: PendingUndoAll | null,
  id?: KeptUndoRecoveryId,
): PendingUndoAll | null {
  if (!pending || !id) return pending;
  const remaining = pending.remaining.filter((candidate) => candidate.entry.id !== id);
  const stopped =
    pending.stopped && pending.stopped.id === id ? null : pending.stopped;
  if (remaining.length === 0) return null;
  return { stopped, remaining, skipped: pending.skipped };
}

/**
 * Skip rule for one row: if no usable copy remains, saves every copy the
 * pending run holds into the skip list and ends the run.
 */
export function skipPendingCopyRule(
  pending: PendingUndoAll | null,
  nextStored: readonly SkippedUndoAllCopy[],
  entries: readonly KeptUndoRecoveryEntry[],
  tokenFor: TokenFor,
): PendingSkipRuleResult {
  if (!pending) return { pending, skipped: nextStored, ended: false };
  const candidatesLeft = filterPendingCandidates(pending.remaining, {
    entries,
    skippedKeys: new Set(nextStored.map(skippedUndoAllCopyKey)),
    pendingSkipped: pending.skipped,
    tokenFor,
  });
  if (candidatesLeft.length > 0) return { pending, skipped: nextStored, ended: false };
  return {
    pending: null,
    skipped: mergeSkippedCopies(nextStored, pendingHeldCopiesOf(pending)),
    ended: true,
  };
}

/** Skip all: holds every pending copy and ends the run. */
export function skipAllPendingRule(
  pending: PendingUndoAll | null,
  nextStored: readonly SkippedUndoAllCopy[],
): PendingSkipRuleResult {
  if (!pending) return { pending, skipped: nextStored, ended: false };
  return {
    pending: null,
    skipped: mergeSkippedCopies(nextStored, pendingHeldCopiesOf(pending)),
    ended: true,
  };
}

/** Fresh waiting candidates for every active copy, with this page's tokens. */
export function restartPendingRun(
  activeEntries: readonly KeptUndoRecoveryEntry[],
  tokenFor: TokenFor,
): UndoAllCandidate[] {
  return activeEntries.map((entry) => ({
    entry,
    token: tokenFor(entry.id),
  }));
}

/** Skip list and saved stopped copy for a Continue batch. */
export function continueSkipPlanFor(
  pending: PendingUndoAll | null,
  storedSkips: readonly SkippedUndoAllCopy[],
): ContinueSkipPlan {
  if (!pending) {
    return { batchSkipped: [...storedSkips], savedSkips: storedSkips, stoppedCopy: null };
  }
  const stoppedCopy = pending.stopped;
  const batchSkipped = mergeSkippedCopies(
    storedSkips,
    stoppedCopy ? [...pending.skipped, stoppedCopy] : pending.skipped,
  );
  return {
    batchSkipped,
    savedSkips: stoppedCopy
      ? addSkippedUndoAllCopy(storedSkips, stoppedCopy)
      : storedSkips,
    stoppedCopy,
  };
}

/** Brings one unskipped copy back into the waiting run in list order. */
export function returnPendingCopyUpdate(
  current: PendingUndoAll,
  entry: KeptUndoRecoveryEntry,
  key: string,
  activeEntries: readonly KeptUndoRecoveryEntry[],
  tokenFor: TokenFor,
): PendingUndoAll {
  const stoppedKey = current.stopped ? skippedUndoAllCopyKey(current.stopped) : null;
  const stopped = stoppedKey === key ? null : current.stopped;
  const skipped = current.skipped.filter((copy) => skippedUndoAllCopyKey(copy) !== key);
  const order = new Map(activeEntries.map((item, index) => [item.id, index]));
  const candidate: UndoAllCandidate = { entry, token: tokenFor(entry.id) };
  const remaining = [
    ...current.remaining.filter((item) => item.entry.id !== entry.id),
    candidate,
  ].sort((left, right) => {
    const leftIndex = order.get(left.entry.id) ?? Number.MAX_SAFE_INTEGER;
    const rightIndex = order.get(right.entry.id) ?? Number.MAX_SAFE_INTEGER;
    return leftIndex - rightIndex;
  });
  return { stopped, remaining, skipped };
}

/**
 * Rebuilds a saved Continue run by exact copy identity with fresh tokens.
 * Copies that changed, expired, or were skipped leave the run unable to go on.
 */
export function restorePendingRun(
  stored: StoredPendingUndoAll,
  active: readonly KeptUndoRecoveryEntry[],
  storedSkipped: readonly SkippedUndoAllCopy[],
  tokenFor: TokenFor,
): RestoredPendingRun | null {
  const matched = matchStoredPendingUndoAll(stored, active);
  if (!matched) return null;
  const activeByKey = new Map(
    active.map((entry) => [skippedUndoAllCopyKey(entry), entry]),
  );
  const remaining: UndoAllCandidate[] = [];
  for (const copy of matched.remaining) {
    const entry = activeByKey.get(skippedUndoAllCopyKey(copy));
    if (entry) remaining.push({ entry, token: tokenFor(entry.id) });
  }
  const { stopped, skipped } = matched;
  const waiting = filterPendingCandidates(remaining, {
    entries: active,
    skippedKeys: new Set(storedSkipped.map(skippedUndoAllCopyKey)),
    pendingSkipped: skipped,
    tokenFor,
  });
  if (waiting.length === 0) return null;
  const skippedLabels: string[] = [];
  for (const copy of [...storedSkipped, ...skipped]) skippedLabels.push(copy.label);
  if (stopped) skippedLabels.push(stopped.label);
  return { pending: { stopped, remaining, skipped }, waiting, skippedLabels };
}

/** Fills a missing token only while the exact saved copy is still active. */
export function fillPendingTokens(
  pending: PendingUndoAll,
  entries: readonly KeptUndoRecoveryEntry[],
  tokenFor: TokenFor,
): PendingUndoAll {
  let changed = false;
  const remaining = pending.remaining.map((candidate) => {
    if (candidate.token !== null) return candidate;
    const key = skippedUndoAllCopyKey(candidate.entry);
    const active = entries.find(
      (entry) => entry.id === candidate.entry.id && skippedUndoAllCopyKey(entry) === key,
    );
    if (!active) return candidate;
    const token = tokenFor(candidate.entry.id);
    if (token === null) return candidate;
    changed = true;
    return { ...candidate, token };
  });
  return changed ? { ...pending, remaining } : pending;
}
