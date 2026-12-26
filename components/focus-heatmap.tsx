"use client";

import * as React from "react";
import { formatShortDate, toDateInputValue } from "@/lib/dates";
import {
  DEFAULT_FOCUS_HEATMAP_RANGE,
  FOCUS_HEATMAP_RANGES,
  FOCUS_HEATMAP_STORAGE_KEY,
  buildFocusHeatmap,
  focusDayDetail,
  heatmapGoalCount,
  parseFocusHeatmapRange,
  serializeFocusHeatmapRange,
  type FocusHeatmapLevel,
  type FocusHeatmapRange,
} from "@/lib/focus-heatmap";
import { DEFAULT_FOCUS_GOAL_MINS, normalizeFocusGoal } from "@/lib/focus-goal";
import type { FocusLogEntry } from "@/lib/focus-log";
import { cn } from "@/lib/utils";
import { writeLocalStorageValue } from "@/lib/storage-write";

// Each step is visibly darker than the last, from quiet sage to deep forest green.
const LEVEL_CLASSES: Record<FocusHeatmapLevel, string> = {
  0: "border-[#6b7363] bg-[#5f6757] text-ink",
  1: "border-[#5c6d53] bg-[#52634a] text-ink",
  2: "border-[#4b603f] bg-[#43573a] text-ink",
  3: "border-[#3b5031] bg-[#34492c] text-ink",
  4: "border-[#2c4024] bg-[#263a1f] text-ink",
};

const LEGEND_LEVELS: FocusHeatmapLevel[] = [0, 1, 2, 3, 4];

function minuteLabel(minutes: number): string {
  return `${minutes} focus ${minutes === 1 ? "minute" : "minutes"}`;
}

function sessionLabel(sessions: number): string {
  return `${sessions} ${sessions === 1 ? "session" : "sessions"}`;
}

function gridClassFor(range: FocusHeatmapRange): string {
  return range === 7 ? "grid-cols-7 gap-0.5" : "grid-cols-6 gap-1.5";
}

/** Focus heatmap with 7, 30, and 90 day ranges, goal dots, and a tapped-day detail panel. */
export function FocusHeatmap({
  entries,
  now,
  goalMinutes = DEFAULT_FOCUS_GOAL_MINS,
}: {
  entries: FocusLogEntry[];
  now: Date;
  goalMinutes?: number;
}) {
  const todayKey = toDateInputValue(now);
  const goal = normalizeFocusGoal(goalMinutes);
  const [range, setRange] = React.useState<FocusHeatmapRange>(DEFAULT_FOCUS_HEATMAP_RANGE);
  const [rangeLoaded, setRangeLoaded] = React.useState(false);
  const [selectedKey, setSelectedKey] = React.useState(todayKey);

  // Load the saved range after mount so server and client HTML match.
  React.useEffect(() => {
    let stored: FocusHeatmapRange = DEFAULT_FOCUS_HEATMAP_RANGE;
    try {
      stored = parseFocusHeatmapRange(window.localStorage.getItem(FOCUS_HEATMAP_STORAGE_KEY));
    } catch {
      stored = DEFAULT_FOCUS_HEATMAP_RANGE;
    }
    setRange(stored);
    setRangeLoaded(true);
  }, []);

  const chooseRange = (option: FocusHeatmapRange) => {
    const saved = writeLocalStorageValue(
      FOCUS_HEATMAP_STORAGE_KEY,
      serializeFocusHeatmapRange(option),
      { warnLabel: "[daystack] Could not save focus heatmap range." },
    );
    if (saved) setRange(option);
  };

  // Keep the range in sync across tabs.
  React.useEffect(() => {
    if (!rangeLoaded) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== FOCUS_HEATMAP_STORAGE_KEY) return;
      setRange(parseFocusHeatmapRange(event.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [rangeLoaded]);

  const days = React.useMemo(
    () => buildFocusHeatmap(entries, now, range, goal),
    [entries, now, range, goal],
  );
  const activeKey = days.some((day) => day.key === selectedKey) ? selectedKey : todayKey;
  const selectedDay = days.find((day) => day.key === activeKey) ?? days[days.length - 1];
  const detail = React.useMemo(
    () => focusDayDetail(entries, selectedDay?.key ?? todayKey),
    [entries, selectedDay?.key, todayKey],
  );
  const totalMinutes = React.useMemo(() => days.reduce((sum, day) => sum + day.minutes, 0), [days]);
  const goalDays = React.useMemo(() => heatmapGoalCount(days), [days]);

  if (!detail || !selectedDay) return null;

  return (
    <div className="mt-4 rounded-2xl border border-line bg-canvas/35 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint">
          {range}-day heatmap
        </p>
        <span className="text-[10px] font-semibold text-faint">
          {minuteLabel(totalMinutes)} total
        </span>
      </div>

      <div
        role="group"
        aria-label="Heatmap range"
        className="mt-2 inline-flex items-center gap-0.5 rounded-full border border-line bg-canvas/55 p-0.5"
      >
        {FOCUS_HEATMAP_RANGES.map((option) => {
          const selected = range === option;
          return (
            <button
              key={option}
              type="button"
              aria-pressed={selected}
              onClick={() => chooseRange(option)}
              title={`Show the last ${option} days`}
              className={cn(
                "h-11 min-w-11 rounded-full px-3 text-[10.5px] font-bold tabular-nums transition-colors",
                selected
                  ? "bg-accent text-accent-ink"
                  : "text-muted hover:bg-white/[0.05] hover:text-ink",
              )}
            >
              {option} days
            </button>
          );
        })}
      </div>

      <div
        role="group"
        aria-label={`Focus heatmap for the last ${range} days`}
        className={cn("mt-2.5 grid", gridClassFor(range))}
      >
        {days.map((day) => {
          const selected = day.key === activeKey;
          return (
            <button
              key={day.key}
              type="button"
              onClick={() => setSelectedKey(day.key)}
              aria-pressed={selected}
              aria-label={`${formatShortDate(day.date)}: ${minuteLabel(day.minutes)}, ${sessionLabel(day.sessions)}${
                day.goalMet ? ", daily goal met" : ""
              }`}
              title={`${formatShortDate(day.date)} · ${day.minutes} min · ${sessionLabel(day.sessions)}${
                day.goalMet ? " · Goal met" : ""
              }`}
              data-goal-met={day.goalMet ? "true" : "false"}
              className={cn(
                "relative flex aspect-square min-h-11 w-full items-center justify-center rounded-xl border text-[10px] font-bold tabular-nums transition-colors",
                LEVEL_CLASSES[day.level],
                selected
                  ? "ring-2 ring-ink ring-offset-2 ring-offset-surface"
                  : "hover:border-line-strong",
              )}
            >
              <span aria-hidden="true">{day.date.getDate()}</span>
              {day.goalMet ? (
                <span
                  aria-hidden="true"
                  className="focus-goal-dot pointer-events-none absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_0_1px_rgba(8,9,7,0.35)]"
                />
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2" aria-label="Heatmap legend">
        <span className="text-[10px] font-semibold text-faint">Less</span>
        <span className="flex items-center gap-1" aria-hidden="true">
          {LEGEND_LEVELS.map((level) => (
            <span
              key={level}
              className={cn("h-3 w-5 rounded-[4px] border", LEVEL_CLASSES[level])}
            />
          ))}
        </span>
        <span className="text-[10px] font-semibold text-faint">More</span>
      </div>
      <p className="mt-1 text-[10px] leading-relaxed text-faint">
        Darker squares mean more focus minutes: 1–14, 15–29, 30–59, and 60+. A small dot marks a day
        that reached your {goal} min daily goal.
      </p>
      <p
        className="mt-2 text-[11px] font-semibold leading-relaxed text-ink/90"
        aria-live="polite"
        data-heatmap-summary
      >
        {goalDays} of {days.length} days reached the {goal} min goal.
      </p>

      <div
        role="status"
        aria-live="polite"
        className="mt-3 rounded-xl border border-line bg-surface/70 px-3 py-2.5"
      >
        <p className="text-[11px] font-bold text-ink">
          {selectedDay.isToday ? "Today" : formatShortDate(selectedDay.date)}
        </p>
        <p className="mt-0.5 text-xs font-semibold text-muted">
          {minuteLabel(detail.minutes)} · {sessionLabel(detail.sessions)}
        </p>
        {selectedDay.goalMet ? (
          <p className="mt-1 text-[10px] font-bold text-accent">Daily goal reached</p>
        ) : null}
        {detail.sessions === 0 ? (
          <p className="mt-0.5 text-[10px] leading-relaxed text-faint">
            No finished focus sessions on this day.
          </p>
        ) : null}
      </div>
    </div>
  );
}
