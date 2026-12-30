"use client";

import * as React from "react";
import { deepEqual } from "@/lib/deep-equal";
import {
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  emptyPantryWeekPlan,
  normalizePantryWeekPlan,
  parsePantryWeekPlan,
  serializePantryWeekPlan,
  type PantryWeekPlan,
} from "@/lib/pantry-week-plan";
import { writeLocalStorageValue } from "@/lib/storage-write";

/** Offline store for the Pantry use-it-up week plan. */
export function usePantryWeekPlanStore() {
  const [weekPlan, setWeekPlanState] = React.useState<PantryWeekPlan>(() => emptyPantryWeekPlan());
  const planRef = React.useRef<PantryWeekPlan>(weekPlan);
  const hydratedRef = React.useRef(false);

  const applyPlan = React.useCallback((next: PantryWeekPlan, write: boolean) => {
    const normalized = normalizePantryWeekPlan(next);
    if (deepEqual(planRef.current, normalized)) return;
    planRef.current = normalized;
    setWeekPlanState(normalized);
    if (write && hydratedRef.current) {
      try {
        writeLocalStorageValue(PANTRY_WEEK_PLAN_STORAGE_KEY, serializePantryWeekPlan(normalized), {
          warnLabel: "[daystack] Could not save the week plan.",
        });
      } catch {
        // The live plan stays usable even when browser storage is blocked.
      }
    }
  }, []);

  const setWeekPlan = React.useCallback(
    (next: PantryWeekPlan) => applyPlan(next, true),
    [applyPlan],
  );
  const getWeekPlan = React.useCallback(() => planRef.current, []);

  const hydrate = React.useCallback(() => {
    let loaded = emptyPantryWeekPlan();
    try {
      loaded = parsePantryWeekPlan(window.localStorage.getItem(PANTRY_WEEK_PLAN_STORAGE_KEY));
    } catch {
      loaded = emptyPantryWeekPlan();
    }
    hydratedRef.current = true;
    planRef.current = loaded;
    setWeekPlanState(loaded);
    return loaded;
  }, []);

  const clearLocal = React.useCallback(() => {
    applyPlan(emptyPantryWeekPlan(), true);
  }, [applyPlan]);

  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== PANTRY_WEEK_PLAN_STORAGE_KEY) return;
      applyPlan(parsePantryWeekPlan(event.newValue), false);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [applyPlan]);

  return React.useMemo(
    () => ({ weekPlan, getWeekPlan, setWeekPlan, hydrate, clearLocal }),
    [weekPlan, getWeekPlan, setWeekPlan, hydrate, clearLocal],
  );
}
