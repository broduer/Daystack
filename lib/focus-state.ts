import { z } from "zod";
import { normalizeFocusMinutes, syncFocusSession, type FocusSession } from "./focus";

export const FOCUS_STORAGE_KEY = "daystack:focus:v1";

export interface FocusState {
  minutes: number;
  notify: boolean;
  active: boolean;
  session: FocusSession | null;
  cleared: boolean;
  notifiedSessionKey: string | null;
}

export function defaultFocusState(): FocusState {
  return {
    minutes: 15,
    notify: false,
    active: false,
    session: null,
    cleared: false,
    notifiedSessionKey: null,
  };
}

const focusSessionSchema = z.object({
  itemId: z.string().min(1),
  durationSec: z.number().finite().nonnegative(),
  secondsLeft: z.number().finite().nonnegative(),
  status: z.enum(["running", "paused", "complete"]),
  endsAt: z.number().finite().nullable(),
  startedAt: z.number().finite(),
  completedAt: z.number().finite().nullable().optional(),
});

const focusStateSchema = z.object({
  version: z.literal(1),
  minutes: z.number().finite(),
  notify: z.boolean(),
  active: z.boolean(),
  session: focusSessionSchema.nullable(),
  cleared: z.boolean().optional(),
  notifiedSessionKey: z.string().nullable().optional(),
});

/**
 * Restores a saved focus session. Running timers resync against the wall clock,
 * so a reload or a long sleep restores the real time left, not the old seconds.
 */
export function parseFocusState(raw: string | null, nowMs: number = Date.now()): FocusState {
  if (!raw) return defaultFocusState();
  try {
    const parsed = focusStateSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return defaultFocusState();
    const data = parsed.data;
    const minutes = normalizeFocusMinutes(data.minutes);
    const session = data.session as FocusSession | null;
    const active = Boolean(data.active && session);
    if (!active || !session) {
      return {
        minutes,
        notify: data.notify,
        active: false,
        session: null,
        cleared: Boolean(data.cleared),
        notifiedSessionKey: null,
      };
    }
    return {
      minutes,
      notify: data.notify,
      active: true,
      session: syncFocusSession(session, nowMs),
      cleared: false,
      notifiedSessionKey: data.notifiedSessionKey ?? null,
    };
  } catch {
    return defaultFocusState();
  }
}

export function serializeFocusState(state: FocusState): string {
  const active = Boolean(state.active && state.session);
  return JSON.stringify({
    version: 1,
    minutes: normalizeFocusMinutes(state.minutes),
    notify: state.notify,
    active,
    session: active ? state.session : null,
    cleared: Boolean(state.cleared),
    notifiedSessionKey: active ? state.notifiedSessionKey : null,
  });
}
