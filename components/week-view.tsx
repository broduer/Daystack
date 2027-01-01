"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock3,
  MapPin,
  Plus,
  Printer,
  Sparkles,
  TimerReset,
  Trash2,
  Utensils,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CategoryIcon } from "@/components/category-icon";
import { BackupControls } from "@/components/backup-controls";
import { DamagedDataCard } from "@/components/damaged-data-card";
import { CalendarExportButton } from "@/components/calendar-export-button";
import { CardEditButton } from "@/components/card-edit-button";
import { RepeatQuickMenu, RepeatSummaryLine } from "@/components/repeat-quick-menu";
import { WeekReviewPanel } from "@/components/week-review-panel";
import { FocusHeatmap } from "@/components/focus-heatmap";
import { CalendarReminderCard } from "@/components/calendar-settings";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SafetyReplaceDialog } from "@/components/safety-replace-dialog";
import { WeekDigestDialog } from "@/components/week-digest-dialog";
import { useWeekDigestArchive } from "@/components/use-week-digest-archive";
import { buildWeekDigest } from "@/lib/week-digest";
import { readBrowserStorageValue } from "@/lib/browser-storage";
import { PANTRY_WEEK_PLAN_UNDO_STORAGE_KEY, pantryWeekPlanUndoStore } from "@/lib/kept-action-undo";
import { isPantryWeekPlanChangeUsable } from "@/lib/pantry-week-plan";
import { FieldLabel, Input } from "@/components/ui/input";
import { ConnectorHelpers } from "@/components/connector-helpers";
import { useApp } from "@/components/app-provider";
import { useFocus } from "@/components/focus-provider";
import { clearKeptUndoOutcomeToast } from "@/lib/kept-undo-catalog";
import { useCompletion } from "@/components/use-completion";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { useNow } from "@/components/hooks";
import { stackReason } from "@/lib/stack";
import {
  agendaForDay,
  foodSavedThisWeek,
  getWeekDays,
  loopsClosedThisWeek,
  relativeDayLabel,
  SUNDAY_RESET_STEPS,
  weekCounts,
  type WeekDay,
} from "@/lib/week";
import {
  formatDueTime,
  formatMinutes,
  formatMoney,
  formatMonthYear,
  formatShortDate,
  parseIso,
  startOfWeek,
  toDateInputValue,
  weekKey,
} from "@/lib/dates";
import type { Item } from "@/lib/types";
import { focusMinutesThisWeek, focusStreaks, recentFocusSessions } from "@/lib/focus-log";
import {
  MAX_FOCUS_GOAL_MINS,
  MIN_FOCUS_GOAL_MINS,
  focusWeekChart,
  normalizeFocusGoal,
} from "@/lib/focus-goal";
import { cn } from "@/lib/utils";

const TONE_MAP = { danger: "danger", warn: "warn", accent: "accent", neutral: "neutral" } as const;

function weekRangeLabel(days: WeekDay[]): string {
  if (days.length === 0) return "";
  const first = days[0].date;
  const last = days[6].date;
  if (first.getMonth() === last.getMonth()) {
    return `${formatMonthYear(first)} · ${first.getDate()}–${last.getDate()}`;
  }
  return `${formatShortDate(first)} – ${formatShortDate(last)}`;
}

export function WeekView() {
  const router = useRouter();
  const { items, reset, hydrated, toggleResetStep, loadDemo, undoKeptCopy, safetyUndo, reviewLog, weekPlan, itemHistory, shoppingExtras, keptActionInfo } = useApp();
  const {
    history: focusHistory,
    focusHistoryUndo,
    goalMinutes,
    setGoalMinutes,
    clearHistory,
  } = useFocus();
  const complete = useCompletion();
  const { toast } = useToast();
  const { runWithKeptCopy, keptCopyActions } = useKeptActionToast();
  const now = useNow();
  const days = React.useMemo(() => getWeekDays(now), [now]);
  const todayDateKey = React.useMemo(() => toDateInputValue(now), [now]);
  const currentWeekKey = React.useMemo(() => weekKey(now), [now]);
  const [selectedKey, setSelectedKey] = React.useState<string | null>(null);
  const [goalDraft, setGoalDraft] = React.useState(String(goalMinutes));
  const [confirmClear, setConfirmClear] = React.useState(false);
  const [replaceSafetyOpen, setReplaceSafetyOpen] = React.useState(false);
  const [digestOpen, setDigestOpen] = React.useState(false);

  const activeSelectedKey =
    selectedKey && days.some((day) => day.key === selectedKey) ? selectedKey : todayDateKey;
  const selectedDay = days.find((day) => day.key === activeSelectedKey) ?? days[0];

  React.useEffect(() => {
    if (selectedKey && !days.some((day) => day.key === selectedKey)) setSelectedKey(null);
  }, [days, selectedKey]);

  React.useEffect(() => {
    setGoalDraft(String(goalMinutes));
  }, [goalMinutes]);

  const counts = React.useMemo(() => weekCounts(items, days, now), [items, days, now]);
  const agenda = React.useMemo(
    () => agendaForDay(items, selectedDay.date, now),
    [items, selectedDay.date, now],
  );
  const loops = React.useMemo(() => loopsClosedThisWeek(items, now), [items, now]);
  const saved = React.useMemo(() => foodSavedThisWeek(items, now), [items, now]);
  const planUndoInfo = keptActionInfo("pantryWeekPlan");
  const planUndo = hydrated && planUndoInfo
    ? pantryWeekPlanUndoStore.parse(readBrowserStorageValue(PANTRY_WEEK_PLAN_UNDO_STORAGE_KEY), now)
    : null;
  const cooked = planUndo?.payload.change.cooked;
  const lastCooked = cooked && planUndo && isPantryWeekPlanChangeUsable(
    { items, weekPlan, itemHistory, shoppingExtras }, planUndo.payload.change,
  ) ? { cooked, savedAt: planUndo.savedAt } : null;
  const digest = buildWeekDigest(items, reviewLog, now, { weekPlan, itemHistory, lastCooked });
  const {
    archive: digestArchive,
    saveDigest: saveDigestToArchive,
    removeDigest: removeSavedDigest,
    restoreArchive: restoreDigestArchive,
  } = useWeekDigestArchive();
  const focusMinutesWeek = React.useMemo(() => focusMinutesThisWeek(focusHistory, now), [focusHistory, now]);
  const streaks = React.useMemo(() => focusStreaks(focusHistory, now), [focusHistory, now]);
  const recentFocus = React.useMemo(() => recentFocusSessions(focusHistory, 10), [focusHistory]);
  const weekChart = React.useMemo(
    () => focusWeekChart(focusHistory, now, goalMinutes),
    [focusHistory, now, goalMinutes],
  );
  const daysMetGoal = weekChart.filter((bar) => bar.goalMet).length;

  const doneSteps = reset.weekKey === currentWeekKey ? reset.done : [];
  const doneCount = SUNDAY_RESET_STEPS.filter((step) => doneSteps.includes(step.id)).length;
  const progress = Math.round((doneCount / SUNDAY_RESET_STEPS.length) * 100);

  const handleDone = (item: Item) => {
    complete(item, {
      title: "Done",
      describe: (result) =>
        result.spawnedId && result.nextDate
          ? `Closed and counted. The next repeat is set for ${formatShortDate(result.nextDate)}.`
          : "Closed and counted toward this week.",
    });
  };

  const handleSaveGoal = (event: React.FormEvent) => {
    event.preventDefault();
    const numeric = Number(goalDraft);
    if (goalDraft.trim() === "" || !Number.isFinite(numeric)) {
      toast({
        title: "Enter a goal in minutes",
        description: `Use a whole number from ${MIN_FOCUS_GOAL_MINS} to ${MAX_FOCUS_GOAL_MINS}.`,
        tone: "danger",
      });
      return;
    }
    const next = normalizeFocusGoal(numeric, goalMinutes);
    const saved = setGoalMinutes(next);
    setGoalDraft(String(next));
    if (!saved) return;
    toast({
      title: "Daily goal saved",
      description: `Aim for ${formatMinutes(next)} of focus each day.`,
      tone: "success",
    });
  };

  const handleUndoFocusClear = (countOverride?: number, expectedSavedAt?: string) => {
    const count = countOverride ?? focusHistoryUndo?.count ?? 0;
    const outcome = undoKeptCopy("focusHistory", expectedSavedAt);
    toast(clearKeptUndoOutcomeToast("focusHistory", count, outcome));
  };

  const handleClearHistory = () => {
    const clearedCount = focusHistory.length;
    const { keptToken } = runWithKeptCopy("focusHistory", clearHistory);
    setConfirmClear(false);
    const removed = `${clearedCount === 1 ? "1 session" : `${clearedCount} sessions`} removed.`;
    toast({
      title: "Focus history cleared",
      description: keptToken ? `${removed} Undo is kept for 24 hours.` : removed,
      tone: "success",
      duration: 7000,
      ...keptCopyActions("focusHistory", keptToken, (token) =>
        handleUndoFocusClear(clearedCount, token),
      ),
    });
  };

  const handleResetToggle = (stepId: string) => {
    const wasChecked = doneSteps.includes(stepId);
    toggleResetStep(stepId);
    if (!wasChecked && doneCount + 1 === SUNDAY_RESET_STEPS.length) {
      toast({
        title: "Sunday reset complete",
        description: "Six small resets done. You closed the week with intention.",
        tone: "success",
      });
    }
  };

  const handleDemo = () => {
    if (safetyUndo) {
      setReplaceSafetyOpen(true);
      return;
    }
    const count = loadDemo();
    if (count < 0) {
      if (safetyUndo) setReplaceSafetyOpen(true);
      else {
        toast({
          title: "Could not load demo mode",
          description: "Browser storage blocked the change. Some saved archives may have changed. Check Safety Undo and try again.",
          tone: "danger",
        });
      }
      return;
    }
    toast({ title: "Demo mode loaded", description: `${count} cards are ready, with a full week to explore.`, tone: "success" });
  };

  const confirmReplaceSafety = () => {
    const count = loadDemo({ replaceSafety: true });
    setReplaceSafetyOpen(false);
    if (count >= 0) {
      toast({
        title: "Demo mode loaded",
        description: `${count} cards are ready, with a full week to explore. A safety copy of your previous data is kept for 24 hours.`,
        tone: "success",
      });
    } else {
      toast({
        title: "Could not load demo mode",
        description: "Browser storage blocked the change. Some saved archives may have changed. Check Safety Undo and try again.",
        tone: "danger",
      });
    }
  };

  if (!hydrated) return null;

  return (
    <div className="animate-fade">
      <PageHeader
        eyebrow={`Week of ${formatShortDate(startOfWeek(now))}`}
        title={
          <>
            Seven days, one calm plan<span className="text-accent">.</span>
          </>
        }
        description="See what lands on each day, close a few loops, and finish with a gentle Sunday reset. The week starts on Monday and resets itself."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDigestOpen(true)}
              className="h-11 px-4 text-xs"
              aria-label="Open week digest print sheet"
            >
              <Printer className="h-4 w-4" strokeWidth={2} />
              Print digest
            </Button>
            <CalendarExportButton
              items={items}
              scope={{ kind: "week", date: now }}
              now={now}
              label="Export week .ics"
              ariaLabel="Download calendar file for the whole week"
              title="Download .ics for this week"
              className="h-11 px-4 text-xs"
            />
            <Button variant="secondary" onClick={() => router.push("/dump")}>
              <Plus className="h-4 w-4" strokeWidth={2.3} />
              Dump something
            </Button>
          </div>
        }
      />

      {items.length === 0 ? (
        <div className="mt-7 flex animate-rise flex-col gap-3 rounded-3xl border border-accent/20 bg-accent/[0.06] p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0">
            <p className="text-sm font-bold text-ink">Your week is wide open.</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">
              Load the demo to see a full week in action, or dump something and watch it land on the right day.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="primary" size="sm" onClick={handleDemo} className="h-10 px-4">
              <Sparkles className="h-4 w-4" strokeWidth={2} />
              Load Demo Mode
            </Button>
            <Button variant="secondary" size="sm" onClick={() => router.push("/dump")} className="h-10 px-4">
              Dump something
            </Button>
          </div>
        </div>
      ) : null}

      <div className="mt-7 grid gap-6 xl:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)] xl:items-start xl:gap-7">
        <div className="min-w-0 space-y-6">
          <section
            aria-label="This week at a glance"
            className="rounded-[2rem] border border-line bg-surface/80 p-3 shadow-card sm:p-4"
          >
            <div className="mb-2.5 flex items-center justify-between gap-3 px-1.5">
              <p className="text-[11px] font-bold uppercase tracking-[0.17em] text-faint">
                {weekRangeLabel(days)}
              </p>
              <p className="text-[11px] text-faint">Tap a day</p>
            </div>
            <div role="tablist" aria-label="Days of this week" className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {days.map((day) => {
                const selected = day.key === activeSelectedKey;
                const count = counts[day.key] ?? 0;
                return (
                  <button
                    key={day.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-label={`${day.weekdayLong}, ${formatShortDate(day.date)}, ${count} ${count === 1 ? "item" : "items"}`}
                    onClick={() => setSelectedKey(day.key)}
                    className={cn(
                      "flex min-w-0 flex-col items-center gap-1.5 rounded-2xl border px-0.5 py-3 transition-all sm:py-3.5",
                      selected
                        ? "border-accent/50 bg-accent/[0.1] text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                        : "border-transparent bg-canvas/45 text-muted hover:bg-white/[0.045] hover:text-ink",
                      day.isToday && !selected && "border-line-strong",
                    )}
                  >
                    <span
                      className={cn(
                        "text-[10px] font-bold uppercase tracking-[0.1em]",
                        day.isToday ? "text-accent" : "text-faint",
                      )}
                    >
                      {day.weekdayShort}
                    </span>
                    <span
                      className={cn(
                        "font-display text-[1.4rem] font-semibold leading-none sm:text-[1.65rem]",
                        selected ? "text-ink" : day.isToday ? "text-accent" : "text-ink/90",
                      )}
                    >
                      {day.dayNumber}
                    </span>
                    {count > 0 ? (
                      <span
                        className={cn(
                          "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-bold leading-none",
                          selected || day.isToday
                            ? "bg-accent text-accent-ink"
                            : "bg-white/[0.08] text-ink",
                        )}
                      >
                        {count}
                      </span>
                    ) : (
                      <span className="h-5 text-[10px] leading-5 text-faint/70">·</span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="day-agenda-title">
            <div className="mb-3.5 flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h2
                    id="day-agenda-title"
                    className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.025em] text-ink"
                  >
                    {relativeDayLabel(selectedDay.date, now)}
                  </h2>
                  <span className="rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-bold leading-none text-muted">
                    {agenda.length} {agenda.length === 1 ? "item" : "items"}
                  </span>
                </div>
                <p className="mt-2 text-xs text-faint sm:text-[13px]">
                  {["Today", "Tomorrow", "Yesterday"].includes(relativeDayLabel(selectedDay.date, now))
                    ? `${selectedDay.weekdayLong}, ${formatShortDate(selectedDay.date)}`
                    : "Everything with a due or expiry date on this day"}
                  {selectedDay.isToday ? " · Overdue cards roll into today" : ""}
                </p>
              </div>
              <CalendarExportButton
                items={items}
                scope={{ kind: "day", date: selectedDay.date }}
                now={now}
                label="Export day .ics"
                ariaLabel={`Download calendar file for ${relativeDayLabel(selectedDay.date, now)}`}
                title="Download .ics for this day"
                className="h-10 shrink-0 px-4 text-xs"
              />
            </div>

            {agenda.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-line-strong bg-surface/40 px-5 py-8 text-center">
                <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-white/[0.04] text-faint">
                  <CalendarDays className="h-5 w-5" strokeWidth={1.8} />
                </span>
                <p className="mt-3 text-sm font-semibold text-ink">
                  {selectedDay.isToday ? "Nothing due today." : `Nothing lands on ${selectedDay.weekdayLong}.`}
                </p>
                <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted">
                  {selectedDay.isToday
                    ? "A clear runway for the rest of the day. Anything without a date still lives on your Today stack."
                    : "A little breathing room. Dump something with a date and it will show up on the right day."}
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-3xl border border-line bg-surface/80 shadow-card">
                {agenda.map((item) => (
                  <AgendaRow key={item.id} item={item} now={now} onDone={() => handleDone(item)} />
                ))}
              </div>
            )}
          </section>

          <WeekReviewPanel items={items} now={now} />
        </div>

        <aside className="min-w-0 space-y-4">
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
            <div className="rounded-3xl border border-line bg-surface/80 p-4 shadow-card sm:p-5">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.05] text-ink">
                <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
              </span>
              <p className="mt-4 font-display text-[2.5rem] font-semibold leading-none tracking-[-0.03em] text-ink sm:text-[2.8rem]">
                {loops.length}
              </p>
              <p className="mt-2 text-xs font-semibold leading-snug text-muted">
                {loops.length === 1 ? "Loop closed this week" : "Loops closed this week"}
              </p>
            </div>
            <div className="rounded-3xl border border-accent/20 bg-accent/[0.06] p-4 shadow-card sm:p-5">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-accent/12 text-accent">
                <Utensils className="h-4 w-4" strokeWidth={2} />
              </span>
              <p className="mt-4 font-display text-[2.1rem] font-semibold leading-none tracking-[-0.03em] text-accent sm:text-[2.4rem]">
                {formatMoney(saved)}
              </p>
              <p className="mt-2 text-xs font-semibold leading-snug text-muted">Estimated food saved from waste</p>
            </div>
          </div>

          <section
            aria-labelledby="focus-history-title"
            className="rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">Focus this week</p>
                <h2
                  id="focus-history-title"
                  className="mt-2 font-display text-[2rem] font-semibold leading-none tracking-[-0.03em] text-accent"
                >
                  {formatMinutes(focusMinutesWeek)}
                </h2>
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  {recentFocus.length === 0
                    ? "Finish a focus timer on Today and it shows up here."
                    : "Your last ten finished focus sessions."}
                </p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent/12 text-accent">
                <TimerReset className="h-4 w-4" strokeWidth={2} />
              </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2" aria-label="Focus streaks">
              <div className="rounded-2xl border border-line bg-canvas/35 px-3 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-faint">Current streak</p>
                <p className="mt-1 font-display text-xl font-semibold leading-none tracking-[-0.02em] text-ink">
                  {streaks.current} {streaks.current === 1 ? "day" : "days"}
                </p>
              </div>
              <div className="rounded-2xl border border-line bg-canvas/35 px-3 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-faint">Longest streak</p>
                <p className="mt-1 font-display text-xl font-semibold leading-none tracking-[-0.02em] text-ink">
                  {streaks.longest} {streaks.longest === 1 ? "day" : "days"}
                </p>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint">Focus by day</p>
                <span className="text-[11px] font-semibold text-faint">{formatMinutes(goalMinutes)} goal</span>
              </div>
              <ul className="mt-2.5 grid grid-cols-7 gap-1.5" aria-label="Focus minutes by day this week">
                {weekChart.map((bar) => (
                  <li
                    key={bar.key}
                    className="flex min-w-0 flex-col items-center gap-1"
                    aria-label={`${bar.weekdayLong}: ${bar.minutes} focus ${bar.minutes === 1 ? "minute" : "minutes"}${bar.goalMet ? ", goal met" : ""}`}
                  >
                    <span
                      className={cn(
                        "h-4 text-[10.5px] font-bold tabular-nums",
                        bar.minutes > 0 ? "text-ink" : "text-transparent",
                      )}
                    >
                      {bar.minutes}
                    </span>
                    <span
                      title={`${bar.weekdayLong}: ${formatMinutes(bar.minutes)}`}
                      className="flex h-16 w-full items-end rounded-lg bg-white/[0.04] p-0.5"
                    >
                      <span
                        className={cn(
                          "w-full rounded-md transition-all",
                          bar.goalMet ? "bg-accent" : "bg-accent/40",
                          bar.isToday && "ring-1 ring-accent/60",
                        )}
                        style={{ height: bar.minutes > 0 ? `${Math.max(8, bar.percent)}%` : "0%" }}
                      />
                    </span>
                    <span className={cn("text-[10px] font-semibold", bar.isToday ? "text-accent" : "text-faint")}>
                      {bar.weekday}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <FocusHeatmap entries={focusHistory} now={now} goalMinutes={goalMinutes} />

            <form
              onSubmit={handleSaveGoal}
              className="mt-4 rounded-2xl border border-line bg-canvas/35 p-3"
            >
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <FieldLabel htmlFor="focus-goal-minutes">Daily goal (minutes)</FieldLabel>
                  <Input
                    id="focus-goal-minutes"
                    type="number"
                    inputMode="numeric"
                    min={MIN_FOCUS_GOAL_MINS}
                    max={MAX_FOCUS_GOAL_MINS}
                    step={1}
                    value={goalDraft}
                    onChange={(event) => setGoalDraft(event.target.value)}
                    className="h-10 rounded-xl py-0 text-sm"
                  />
                </div>
                <Button type="submit" variant="secondary" size="sm" className="h-10 shrink-0 px-3.5 text-xs">
                  Save goal
                </Button>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-faint">
                Aim for {formatMinutes(goalMinutes)} a day · {daysMetGoal} of 7 days met this week.
              </p>
            </form>

            {recentFocus.length === 0 ? (
              <p className="mt-3 rounded-2xl border border-dashed border-line-strong bg-canvas/35 px-3.5 py-3 text-xs leading-relaxed text-faint">
                No focus sessions yet this week. Pick a window on Today to start one.
              </p>
            ) : (
              <ul className="mt-3 space-y-1" aria-label="Recent focus sessions">
                {recentFocus.map((entry) => {
                  const finished = parseIso(entry.finishedAt);
                  return (
                    <li
                      key={entry.id}
                      className="flex items-center gap-3 border-b border-line/60 py-2 last:border-b-0"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                        <TimerReset className="h-3.5 w-3.5" strokeWidth={2.2} />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink/90">
                        {entry.itemTitle}
                      </span>
                      <span className="shrink-0 text-[11px] text-faint">
                        {entry.minutes} min{finished ? ` · ${formatShortDate(finished)}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}

            {focusHistory.length > 0 ? (
              <div className="mt-4 rounded-2xl border border-line/70 bg-canvas/30 p-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmClear(true)}
                  className="h-9 px-2.5 text-[11px] text-danger hover:bg-danger/10 hover:text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
                  Clear focus history
                </Button>
                <p className="mt-1.5 text-[11px] leading-relaxed text-faint">
                  Removes the session log and week chart from this device. It asks first.
                </p>
              </div>
            ) : null}
          </section>

          <section
            aria-labelledby="reset-title"
            className="rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">Sunday reset</p>
                <h2 id="reset-title" className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink">
                  Close the week gently.
                </h2>
              </div>
              <span className="shrink-0 rounded-full border border-line bg-canvas/45 px-2.5 py-1 text-[11px] font-bold text-muted">
                {doneCount} of {SUNDAY_RESET_STEPS.length}
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              A short checklist for future you. Tick things off whenever it suits, not only on Sunday.
            </p>

            <div
              className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]"
              role="progressbar"
              aria-label="Sunday reset progress"
              aria-valuemin={0}
              aria-valuemax={SUNDAY_RESET_STEPS.length}
              aria-valuenow={doneCount}
            >
              <div
                className="h-full rounded-full bg-accent transition-all duration-500"
                style={{ width: `${progress}%` }}
              />
            </div>

            <ul className="mt-4 space-y-1">
              {SUNDAY_RESET_STEPS.map((step) => {
                const checked = doneSteps.includes(step.id);
                return (
                  <li key={step.id}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      onClick={() => handleResetToggle(step.id)}
                      className={cn(
                        "flex w-full items-start gap-3 rounded-2xl px-2.5 py-3 text-left transition hover:bg-white/[0.04]",
                        checked && "bg-white/[0.02]",
                      )}
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-all",
                          checked
                            ? "border-accent bg-accent text-accent-ink"
                            : "border-line-strong bg-canvas/60 text-transparent",
                        )}
                        aria-hidden="true"
                      >
                        <Check className="h-3.5 w-3.5" strokeWidth={3} />
                      </span>
                      <span className="min-w-0">
                        <span
                          className={cn(
                            "block text-sm font-semibold leading-snug transition-colors",
                            checked ? "text-muted line-through decoration-faint" : "text-ink",
                          )}
                        >
                          {step.label}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-faint">{step.hint}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {doneCount === SUNDAY_RESET_STEPS.length ? (
              <div className="mt-3 flex items-center gap-2 rounded-2xl border border-accent/20 bg-accent/[0.07] px-3.5 py-3 text-xs font-semibold text-accent">
                <Sparkles className="h-4 w-4 shrink-0" strokeWidth={2} />
                Reset complete. The new week is yours.
              </div>
            ) : null}
          </section>

          <div className="flex items-start gap-2.5 rounded-2xl border border-line/70 bg-surface/40 px-4 py-3.5 text-[11px] leading-relaxed text-faint">
            <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.9} />
            <span>
              Food counts as saved when you finish it before its expiry date and it has an estimated value. Bills and
              renewals close in Vault too.
            </span>
          </div>

          <CalendarReminderCard />
          <ConnectorHelpers now={now} items={items} />
          <DamagedDataCard />
          <BackupControls />
        </aside>
      </div>
      <WeekDigestDialog
        open={digestOpen}
        digest={digest}
        archive={digestArchive}
        now={now}
        onClose={() => setDigestOpen(false)}
        onSaveDigest={(value, savedAt) => {
          const saved = saveDigestToArchive(value, savedAt);
          return saved ? { replaced: saved.replaced, count: saved.count } : null;
        }}
        onRemoveDigest={removeSavedDigest}
        onRestoreArchive={restoreDigestArchive}
      />
      <ConfirmDialog
        open={confirmClear}
        onClose={() => setConfirmClear(false)}
        title="Clear focus history?"
        description={`This removes ${focusHistory.length === 1 ? "1 finished focus session" : `${focusHistory.length} finished focus sessions`} from this device. Focus totals and the week chart start from zero. You can undo this for 24 hours after clearing.`}
        confirmLabel="Clear history"
        onConfirm={handleClearHistory}
      />
      <SafetyReplaceDialog
        open={replaceSafetyOpen}
        kind="demo"
        savedAt={safetyUndo?.savedAt ?? null}
        onClose={() => setReplaceSafetyOpen(false)}
        onConfirm={confirmReplaceSafety}
      />
    </div>
  );
}

export function AgendaRow({ item, now, onDone }: { item: Item; now: Date; onDone: () => void }) {
  const reason = stackReason(item, now);
  const amount = item.amount !== null && item.amount > 0 ? formatMoney(item.amount) : null;
  const due = parseIso(item.dueAt);
  const dueTimeText = due ? formatDueTime(item.dueTime) : null;
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-3 border-b border-line/60 px-4 py-4 last:border-b-0 sm:flex-nowrap sm:items-center sm:gap-4 sm:px-5">
      <CategoryIcon category={item.category} className="mt-0.5 sm:mt-0" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <h3 className="break-words text-[15px] font-bold leading-snug text-ink">{item.title}</h3>
          <Badge tone={TONE_MAP[reason.tone]} size="sm">
            {reason.label}
          </Badge>
        </div>
        <p className="mt-1 break-words text-[13px] leading-relaxed text-muted">{item.nextAction}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5">
            <Clock3 className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
            {formatMinutes(item.effortMins)}
          </span>
          {due && dueTimeText ? (
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
              {formatShortDate(due)} · {dueTimeText}
            </span>
          ) : null}
          {amount ? <span className="font-semibold text-ink/90">{amount}</span> : null}
          {item.locationHint ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-faint" strokeWidth={1.9} />
              <span className="break-words">{item.locationHint}</span>
            </span>
          ) : null}
        </div>
        <RepeatSummaryLine item={item} now={now} className="mt-1.5" />
      </div>
      <div className="flex w-full shrink-0 items-center justify-end gap-2 border-t border-line/40 pt-3 sm:w-auto sm:border-0 sm:pt-0">
        <RepeatQuickMenu item={item} now={now} />
        <CardEditButton item={item} />
        <CalendarExportButton
          items={[]}
          scope={{ kind: "card", item }}
          now={now}
          iconOnly
          ariaLabel={`Download calendar file for ${item.title}`}
          title="Download .ics for this card"
          variant="ghost"
          size="sm"
          className="h-11 w-11 px-0"
        />
        <button
          type="button"
          onClick={onDone}
          aria-label={`Mark ${item.title} as done`}
          title="Mark done"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-accent/25 bg-accent/[0.08] text-accent transition hover:border-accent/45 hover:bg-accent/[0.14] active:scale-90"
        >
          <Check className="h-4 w-4" strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}
