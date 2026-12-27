"use client";

import * as React from "react";
import { Bell, Check, Clock3, Pause, Play, RotateCcw, TimerReset, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CategoryIcon } from "@/components/category-icon";
import { useApp } from "@/components/app-provider";
import { useFocus } from "@/components/focus-provider";
import { useCompletion } from "@/components/use-completion";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import {
  FOCUS_CHOICES,
  MAX_CUSTOM_FOCUS_MINS,
  MIN_CUSTOM_FOCUS_MINS,
  buildFocusPlan,
  formatFocusClock,
  focusProgress,
  isFocusChoice,
  nextFocusEntry,
  normalizeFocusMinutes,
} from "@/lib/focus";
import { formatMinutes, formatShortDate, formatTime } from "@/lib/dates";
import { getNativeReminderPlatform } from "@/lib/native-reminders";
import type { ScoredItem } from "@/lib/stack";
import type { Item } from "@/lib/types";
import { cn } from "@/lib/utils";

const TONE_MAP = { danger: "danger", warn: "warn", accent: "accent", neutral: "neutral" } as const;

function NotifyToggle({
  notify,
  native,
  onToggle,
}: {
  notify: boolean;
  native: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={notify}
      aria-label={native ? "Notify for due times" : "Notify for due times and timer ends"}
      onClick={onToggle}
      title={
        native
          ? notify
            ? "Due-time reminders are on, even while Daystack is closed"
            : "Turn on due-time reminders, even while Daystack is closed"
          : notify
            ? "Due-time and timer alerts are on"
            : "Turn on due-time and timer alerts"
      }
      className={cn(
        "inline-flex h-9 items-center gap-2 rounded-full border px-3 text-[11px] font-semibold transition",
        notify
          ? "border-accent/40 bg-accent/[0.1] text-accent"
          : "border-line bg-canvas/45 text-muted hover:border-line-strong hover:text-ink",
      )}
    >
      <span
        className={cn(
          "relative h-4 w-7 shrink-0 rounded-full transition-colors",
          notify ? "bg-accent" : "bg-white/[0.12]",
        )}
        aria-hidden="true"
      >
        <span
          className={cn(
            "absolute top-0.5 h-3 w-3 rounded-full bg-canvas transition-transform",
            notify ? "translate-x-3.5" : "translate-x-0.5",
          )}
        />
      </span>
      <Bell className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      {notify ? "Alerts on" : "Notify for due times"}
    </button>
  );
}

export function FocusPlanner({ items, now }: { items: Item[]; now: Date }) {
  const { snoozeItem } = useApp();
  const {
    minutes,
    notify,
    active,
    session,
    cleared,
    setMinutes,
    startFocus: startFocusSession,
    pauseOrResume,
    restartTimer,
    exitFocus,
    advanceFocus,
    toggleNotify,
  } = useFocus();
  const complete = useCompletion();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const [customDraft, setCustomDraft] = React.useState(() => (isFocusChoice(minutes) ? "" : String(minutes)));
  const editingCustomRef = React.useRef(false);
  const [nativeReminders, setNativeReminders] = React.useState(false);

  React.useEffect(() => {
    setNativeReminders(getNativeReminderPlatform() !== null);
  }, []);

  React.useEffect(() => {
    if (editingCustomRef.current) return;
    setCustomDraft(isFocusChoice(minutes) ? "" : String(minutes));
  }, [minutes]);

  const sessionMinutes = session ? Math.max(1, Math.round(session.durationSec / 60)) : minutes;
  const planMinutes = active && session ? sessionMinutes : minutes;
  const plan = React.useMemo(() => buildFocusPlan(items, planMinutes, now), [items, planMinutes, now]);
  const focused =
    active && session
      ? (plan.eligible.find((entry) => entry.item.id === session.itemId) ?? plan.eligible[0] ?? null)
      : null;

  const handleCustomChange = (value: string) => {
    editingCustomRef.current = true;
    setCustomDraft(value);
    if (value.trim() === "") return;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    const rounded = Math.round(parsed);
    if (rounded >= MIN_CUSTOM_FOCUS_MINS && rounded <= MAX_CUSTOM_FOCUS_MINS) {
      setMinutes(rounded);
    }
  };

  const commitCustomDraft = () => {
    editingCustomRef.current = false;
    const next = normalizeFocusMinutes(customDraft, minutes);
    setMinutes(next);
    setCustomDraft(isFocusChoice(next) ? "" : String(next));
  };

  const handleStart = (entry: ScoredItem) => {
    startFocusSession(entry.item.id);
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
    advanceFocus(next?.item.id ?? null);
  };

  const handleSnooze = () => {
    if (!focused) return;
    const current = focused.item;
    const next = nextFocusEntry(plan, current.id);
    const { result: until, keptActions } = runKeptAction("cardSnooze", () =>
      snoozeItem(current.id),
    );
    if (!until) return;
    toast({
      title: `Snoozed · ${current.title}`,
      description: `It comes back tomorrow at ${formatTime(new Date(until))}.`,
      ...keptActions,
    });
    advanceFocus(next?.item.id ?? null);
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
                      : `One thing for ${sessionMinutes} minutes.`}
                </h2>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <NotifyToggle notify={notify} native={nativeReminders} onToggle={() => void toggleNotify()} />
              <Button variant="ghost" size="sm" className="h-9 px-3 text-xs" onClick={exitFocus}>
                <X className="h-3.5 w-3.5" strokeWidth={2} />
                End focus
              </Button>
            </div>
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
                Time is up. Mark it done, snooze it, or give it another {sessionMinutes} minutes.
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
                <Button variant="secondary" size="sm" onClick={pauseOrResume} className="h-11 px-3.5 text-[13px]">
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
                  I have <span className="text-accent">{minutes} {minutes === 1 ? "minute" : "minutes"}.</span>
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">
                  Pick a window. Only cards whose effort fits show up.
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-2 sm:items-end">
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
                        setCustomDraft("");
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
                <label className="inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-canvas/45 px-3 focus-within:border-accent/50">
                  <span className="text-[11px] font-bold text-muted">Custom</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={MIN_CUSTOM_FOCUS_MINS}
                    max={MAX_CUSTOM_FOCUS_MINS}
                    aria-label="Custom focus minutes"
                    placeholder="—"
                    value={customDraft}
                    onChange={(event) => handleCustomChange(event.target.value)}
                    onBlur={commitCustomDraft}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        event.currentTarget.blur();
                      }
                    }}
                    className="h-8 w-11 bg-transparent text-center text-xs font-bold text-ink outline-none tabular-nums placeholder:text-faint [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <span className="text-[11px] text-faint">min</span>
                </label>
              </div>
              <NotifyToggle notify={notify} native={nativeReminders} onToggle={() => void toggleNotify()} />
            </div>
          </div>

          {cleared && plan.eligible.length === 0 ? (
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
              <p className="text-sm font-semibold text-ink">No active card fits in {planMinutes} {planMinutes === 1 ? "minute" : "minutes"}.</p>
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
                  onClick={() => handleStart(plan.eligible[0])}
                >
                  <Play className="h-4 w-4" strokeWidth={2.2} />
                  Start focus · {planMinutes} min
                </Button>
              </div>
              <ul className="mt-3 grid gap-2 sm:grid-cols-2" aria-label={`Cards that fit in ${planMinutes} minutes`}>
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
