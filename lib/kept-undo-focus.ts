import type { KeptUndoRecoveryId } from "./kept-undo-catalog";

export type RowFocusTargetId = KeptUndoRecoveryId | "section";

export interface PendingRowFocus {
  removedId: KeptUndoRecoveryId;
  nextId: RowFocusTargetId;
}

/**
 * Picks where focus goes after a row action: the next row down, else the row
 * above, else the Recovery heading ("section").
 */
export function nextRowFocusTarget(
  entries: readonly { id: KeptUndoRecoveryId }[],
  removedId: KeptUndoRecoveryId,
): PendingRowFocus | null {
  const index = entries.findIndex((entry) => entry.id === removedId);
  if (index < 0) return null;
  const next = entries[index + 1] ?? entries[index - 1];
  return { removedId, nextId: next ? next.id : "section" };
}

/**
 * Resolves a pending focus move against the new list. Null means the row is
 * still present (for example, Undo refused), so focus must not move.
 */
export function resolveRowFocusTarget(
  pending: PendingRowFocus,
  entries: readonly { id: KeptUndoRecoveryId }[],
): RowFocusTargetId | null {
  if (entries.some((entry) => entry.id === pending.removedId)) return null;
  return pending.nextId;
}

/** Moves focus to the next row's first button, or to the Recovery heading. */
export function applyRowFocus(
  target: RowFocusTargetId,
  section: HTMLElement | null,
  heading: HTMLElement | null,
): void {
  if (target === "section") {
    heading?.focus();
    return;
  }
  const row = section?.querySelector(`[data-kept-undo-history-row="${target}"]`);
  const button = row?.querySelector<HTMLElement>("button");
  (button ?? heading)?.focus();
}
