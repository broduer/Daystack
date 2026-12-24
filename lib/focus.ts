import type { Item } from "./types";
import { buildStack, type ScoredItem } from "./stack";

export const FOCUS_CHOICES = [5, 15, 30, 60] as const;
export type FocusChoice = (typeof FOCUS_CHOICES)[number];
export const DEFAULT_FOCUS_MINS = 15;
export const MIN_CUSTOM_FOCUS_MINS = 1;
export const MAX_CUSTOM_FOCUS_MINS = 180;

/** Clamps a custom focus length to a whole number of minutes between 1 and 180. */
export function normalizeFocusMinutes(value: unknown, fallback = DEFAULT_FOCUS_MINS): number {
  const numeric =
    typeof value === "string" && value.trim() !== ""
      ? Number(value)
      : typeof value === "number"
        ? value
        : Number.NaN;
  if (Number.isFinite(numeric)) {
    return Math.min(MAX_CUSTOM_FOCUS_MINS, Math.max(MIN_CUSTOM_FOCUS_MINS, Math.round(numeric)));
  }
  const safeFallback = typeof fallback === "number" && Number.isFinite(fallback) ? fallback : DEFAULT_FOCUS_MINS;
  return Math.min(MAX_CUSTOM_FOCUS_MINS, Math.max(MIN_CUSTOM_FOCUS_MINS, Math.round(safeFallback)));
}

export interface FocusPlan {
  budgetMins: number;
  /** Active cards whose effort fits the chosen window, in stack priority order. */
  eligible: ScoredItem[];
  totalActive: number;
  /** Active cards that need a longer window. */
  skippedCount: number;
}

export function isFocusChoice(value: unknown): value is FocusChoice {
  return typeof value === "number" && (FOCUS_CHOICES as readonly number[]).includes(value);
}

/** Builds the "I have N minutes" plan. Only active cards with effort at or under the budget fit. */
export function buildFocusPlan(items: Item[], minutes: number, now: Date): FocusPlan {
  const budget = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0;
  const stack = buildStack(items, now);
  const all = [...stack.now, ...stack.today, ...stack.week, ...stack.later];
  const eligible = all.filter((entry) => entry.item.effortMins <= budget);
  return {
    budgetMins: budget,
    eligible,
    totalActive: all.length,
    skippedCount: all.length - eligible.length,
  };
}

/**
 * The next card to focus on after the current one is done or snoozed.
 * Wraps around the remaining eligible cards. Returns null when nothing else fits.
 */
export function nextFocusEntry(plan: FocusPlan, currentId: string): ScoredItem | null {
  if (plan.eligible.length === 0) return null;
  const index = plan.eligible.findIndex((entry) => entry.item.id === currentId);
  if (index === -1) {
    return plan.eligible.find((entry) => entry.item.id !== currentId) ?? null;
  }
  if (plan.eligible.length === 1) return null;
  return plan.eligible[(index + 1) % plan.eligible.length];
}

export type FocusSessionStatus = "running" | "paused" | "complete";

export interface FocusSession {
  itemId: string;
  durationSec: number;
  secondsLeft: number;
  status: FocusSessionStatus;
  /** Wall-clock end time while running, so throttled tabs and sleep do not stretch the timer. */
  endsAt: number | null;
  /** When this session started, used as a stable key for completion alerts and saved state. */
  startedAt: number;
  /** Wall-clock time when the session finished, set when the timer reaches zero. */
  completedAt?: number | null;
}

export interface CreateFocusSessionOptions {
  startedAt?: number;
  endsAt?: number | null;
}

export function createFocusSession(
  itemId: string,
  minutes: number,
  nowMs = Date.now(),
  options: CreateFocusSessionOptions = {},
): FocusSession {
  const durationSec = Number.isFinite(minutes) ? Math.max(0, Math.round(minutes * 60)) : 0;
  const status: FocusSessionStatus = durationSec === 0 ? "complete" : "running";
  return {
    itemId,
    durationSec,
    secondsLeft: durationSec,
    status,
    endsAt:
      options.endsAt !== undefined
        ? options.endsAt
        : status === "complete"
          ? null
          : nowMs + durationSec * 1000,
    startedAt: options.startedAt ?? nowMs,
  };
}

export function focusSessionKey(session: Pick<FocusSession, "itemId" | "startedAt">): string {
  return `${session.itemId}:${session.startedAt}`;
}

/**
 * Resyncs a running timer with the wall clock. This is what the UI calls on ticks,
 * focus, and visibility changes, so delayed intervals still show the real time left.
 */
export function syncFocusSession(session: FocusSession, nowMs: number): FocusSession {
  if (session.status !== "running" || session.endsAt === null) return session;
  const remainingMs = session.endsAt - nowMs;
  if (remainingMs <= 0) {
    return { ...session, secondsLeft: 0, status: "complete", endsAt: null, completedAt: session.endsAt ?? nowMs };
  }
  const secondsLeft = Math.ceil(remainingMs / 1000);
  if (secondsLeft === session.secondsLeft) return session;
  return { ...session, secondsLeft, endsAt: session.endsAt };
}

/** Advances a running timer by elapsed seconds. It stops at zero and becomes complete. Paused or complete timers do not change. */
export function focusTick(session: FocusSession, elapsedSec = 1): FocusSession {
  if (session.status !== "running") return session;
  const elapsed = Number.isFinite(elapsedSec) ? Math.max(0, Math.floor(elapsedSec)) : 0;
  if (elapsed === 0) return session;
  const secondsLeft = Math.max(0, session.secondsLeft - elapsed);
  return {
    ...session,
    secondsLeft,
    status: secondsLeft === 0 ? "complete" : "running",
    endsAt: secondsLeft === 0 || session.endsAt === null ? null : session.endsAt,
    completedAt: secondsLeft === 0 ? (session.completedAt ?? session.endsAt ?? null) : session.completedAt,
  };
}

/** Pauses from the remaining time, or resumes with a fresh wall-clock deadline. */
export function toggleFocusPause(session: FocusSession, nowMs = Date.now()): FocusSession {
  if (session.status === "running") return { ...session, status: "paused", endsAt: null };
  if (session.status === "paused") {
    if (session.secondsLeft <= 0) return { ...session, status: "complete", endsAt: null };
    return { ...session, status: "running", endsAt: nowMs + session.secondsLeft * 1000 };
  }
  return session;
}

export type FocusNotificationPermission = "granted" | "denied" | "default" | "unsupported";

export function getFocusNotificationPermission(): FocusNotificationPermission {
  if (typeof Notification === "undefined") return "unsupported";
  const permission = Notification.permission;
  if (permission === "granted") return "granted";
  if (permission === "denied") return "denied";
  return "default";
}

export interface FocusNotificationToggle {
  notify: boolean;
  requestPermission: boolean;
}

/** Decides what the alert toggle should do for the current browser permission. */
export function toggleFocusNotification(
  currentlyOn: boolean,
  permission: FocusNotificationPermission,
): FocusNotificationToggle {
  if (currentlyOn) return { notify: false, requestPermission: false };
  if (permission === "granted") return { notify: true, requestPermission: false };
  if (permission === "default") return { notify: false, requestPermission: true };
  return { notify: false, requestPermission: false };
}

/** Fires a timer-complete notification only when the toggle is on, permission is granted, and it was not sent yet. */
export function shouldFireFocusNotification(input: {
  notify: boolean;
  permission: FocusNotificationPermission;
  status: FocusSessionStatus;
  sessionKey: string;
  notifiedKey: string | null | undefined;
}): boolean {
  return (
    input.notify &&
    input.permission === "granted" &&
    input.status === "complete" &&
    input.notifiedKey !== input.sessionKey
  );
}

/** Elapsed share of the timer, from 0 at the start to 1 when complete. */
export function focusProgress(session: FocusSession): number {
  if (session.durationSec <= 0) return 1;
  const elapsed = session.durationSec - session.secondsLeft;
  return Math.min(1, Math.max(0, elapsed / session.durationSec));
}

/** Clock text such as 15:00 or 00:59. Never shows negative time. */
export function formatFocusClock(secondsLeft: number): string {
  const safe = Number.isFinite(secondsLeft) ? Math.max(0, Math.ceil(secondsLeft)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
