"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { FieldLabel, Input } from "@/components/ui/input";
import {
  addDays,
  formatMoney,
  formatShortDate,
  fromDateInputValue,
  parseIso,
  toDateInputValue,
} from "@/lib/dates";
import type { Item } from "@/lib/types";
import {
  buildWeekReview,
  dueThisWeekLabel,
  overdueReason,
  rescheduleDateError,
} from "@/lib/week-review";

export function WeekReviewPanel({ items, now }: { items: Item[]; now: Date }) {
  const { moveOverdueToToday, rescheduleItem } = useApp();
  const { toast } = useToast();
  const [rescheduleTarget, setRescheduleTarget] = React.useState<Item | null>(null);
  const [rescheduleDate, setRescheduleDate] = React.useState("");
  const [rescheduleError, setRescheduleError] = React.useState<string | null>(null);
  const todayDateKey = React.useMemo(() => toDateInputValue(now), [now]);
  const review = React.useMemo(() => buildWeekReview(items, now), [items, now]);
  const totalCards = review.overdue.length + review.dueThisWeek.length + review.done.length;

  const handleMoveToToday = (item: Item) => {
    if (!moveOverdueToToday(item.id)) {
      toast({
        title: "Could not move this card",
        description: "It may have changed. Refresh the page and try again.",
        tone: "danger",
      });
      return;
    }
    toast({
      title: "Moved to today",
      description: `Overdue dates for “${item.title}” are now today.`,
      tone: "success",
    });
  };

  const openReschedule = (item: Item) => {
    setRescheduleTarget(item);
    setRescheduleDate(toDateInputValue(addDays(now, 1)));
    setRescheduleError(null);
  };

  const closeReschedule = () => {
    setRescheduleTarget(null);
    setRescheduleError(null);
  };

  const handleRescheduleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!rescheduleTarget) return;
    const error = rescheduleDateError(rescheduleDate, now);
    if (error) {
      setRescheduleError(error);
      return;
    }
    const title = rescheduleTarget.title;
    if (!rescheduleItem(rescheduleTarget.id, rescheduleDate)) {
      setRescheduleError("This card is no longer on your overdue list.");
      return;
    }
    const target = fromDateInputValue(rescheduleDate);
    setRescheduleTarget(null);
    setRescheduleError(null);
    toast({
      title: "New date saved",
      description: `Overdue dates for “${title}” are now set for ${target ? formatShortDate(target) : "the new date"}.`,
      tone: "success",
    });
  };

  return (
    <>
      <section
        aria-labelledby="week-review-title"
        className="rounded-[2rem] border border-line bg-surface/80 p-4 shadow-card sm:p-5"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-faint">Week review</p>
            <h2
              id="week-review-title"
              className="mt-2 font-display text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink"
            >
              Look back, then move one thing.
            </h2>
          </div>
          <span className="shrink-0 rounded-full border border-line bg-canvas/45 px-2.5 py-1 text-[11px] font-bold text-muted">
            {totalCards} {totalCards === 1 ? "card" : "cards"}
          </span>
        </div>

        <div className="mt-4 space-y-5">
          <div aria-labelledby="review-overdue-heading">
            <div className="flex items-center justify-between gap-2">
              <h3 id="review-overdue-heading" className="text-sm font-bold text-ink">
                Overdue
              </h3>
              <span className="rounded-full bg-danger/10 px-2 py-0.5 text-[11px] font-bold text-danger">
                {review.overdue.length}
              </span>
            </div>
            {review.overdue.length === 0 ? (
              <p className="mt-2 rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
                Nothing overdue. Your stack is in good shape.
              </p>
            ) : (
              <>
                <p className="mt-1 text-[11px] leading-relaxed text-faint">
                  Moving a card updates its overdue due or expiry date to the day you choose.
                </p>
                <ul className="mt-2 space-y-2" aria-label="Overdue cards">
                  {review.overdue.map((item) => (
                    <li key={item.id} className="rounded-2xl border border-danger/20 bg-danger/[0.05] p-3">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                        <p className="min-w-0 break-words text-sm font-bold text-ink">{item.title}</p>
                        <p className="shrink-0 text-[11px] font-semibold text-danger">
                          {overdueReason(item, now)}
                        </p>
                      </div>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleMoveToToday(item)}
                          aria-label={`Move ${item.title} to today`}
                          className="h-11 px-3.5 text-xs"
                        >
                          Move to today
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => openReschedule(item)}
                          aria-label={`Pick a new date for ${item.title}`}
                          className="h-11 px-3.5 text-xs"
                        >
                          Pick new date
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <div aria-labelledby="review-due-heading">
            <div className="flex items-center justify-between gap-2">
              <h3 id="review-due-heading" className="text-sm font-bold text-ink">
                Due this week
              </h3>
              <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-bold text-accent">
                {review.dueThisWeek.length}
              </span>
            </div>
            {review.dueThisWeek.length === 0 ? (
              <p className="mt-2 rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
                Nothing else is due this week.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5" aria-label="Cards due this week">
                {review.dueThisWeek.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start justify-between gap-3 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2.5"
                  >
                    <span className="min-w-0 break-words text-sm font-semibold text-ink/90">{item.title}</span>
                    <span className="shrink-0 text-[11px] font-semibold text-muted">
                      {dueThisWeekLabel(item, now)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div aria-labelledby="review-done-heading">
            <div className="flex items-center justify-between gap-2">
              <h3 id="review-done-heading" className="text-sm font-bold text-ink">
                Done this week
              </h3>
              <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-bold text-accent">
                {review.done.length}
              </span>
            </div>
            {review.done.length === 0 ? (
              <p className="mt-2 rounded-2xl border border-dashed border-line-strong bg-canvas/30 px-3.5 py-3 text-xs leading-relaxed text-faint">
                Nothing done yet this week.
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5" aria-label="Cards done this week">
                {review.done.map((item) => {
                  const completed = parseIso(item.completedAt);
                  const money = item.category === "Food" ? (item.estimatedValue ?? item.amount) : null;
                  return (
                    <li
                      key={item.id}
                      className="flex items-center gap-3 rounded-2xl border border-line/70 bg-canvas/30 px-3 py-2.5"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent">
                        <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
                      </span>
                      <span className="min-w-0 flex-1 break-words text-sm font-semibold text-ink/90">
                        {item.title}
                      </span>
                      <span className="shrink-0 text-[11px] text-faint">
                        {completed ? formatShortDate(completed) : ""}
                        {money ? ` · ${formatMoney(money)}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </section>

      <Modal
        open={Boolean(rescheduleTarget)}
        onClose={closeReschedule}
        title="Pick a new date"
        description={rescheduleTarget ? `Move “${rescheduleTarget.title}” off the overdue list.` : ""}
        footer={
          <>
            <Button variant="ghost" onClick={closeReschedule}>
              Cancel
            </Button>
            <Button type="submit" form="reschedule-form" variant="primary">
              Save date
            </Button>
          </>
        }
      >
        <form id="reschedule-form" onSubmit={handleRescheduleSubmit} className="space-y-3.5" noValidate>
          <div>
            <FieldLabel htmlFor="reschedule-date">New date</FieldLabel>
            <Input
              id="reschedule-date"
              type="date"
              min={todayDateKey}
              value={rescheduleDate}
              onChange={(event) => {
                setRescheduleDate(event.target.value);
                setRescheduleError(null);
              }}
              className="h-11 rounded-2xl py-0 text-sm"
              aria-invalid={Boolean(rescheduleError)}
              aria-describedby={rescheduleError ? "reschedule-date-error" : undefined}
            />
            {rescheduleError ? (
              <p id="reschedule-date-error" role="alert" className="mt-1.5 text-xs text-danger">
                {rescheduleError}
              </p>
            ) : null}
          </div>
          <p className="text-[11px] leading-relaxed text-faint">
            Overdue due or expiry dates move to this day. The card stays in your active stack.
          </p>
        </form>
      </Modal>
    </>
  );
}
