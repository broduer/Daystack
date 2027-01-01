import { createKeptClearUndoHelper } from "./kept-clear-undo";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import { itemHistoryEntriesSchema, normalizeItemHistory, type ItemHistoryEntry } from "./item-history";

const itemHistoryClearUndo = createKeptClearUndoHelper<ItemHistoryEntry>({
  key: KEPT_UNDO_KEYS.itemHistoryClear,
  parseEntries(value) {
    const parsed = itemHistoryEntriesSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  },
  normalizeEntries: normalizeItemHistory,
});

export const itemHistoryClearUndoStore = itemHistoryClearUndo.store;
export const createItemHistoryClearUndoRecord = itemHistoryClearUndo.create;
