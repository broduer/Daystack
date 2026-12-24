import { weekKey } from "./dates";
import { emptyReset, type PersistedState } from "./storage";
import { createSeedItems } from "./seed";

/** Empty cards and a fresh Sunday Reset checklist for the week of `now`. */
export function emptyPersistedState(now: Date = new Date()): PersistedState {
  return { items: [], reset: emptyReset(now) };
}

/** Demo cards and a fresh Sunday Reset checklist for the week of `now`. */
export function demoPersistedState(now: Date = new Date()): PersistedState {
  return { items: createSeedItems(now), reset: emptyReset(now) };
}

/** Toggles one Sunday Reset step, starting a fresh list when the week changes. */
export function toggleResetStepState(
  current: PersistedState,
  stepId: string,
  now: Date = new Date(),
): PersistedState {
  const key = weekKey(now);
  const base = current.reset.weekKey === key ? current.reset.done : [];
  const done = base.includes(stepId) ? base.filter((entry) => entry !== stepId) : [...base, stepId];
  return { ...current, reset: { weekKey: key, done } };
}
