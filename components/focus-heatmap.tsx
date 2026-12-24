"use client";

import * as React from "react";
import { formatShortDate, toDateInputValue } from "@/lib/dates";
import {
  FOCUS_HEATMAP_DAYS,
  buildFocusHeatmap,
  focusDayDetail,
  type FocusHeatmapLevel,
} from "@/lib/focus-heatmap";
import type { FocusLogEntry } from "@/lib/focus-log";
import { cn } from "@/lib/utils";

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

/** 30-day focus heatmap with a tapped-day detail panel and legend. */
export function FocusHeatmap({ entries, now }: { entries: FocusLogEntry[]; now: Date }) {
  const todayKey = toDateInputValue(now);
  const [selectedKey, setSelectedKey] = React.useState(todayKey);
  const days = React.useMemo(() => buildFocusHeatmap(entries, now), [entries, now]);
  const activeKey = days.some((day) => day.key === selectedKey) ? selectedKey : todayKey;
  const selectedDay = days.find((day) => day.key === activeKey) ?? days[days.length - 1];
  const detail = React.useMemo(
    () => focusDayDetail(entries, selectedDay?.key ?? todayKey),
    [entries, selectedDay?.key, todayKey],
  );
  const totalMinutes = React.useMemo(
    () => days.reduce((sum, day) => sum + day.minutes, 0),
    [days],
  );

  if (!detail || !selectedDay) return null;

  return (
    <div className="mt-4 rounded-2xl border border-line bg-canvas/35 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint">
          {FOCUS_HEATMAP_DAYS}-day heatmap
        </p>
        <span className="text-[10px] font-semibold text-faint">
          {minuteLabel(totalMinutes)} total
        </span>
      </div>

      <div
        role="group"
        aria-label="Focus heatmap for the last 30 days"
        className="mt-2.5 grid grid-cols-6 gap-1.5"
      >
        {days.map((day) => {
          const selected = day.key === activeKey;
          return (
            <button
              key={day.key}
              type="button"
              onClick={() => setSelectedKey(day.key)}
              aria-pressed={selected}
              aria-label={`${formatShortDate(day.date)}: ${minuteLabel(day.minutes)}, ${sessionLabel(day.sessions)}`}
              title={`${formatShortDate(day.date)} · ${day.minutes} min · ${sessionLabel(day.sessions)}`}
              className={cn(
                "flex aspect-square min-h-11 w-full items-center justify-center rounded-xl border text-[10px] font-bold tabular-nums transition-colors",
                LEVEL_CLASSES[day.level],
                selected
                  ? "ring-2 ring-ink ring-offset-2 ring-offset-surface"
                  : "hover:border-line-strong",
              )}
            >
              <span aria-hidden="true">{day.date.getDate()}</span>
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
        Darker squares mean more focus minutes: 1–14, 15–29, 30–59, and 60+.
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
        {detail.sessions === 0 ? (
          <p className="mt-0.5 text-[10px] leading-relaxed text-faint">
            No finished focus sessions on this day.
          </p>
        ) : null}
      </div>
    </div>
  );
}
