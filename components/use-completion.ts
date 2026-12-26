"use client";

import * as React from "react";
import type { Item } from "@/lib/types";
import { useApp, type CompleteResult } from "@/components/app-provider";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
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
  const { completeItem, undoKeptAction } = useApp();
  const { toast } = useToast();
  const { runUndo, runWithKeptCopy, keptCopyActions } = useKeptActionToast();

  return React.useCallback(
    (item: Item, options: CompleteToastOptions): CompleteResult | null => {
      const { result, keptToken } = runWithKeptCopy("cardComplete", () =>
        completeItem(item.id),
      );
      if (!result) return null;
      toast({
        title: `${options.title} · ${result.title}`,
        description: options.describe(result),
        tone: "success",
        ...keptCopyActions("cardComplete", keptToken, (token) =>
          runUndo(() => undoKeptAction("cardComplete", token), {
            success: {
              title: "Complete undone",
              description: `“${result.title}” is back on your stack.`,
              tone: "success",
            },
            failure: {
              title: "Could not undo complete",
              description:
                "The 24-hour Undo copy has expired, a newer complete replaced it, or the card or its repeat changed.",
            },
          }),
        ),
      });
      return result;
    },
    [completeItem, undoKeptAction, toast, runUndo, runWithKeptCopy, keptCopyActions],
  );
}
