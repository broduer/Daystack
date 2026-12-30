/** Storage keys for every kept Undo copy. Old keys stay the same. */
export const KEPT_UNDO_KEYS = {
  reviewLog: "daystack:review-log-undo:v1",
  reminderHistory: "daystack:reminder-history-undo:v1",
  focusHistory: "daystack:focus-history-undo:v1",
  deletedItem: "daystack:item-delete-undo:v1",
  restock: "daystack:restock-undo:v1",
  shoppingRow: "daystack:shopping-row-undo:v1",
  cardEdit: "daystack:card-edit-undo:v1",
  repeat: "daystack:repeat-undo:v1",
  cardComplete: "daystack:card-complete-undo:v1",
  cardSplit: "daystack:card-split-undo:v1",
  cardSnooze: "daystack:card-snooze-undo:v1",
  pantryAdd: "daystack:pantry-add-undo:v1",
  bulkCards: "daystack:bulk-card-undo:v1",
  reviewBulkMove: "daystack:review-bulk-move-undo:v1",
  shoppingExtra: "daystack:shopping-extra-undo:v1",
  bulkPantry: "daystack:bulk-pantry-undo:v1",
  pantryMerge: "daystack:pantry-merge-undo:v1",
  cardMerge: "daystack:card-merge-undo:v1",
  pantryWeekPlan: "daystack:pantry-week-plan-undo:v1",
  shoppingOrder: "daystack:shopping-order-undo:v1",
  itemHistoryRestore: "daystack:item-history-restore-undo:v1",
  restore: "daystack:restore-undo:v1",
  safety: "daystack:safety-undo:v1",
  shoppingTrip: "daystack:shopping-trip-summary:v1",
} as const;

export type KeptUndoKeyName = keyof typeof KEPT_UNDO_KEYS;
