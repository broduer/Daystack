"use client";

import * as React from "react";
import {
  ArrowUpRight,
  CalendarDays,
  Check,
  Clock3,
  MapPin,
  Repeat2,
  Scissors,
} from "lucide-react";
import { REPEAT_LABELS } from "@/lib/types";
import type { ScoredItem } from "@/lib/stack";
import {
  dueLabel,
  expiryLabel,
  formatDueTime,
  formatMinutes,
  formatMoney,
  formatShortDate,
  formatTime,
  parseIso,
} from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CategoryIcon } from "@/components/category-icon";
import { CalendarExportButton } from "@/components/calendar-export-button";
import { CardEditButton } from "@/components/card-edit-button";
import { RepeatQuickMenu, RepeatSummaryLine } from "@/components/repeat-quick-menu";
import { ReminderHistoryList } from "@/components/reminder-history-list";
import { useApp } from "@/components/app-provider";
import { useCompletion } from "@/components/use-completion";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { cn } from "@/lib/utils";

const REASON_TONE = {
  danger: "danger",
  warn: "warn",
  accent: "accent",
  neutral: "neutral",
} as const;

export function ItemCard({ entry, now, index = 0 }: { entry: ScoredItem; now: Date; index?: number }) {
  const { item, reason } = entry;
  const { snoozeItem, wakeItem, splitItem, undoKeptAction, reminderHistory } = useApp();
  const complete = useCompletion();
  const { toast } = useToast();
  const { runUndo, runWithKeptCopy, keptCopyActions } = useKeptActionToast();
  const [leaving, setLeaving] = React.useState(false);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const due = parseIso(item.dueAt);
  const dueTimeText = due ? formatDueTime(item.dueTime) : null;
  const cardHistory = reminderHistory.filter((entry) => entry.itemId === item.id);
  const expires = parseIso(item.expiresAt);
  const canSplit = item.effortMins > 2 && !item.firstStepOf && !leaving;

  const handleDone = () => {
    if (leaving) return;
    setLeaving(true);
    timeoutRef.current = setTimeout(() => {
      const result = complete(item, {
        title: "Done",
        describe: (done) =>
          done.spawnedId && done.nextDate
            ? `Next one is set for ${formatShortDate(done.nextDate)}.`
            : done.spawnedId
              ? "The next repeat is scheduled."
              : "One less thing on your mind.",
      });
      if (!result) setLeaving(false);
    }, 170);
  };

  const handleSnooze = () => {
    if (leaving) return;
    setLeaving(true);
    timeoutRef.current = setTimeout(() => {
      const until = snoozeItem(item.id);
      if (!until) {
        setLeaving(false);
        return;
      }
      toast({
        title: `Snoozed · ${item.title}`,
        description: `It comes back tomorrow at ${formatTime(new Date(until))}.`,
        action: { label: "Undo", onClick: () => wakeItem(item.id) },
      });
    }, 170);
  };

  const handleSplit = () => {
    if (!canSplit) return;
    const { result, keptToken } = runWithKeptCopy("cardSplit", () => splitItem(item.id));
    if (!result) return;
    toast({
      title: "Split into a 2-minute start",
      description: "A small “Start:” card is waiting at the top of Do Now. The rest stays on this card.",
      tone: "success",
      ...keptCopyActions("cardSplit", keptToken, (token) =>
        runUndo(() => undoKeptAction("cardSplit", token), {
          success: {
            title: "Split undone",
            description: `“${item.title}” is back as it was.`,
            tone: "default",
          },
          failure: {
            title: "Could not undo split",
            description:
              "The 24-hour Undo copy has expired, a newer split replaced it, or the card or first step changed.",
          },
        }),
      ),
    });
  };

  const deadlineText = expires
    ? expiryLabel(expires, now)
    : due
      ? dueLabel(due, now)
      : null;
  const dateText = expires
    ? formatShortDate(expires)
    : due
      ? `${formatShortDate(due)}${dueTimeText ? `, ${dueTimeText}` : ""}`
      : null;

  return (
    <article
      style={{ animationDelay: `${Math.min(index, 6) * 45}ms` }}
      className={cn(
        "group relative animate-rise rounded-3xl border border-line bg-surface/90 p-4 shadow-card transition-all duration-300 sm:p-5",
        "hover:border-line-strong hover:bg-surface-2/70",
        leaving && "pointer-events-none translate-y-2 scale-[0.985] opacity-0",
      )}
    >
      <div className="flex items-start gap-3 sm:gap-4">
        <CategoryIcon category={item.category} className="mt-0.5 h-10 w-10 sm:h-11 sm:w-11" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.17em] text-faint">
              {item.category}
            </span>
            <Badge tone={REASON_TONE[reason.tone]} size="sm">
              {reason.label}
            </Badge>
            {item.firstStepOf ? (
              <Badge tone="neutral" size="sm">
                First step
              </Badge>
            ) : null}
          </div>

          <h3 className="mt-2 break-words text-[1.06rem] font-bold leading-snug tracking-[-0.012em] text-ink sm:text-[1.2rem]">
            {item.title}
          </h3>

          <p className="mt-1.5 flex items-start gap-1.5 text-[13.5px] leading-relaxed text-muted sm:text-sm">
            <ArrowUpRight className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2.1} />
            <span className="min-w-0 break-words">{item.nextAction}</span>
          </p>

          <div className="mt-3.5 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Clock3 className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
              {formatMinutes(item.effortMins)}
            </span>
            {deadlineText ? (
              <span
                title={dateText ? `${deadlineText} (${dateText})` : deadlineText}
                className={cn(
                  "inline-flex items-center gap-1.5",
                  reason.tone === "danger" && "text-danger",
                  reason.tone === "warn" && "text-warn",
                )}
              >
                <CalendarDays className="h-3.5 w-3.5 opacity-70" strokeWidth={1.9} />
                {dateText ? `${deadlineText} · ${dateText}` : deadlineText}
              </span>
            ) : null}
            {item.amount !== null && item.amount > 0 ? (
              <span className="inline-flex items-center font-semibold tabular-nums text-ink/90">
                {formatMoney(item.amount)}
              </span>
            ) : null}
            {item.locationHint ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-faint" strokeWidth={1.9} />
                <span className="break-words">{item.locationHint}</span>
              </span>
            ) : null}
            {item.repeatCycle !== "none" ? (
              <span className="inline-flex items-center gap-1.5">
                <Repeat2 className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
                {REPEAT_LABELS[item.repeatCycle]}
              </span>
            ) : null}
          </div>
          <RepeatSummaryLine item={item} now={now} className="mt-2" />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
        <Button
          variant="secondary"
          size="sm"
          onClick={handleDone}
          disabled={leaving}
          className="h-11 flex-1 border-accent/25 bg-accent/[0.09] px-4 text-[13px] text-accent hover:border-accent/40 hover:bg-accent/[0.14] sm:flex-none sm:min-w-[7.5rem]"
        >
          <Check className="h-4 w-4" strokeWidth={2.4} />
          Done
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleSnooze}
          disabled={leaving}
          className="h-11 px-3.5 text-[13px]"
          aria-label={`Snooze ${item.title} until tomorrow morning`}
        >
          <Clock3 className="h-4 w-4" strokeWidth={1.9} />
          Snooze
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleSplit}
          disabled={!canSplit}
          className="h-11 px-3.5 text-[13px]"
          title={canSplit ? "Add a 2-minute first step" : item.effortMins <= 2 ? "This card is already a 2-minute step" : undefined}
          aria-label={`Split ${item.title} into a 2-minute first step`}
        >
          <Scissors className="h-4 w-4" strokeWidth={1.9} />
          Split
        </Button>
        <RepeatQuickMenu item={item} now={now} />
        <CardEditButton item={item} />
        <CalendarExportButton
          items={[]}
          scope={{ kind: "card", item }}
          now={now}
          label="Export .ics"
          ariaLabel={`Download calendar file for ${item.title}`}
          title="Download .ics for this card"
          variant="ghost"
          size="sm"
          className="h-11 px-3.5 text-[13px]"
        />
        <span className="ml-auto hidden text-[11px] text-faint lg:inline">
          {item.source === "demo" ? "Demo card" : item.source === "manual" ? "Added by you" : "From a dump"}
        </span>
      </div>

      {cardHistory.length > 0 || item.dueTime ? (
        <details className="mt-4 rounded-2xl border border-line/70 bg-canvas/25 px-3.5 py-2.5">
          <summary className="cursor-pointer select-none text-xs font-semibold text-muted">
            Reminder history{cardHistory.length > 0 ? ` (${cardHistory.length})` : ""}
          </summary>
          <div className="mt-2.5">
            <ReminderHistoryList
              entries={cardHistory}
              emptyText="No reminders yet for this card."
              ariaLabel={`Reminder history for ${item.title}`}
              compact
            />
          </div>
        </details>
      ) : null}
    </article>
  );
}
