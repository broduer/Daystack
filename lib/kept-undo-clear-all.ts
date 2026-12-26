function activeCopiesText(activeCount: number): string {
  return activeCount === 1 ? "1 active copy" : `${activeCount} active copies`;
}

function skippedCopiesText(skippedCount: number): string {
  if (skippedCount === 0) return "";
  return skippedCount === 1
    ? ", including 1 skipped copy"
    : `, including ${skippedCount} skipped copies`;
}

/** Plain wording shared by the Clear all confirm dialog and result message. */
export function clearAllCopySummary(activeCount: number, skippedCount: number): string {
  return `${activeCopiesText(activeCount)}${skippedCopiesText(skippedCount)}`;
}

export function clearAllDialogDescription(
  activeCount: number,
  skippedCount: number,
  hasPendingContinue: boolean,
): string {
  const pending = hasPendingContinue ? " Any pending Continue run also ends." : "";
  return `This removes ${activeCopiesText(activeCount)} from this device${skippedCopiesText(skippedCount)}.${pending} Your cards, logs, and other data stay as they are. You can press Undo clear for 5 minutes.`;
}

export function clearAllResultMessage(activeCount: number, skippedCount: number): string {
  return `Cleared ${clearAllCopySummary(activeCount, skippedCount)}.`;
}
