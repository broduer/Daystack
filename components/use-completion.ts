"use client";

import * as React from "react";
import type { Item } from "@/lib/types";
import { useApp, type CompleteResult } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";

interface CompleteToastOptions {
  title: string;
  describe: (result: CompleteResult) => string;
}

/**
 * Completes an item and shows the shared success toast with Undo.
 * Returns null when the item is already closed, so callers can roll back
 * any exit animation.
 */
export function useCompletion() {
  const { completeItem, undoComplete } = useApp();
  const { toast } = useToast();

  return React.useCallback(
    (item: Item, options: CompleteToastOptions): CompleteResult | null => {
      const result = completeItem(item.id);
      if (!result) return null;
      toast({
        title: `${options.title} · ${result.title}`,
        description: options.describe(result),
        tone: "success",
        action: {
          label: "Undo",
          onClick: () =>
            undoComplete(
              item.id,
              result.spawnedId,
              result.historyEntryId,
              result.spawnedHistoryEntryId,
            ),
        },
      });
      return result;
    },
    [completeItem, undoComplete, toast],
  );
}
