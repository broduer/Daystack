import type { Item } from "./types";

export type BulkAction = "close" | "snooze" | "export";

export interface BulkPlan {
  action: BulkAction;
  /** Cards the action applies to. For export, the picked cards that have a date. */
  itemIds: string[];
  /** Dated picked cards for the multi-card `.ics` export. */
  exportItems: Item[];
}

export function pickItemsByIds(items: Item[], ids: Iterable<string>): Item[] {
  const wanted = new Set(ids);
  return items.filter((item) => wanted.has(item.id));
}

/**
 * Works out which picked cards a bulk action can touch.
 * Close and snooze skip cards that are already done; export keeps only cards with a due or expiry date.
 */
export function planBulkAction(action: BulkAction, items: Item[], ids: Iterable<string>): BulkPlan {
  const picked = pickItemsByIds(items, ids);
  if (action === "export") {
    const exportItems = picked.filter((item) => Boolean(item.dueAt || item.expiresAt));
    return { action, itemIds: exportItems.map((item) => item.id), exportItems };
  }
  const actionable = picked.filter((item) => item.status !== "done");
  return { action, itemIds: actionable.map((item) => item.id), exportItems: [] };
}
