"use client";

import * as React from "react";
import { Check, Clock3, Pause, Play, RotateCcw, TimerReset, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CategoryIcon } from "@/components/category-icon";
import { useApp } from "@/components/app-provider";
import { useCompletion } from "@/components/use-completion";
import { useToast } from "@/components/ui/toast";
import {
  FOCUS_CHOICES,
  buildFocusPlan,
  createFocusSession,
  focusProgress,
  formatFocusClock,
  nextFocusEntry,
  syncFocusSession,
  toggleFocusPause,
  type FocusChoice,
  type FocusSession,
} from "@/lib/focus";
import { formatMinutes, formatShortDate, formatTime } from "@/lib/dates";
import type { ScoredItem } from "@/lib/stack";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";

const TONE_MAP = { danger: "danger", warn: "warn", accent: "accent", neutral: "neutral" } as const;

export function FocusPlanner({ items, now }: { items: Item[]; now: Date }) {
  const { snoozeItem, wakeItem } = useApp();
  const complete = useCompletion();
  const { toast } = useToast();
  const [minutes, setMinutes] = React.useState<FocusChoice>(15);
  const [active, setActive] = React.useState(false);
  const [session, setSession] = React.useState<FocusSession | null>(null);
  const [cleared, setCleared] = React.useState(false);
  const completeToastRef = React.useRef<string | null>(null);

  const plan = React.useMemo(() => buildFocusPlan(items, minutes, now), [items, minutes, now]);
  const focused = active && session
    ? (plan.eligible.find((entry) => entry.item.id === session.itemId) ?? plan.eligible[0] ?? null)
    : null;
  const sessionStatus = session?.status ?? null;
  const sessionItemId = session?.itemId ?? null;

  React.useEffect(() => {
    if (!active || sessionStatus !== "running") return;
    const sync = () => setSession((prev) => (prev ? syncFocusSession(prev, Date.now()) : prev));
    const timer = window.setInterval(sync, 250);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [active, sessionStatus]);

  React.useEffect(() => {
    if (!active || sessionStatus !== "complete" || !sessionItemId || !focused) return;
    if (completeToastRef.current === sessionItemId) return;
    completeToastRef.current = sessionItemId;
    toast({
      title: "Time's up",
      description: `Finish ${focused.item.title} or snooze it for tomorrow.`,
      tone: "default",
    });
  }, [active, sessionStatus, sessionItemId, focused, toast]);

  // If the focused card disappears (for example, another tab closes or snoozes it),
  // move the timer to the next fitting card, or end the session when none remain.
  React.useEffect(() => {
    if (!active || !sessionItemId) return;
    if (plan.eligible.some((entry) => entry.item.id === sessionItemId)) return;
    const next = plan.eligible[0] ?? null;
    completeToastRef.current = null;
    if (next) {
      setSession(createFocusSession(next.item.id, minutes));
    } else {
      setActive(false);
      setSession(null);
      setCleared(true);
    }
  }, [active, sessionItemId, plan, minutes]);

  const startFocus = (entry: ScoredItem) => {
    completeToastRef.current = null;
    setCleared(false);
    setActive(true);
    setSession(createFocusSession(entry.item.id, minutes));
  };

  const exitFocus = () => {
    setActive(false);
    setSession(null);
    completeToastRef.current = null;
  };

  const handleDone = () => {
    if (!focused) return;
    const current = focused.item;
    const next = nextFocusEntry(plan, current.id);
    const result = complete(current, {
      title: "Done",
      describe: (done) =>
        done.spawnedId && done.nextDate
          ? `Next one is set for ${formatShortDate(done.nextDate)}.`
          : done.spawnedId
            ? "The next repeat is scheduled."
            : "One less thing on your mind.",
    });
    if (!result) return;
    if (next) {
      completeToastRef.current = null;
      setSession(createFocusSession(next.item.id, minutes));
    } else {
      exitFocus();
      setCleared(true);
    }
  };

  const handleSnooze = () => {
    if (!focused) return;
    const current = focused.item;
    const next = nextFocusEntry(plan, current.id);
    const until = snoozeItem(current.id);
    if (!until) return;
    toast({
      title: `Snoozed · ${current.title}`,
      description: `It comes back tomorrow at ${formatTime(new Date(until))}.`,
      action: { label: "Undo", onClick: () => wakeItem(current.id) },
    });
    if (next) {
      completeToastRef.current = null;
      setSession(createFocusSession(next.item.id, minutes));
    } else {
      exitFocus();
      setCleared(true);
    }
  };

  const restartTimer = () => {
    if (!focused) return;
    completeToastRef.current = null;
    setSession(createFocusSession(focused.item.id, minutes));
  };

  return (
    <section
      aria-labelledby="focus-plan-title"
      className="mt-7 animate-rise rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-5"
    >
      {active && focused && session ? (
        <div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent/12 text-accent">
                <TimerReset className="h-5 w-5" strokeWidth={1.9} />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">Focus plan</p>
                <h2 id="focus-plan-title" className="mt-1 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink">
                  {session.status === "complete"
                    ? "Time is up."
                    : session.status === "paused"
                      ? "Paused. Breathe."
                      : `One thing for ${minutes} minutes.`}
                </h2>
              </div>
            </div>
            <Button variant="ghost" size="sm" className="h-9 px-3 text-xs" onClick={exitFocus}>
              <X className="h-3.5 w-3.5" strokeWidth={2} />
              End focus
            </Button>
          </div>

          <div className="mt-4 rounded-3xl border border-line bg-canvas/45 p-4 sm:p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 items-start gap-3">
                <CategoryIcon category={focused.item.category} className="mt-0.5 h-10 w-10 sm:h-11 sm:w-11" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <span className="text-[10.5px] font-bold uppercase tracking-[0.17em] text-faint">
                      {focused.item.category}
                    </span>
                    <Badge tone={TONE_MAP[focused.reason.tone]} size="sm">
                      {focused.reason.label}
                    </Badge>
                  </div>
                  <h3 className="mt-2 break-words text-[1.06rem] font-bold leading-snug tracking-[-0.012em] text-ink sm:text-[1.2rem]">
                    {focused.item.title}
                  </h3>
                  <p className="mt-1.5 break-words text-[13.5px] leading-relaxed text-muted sm:text-sm">
                    {focused.item.nextAction}
                  </p>
                  <p className="mt-2 text-xs text-faint">Estimated effort: {formatMinutes(focused.item.effortMins)}</p>
                </div>
              </div>

              <div className="shrink-0 text-left sm:text-right">
                <p
                  role="timer"
                  aria-live="off"
                  className="font-display text-[2.7rem] font-semibold leading-none tracking-[-0.03em] text-ink tabular-nums sm:text-[3rem]"
                >
                  {formatFocusClock(session.secondsLeft)}
                </p>
                <p className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.15em] text-faint">
                  {session.status === "complete" ? "Timer done" : session.status === "paused" ? "Paused" : "Focus time"}
                </p>
              </div>
            </div>

            <div
              className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]"
              role="progressbar"
              aria-label="Focus timer progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(focusProgress(session) * 100)}
            >
              <div
                className="h-full rounded-full bg-accent transition-all duration-1000 ease-linear"
                style={{ width: `${Math.round(focusProgress(session) * 100)}%` }}
              />
            </div>

            {session.status === "complete" ? (
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Time is up. Mark it done, snooze it, or give it another {minutes} minutes.
              </p>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
              <Button
                variant="primary"
                size="sm"
                onClick={handleDone}
                className="h-11 flex-1 px-4 text-[13px] sm:flex-none sm:min-w-[7.5rem]"
              >
                <Check className="h-4 w-4" strokeWidth={2.4} />
                Done
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSnooze}
                className="h-11 px-3.5 text-[13px]"
                aria-label={`Snooze ${focused.item.title} until tomorrow morning`}
              >
                <Clock3 className="h-4 w-4" strokeWidth={1.9} />
                Snooze
              </Button>
              {session.status === "complete" ? (
                <Button variant="secondary" size="sm" onClick={restartTimer} className="h-11 px-3.5 text-[13px]">
                  <RotateCcw className="h-4 w-4" strokeWidth={1.9} />
                  Restart timer
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setSession((prev) => {
                      if (!prev) return prev;
                      const synced = syncFocusSession(prev, Date.now());
                      return toggleFocusPause(synced, Date.now());
                    })
                  }
                  className="h-11 px-3.5 text-[13px]"
                >
                  {session.status === "paused" ? (
                    <Play className="h-4 w-4" strokeWidth={2} />
                  ) : (
                    <Pause className="h-4 w-4" strokeWidth={2} />
                  )}
                  {session.status === "paused" ? "Resume" : "Pause"}
                </Button>
              )}
              <span className="ml-auto text-[11px] font-semibold text-faint">
                {plan.eligible.length} {plan.eligible.length === 1 ? "card fits" : "cards fit"} this window
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent/12 text-accent">
                <TimerReset className="h-5 w-5" strokeWidth={1.9} />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">Focus plan</p>
                <h2 id="focus-plan-title" className="mt-1 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink">
                  I have <span className="text-accent">{minutes} minutes.</span>
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  Pick a window. Only cards whose effort fits show up.
                </p>
              </div>
            </div>
            <div role="group" aria-label="Focus time" className="flex flex-wrap gap-1.5 sm:justify-end">
              {FOCUS_CHOICES.map((choice) => {
                const selected = choice === minutes;
                return (
                  <button
                    key={choice}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setMinutes(choice);
                      setCleared(false);
                    }}
                    className={cn(
                      "h-10 rounded-full border px-3.5 text-xs font-bold tabular-nums transition",
                      selected
                        ? "border-accent/50 bg-accent text-accent-ink"
                        : "border-line bg-canvas/45 text-muted hover:border-line-strong hover:text-ink",
                    )}
                  >
                    {choice} min
                  </button>
                );
              })}
            </div>
          </div>

          {cleared ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-accent/25 bg-accent/[0.07] px-4 py-3 text-xs leading-relaxed text-accent">
              <Check className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.4} />
              <span>
                <span className="block font-bold">Window cleared.</span>
                <span className="text-accent/85">Every card that fit is closed or snoozed. Pick another window when you are ready.</span>
              </span>
            </div>
          ) : null}

          {plan.eligible.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-line-strong bg-canvas/35 px-4 py-4">
              <p className="text-sm font-semibold text-ink">No active card fits in {minutes} minutes.</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                {plan.totalActive === 0
                  ? "Everything is closed for now. Dump something new when it comes up."
                  : `${plan.skippedCount} active ${plan.skippedCount === 1 ? "card needs" : "cards need"} more time. Pick a longer window or split a big card into a 2-minute start.`}
              </p>
            </div>
          ) : (
            <>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-muted">
                  {plan.eligible.length} {plan.eligible.length === 1 ? "card fits" : "cards fit"} this window
                  {plan.skippedCount > 0
                    ? ` · ${plan.skippedCount} ${plan.skippedCount === 1 ? "needs" : "need"} more time`
                    : ""}
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  className="h-10 px-4"
                  onClick={() => startFocus(plan.eligible[0])}
                >
                  <Play className="h-4 w-4" strokeWidth={2.2} />
                  Start focus · {minutes} min
                </Button>
              </div>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2" aria-label={`Cards that fit in ${minutes} minutes`}>
                {plan.eligible.map((entry, index) => (
                  <li
                    key={entry.item.id}
                    className="flex items-center gap-3 rounded-2xl border border-line/80 bg-canvas/40 px-3.5 py-3"
                  >
                    <CategoryIcon category={entry.item.category} className="h-9 w-9 rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{entry.item.title}</p>
                      <p className="mt-0.5 truncate text-[11px] text-faint">
                        {formatMinutes(entry.item.effortMins)} · {entry.reason.label}
                      </p>
                    </div>
                    {index === 0 ? (
                      <Badge tone="accent" size="sm">
                        Up first
                      </Badge>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}
