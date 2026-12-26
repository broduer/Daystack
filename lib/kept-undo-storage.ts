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

/** One danger toast for a kept Undo save that could not be written. */
export function keptUndoStorageFullToast() {
  return {
    title: KEPT_UNDO_STORAGE_FULL_TITLE,
    description: KEPT_UNDO_STORAGE_FULL_MESSAGE,
    tone: "danger" as const,
  };
}
