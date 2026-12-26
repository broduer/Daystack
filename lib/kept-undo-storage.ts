/** One plain message for every kept Undo write that fails because storage is full. */
export const KEPT_UNDO_STORAGE_FULL_MESSAGE =
  "Browser storage is full. Your kept copies stay here. Free some space, then try again.";

export const KEPT_UNDO_STORAGE_FULL_TITLE = "Could not save kept Undo copy";

/** Adds the one storage-full sentence after a result that also needs its own words. */
export function withKeptUndoStorageFullMessage(message: string): string {
  return message.includes(KEPT_UNDO_STORAGE_FULL_MESSAGE)
    ? message
    : `${message} ${KEPT_UNDO_STORAGE_FULL_MESSAGE}`;
}

/** Free-space steps shown in Recovery after a save failed because storage is full. */
export function keptUndoStorageFullGuidance(canClearCopies: boolean): string {
  return canClearCopies
    ? "Storage is full. Clear old copies or active copies here, or free space in your browser, then try again. Your copies stay saved until you clear them."
    : "Storage is full. Free space in your browser, then try again.";
}
