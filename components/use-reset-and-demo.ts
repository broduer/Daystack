"use client";

import * as React from "react";
import {
  demoPersistedState,
  emptyPersistedState,
  toggleResetStepState,
} from "@/lib/reset-demo";
import type { PersistedState } from "@/lib/storage";

interface UseResetAndDemoOptions {
  stateRef: { current: PersistedState };
  commit: (next: PersistedState) => void;
  clearLocalData: () => void;
}

/**
 * Sunday Reset toggles and the demo/reset actions. AppProvider binds state,
 * commit, and the store cleanup callback here so the provider stays small.
 */
export function useResetAndDemo({ stateRef, commit, clearLocalData }: UseResetAndDemoOptions) {
  const toggleResetStep = React.useCallback(
    (stepId: string) => {
      const current = stateRef.current;
      const next = toggleResetStepState(current, stepId, new Date());
      if (next.reset.weekKey === current.reset.weekKey && next.reset.done === current.reset.done) return;
      commit(next);
    },
    [stateRef, commit],
  );

  const loadDemo = React.useCallback((): number => {
    const next = demoPersistedState(new Date());
    commit(next);
    clearLocalData();
    return next.items.length;
  }, [commit, clearLocalData]);

  const resetAll = React.useCallback(() => {
    commit(emptyPersistedState(new Date()));
    clearLocalData();
  }, [commit, clearLocalData]);

  return React.useMemo(
    () => ({ toggleResetStep, loadDemo, resetAll }),
    [toggleResetStep, loadDemo, resetAll],
  );
}
