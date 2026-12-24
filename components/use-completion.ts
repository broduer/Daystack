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
  const { completeItem, undoKeptCardComplete, getCardCompleteUndoToken } = useApp();
  const { toast } = useToast();

  return React.useCallback(
    (item: Item, options: CompleteToastOptions): CompleteResult | null => {
      const result = completeItem(item.id);
      if (!result) return null;
      const undoToken = getCardCompleteUndoToken() ?? undefined;
      toast({
        title: `${options.title} · ${result.title}`,
        description: options.describe(result),
        tone: "success",
        action: {
          label: "Undo",
          onClick: () => {
            if (!undoKeptCardComplete(undoToken)) {
              toast({
                title: "Could not undo complete",
                description:
                  "The 24-hour Undo copy has expired, a newer complete replaced it, or the card or its repeat changed.",
                tone: "danger",
              });
              return;
            }
            toast({
              title: "Complete undone",
              description: `“${result.title}” is back on your stack.`,
              tone: "success",
            });
          },
        },
      });
      return result;
    },
    [completeItem, undoKeptCardComplete, getCardCompleteUndoToken, toast],
  );
}
