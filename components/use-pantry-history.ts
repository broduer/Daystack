"use client";

import * as React from "react";
import type { ItemHistoryEntry } from "@/lib/item-history";

const EMPTY: ItemHistoryEntry[] = [];

/** Groups Pantry item history by item once per history change. */
export function usePantryHistory(itemHistory: ItemHistoryEntry[]) {
  return React.useMemo(() => {
    const byItem = new Map<string, ItemHistoryEntry[]>();
    for (const entry of itemHistory) {
      const list = byItem.get(entry.itemId);
      if (list) list.push(entry);
      else byItem.set(entry.itemId, [entry]);
    }
    return {
      all: itemHistory,
      count: itemHistory.length,
      forItem: (itemId: string): ItemHistoryEntry[] => byItem.get(itemId) ?? EMPTY,
    };
  }, [itemHistory]);
}
