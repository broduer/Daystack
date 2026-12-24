"use client";

import { formatShortDate, formatTime, parseIso } from "@/lib/dates";
import { reminderOutcomeText, type ReminderHistoryEntry, type ReminderOutcome } from "@/lib/reminder-history";
import { Badge } from "@/components/ui/badge";

const OUTCOME_TONE: Record<ReminderOutcome, "accent" | "mint" | "warn" | "danger"> = {
  shown: "accent",
  done: "mint",
  snoozed: "warn",
  missed: "danger",
};

/** The last reminders with the card title, the due time, and what happened. */
export function ReminderHistoryList({
  entries,
  emptyText,
  ariaLabel,
  compact = false,
}: {
  entries: ReminderHistoryEntry[];
  emptyText: string;
  ariaLabel: string;
  compact?: boolean;
}) {
  if (entries.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
        {emptyText}
      </p>
    );
  }
  return (
    <ul aria-label={ariaLabel} className={compact ? "space-y-1.5" : "space-y-2"}>
      {entries.map((entry) => {
        const due = parseIso(entry.dueAt);
        const dueLabel = due ? `${formatShortDate(due)} · ${formatTime(due)}` : entry.dueAt;
        return (
          <li
            key={entry.id}
            className="flex items-start justify-between gap-3 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2.5"
          >
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-semibold text-ink/90">{entry.itemTitle}</p>
              <p className="mt-0.5 text-[11px] text-faint">Due {dueLabel}</p>
            </div>
            <span className="shrink-0">
              <Badge tone={OUTCOME_TONE[entry.outcome]} size="sm">
                {reminderOutcomeText(entry)}
              </Badge>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
