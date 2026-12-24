"use client";

import * as React from "react";
import { usePantryCoreActions } from "@/components/use-pantry-core-actions";
import { usePantryDataAccess } from "@/components/use-pantry-data-access";
import { usePantryDeleteAction } from "@/components/use-pantry-delete-action";
import { usePantryRestockActions } from "@/components/use-pantry-restock-actions";
import { usePantryShoppingActions } from "@/components/use-pantry-shopping-actions";
import type {
  PantryActionDeps,
  PantryActionOptions,
} from "@/components/pantry-action-types";

export type { PantryActionOptions } from "@/components/pantry-action-types";

/**
 * Card, Pantry, and shopping action callbacks. Four domain hooks hold the
 * callbacks: core card actions, restock, shopping, and delete. AppProvider
 * binds state, sections, and commit here so the provider body stays focused
 * on wiring.
 */
export function usePantryActions(options: PantryActionOptions) {
  const access = usePantryDataAccess(options);
  const deps = React.useMemo<PantryActionDeps>(
    () => ({ ...options, ...access }),
    [options, access],
  );
  const core = usePantryCoreActions(deps);
  const restock = usePantryRestockActions(deps);
  const shopping = usePantryShoppingActions(deps);
  const removal = usePantryDeleteAction(deps);

  return React.useMemo(
    () => ({
      ...core,
      ...restock,
      ...shopping,
      ...removal,
    }),
    [core, restock, shopping, removal],
  );
}
