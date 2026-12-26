"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { ReviewMoveLog } from "@/components/review-move-log";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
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
import {
  BULK_CARDS_UNDO_FAILURE_DESCRIPTION,
  BULK_CARDS_UNDO_SUCCESS,
  bulkCardsUndoFailureTitle,
} from "@/lib/kept-action-undo";
import { reviewBulkMoveCopyMeta } from "@/lib/kept-action-slots";
import { keptUndoFailureDescription } from "@/lib/kept-undo";
import type { Item } from "@/lib/types";
import {
  REVIEW_DATE_SHORTCUTS,
  buildWeekReview,
  dueThisWeekLabel,
  overdueReason,
  rescheduleDateError,
  reviewShortcutDateKey,
  type ReviewDateShortcut,
  type ReviewDateSnapshot,
} from "@/lib/week-review";

function shortcutAriaLabel(title: string, shortcut: ReviewDateShortcut): string {
  if (shortcut === "tomorrow") return `Move ${title} to tomorrow`;
  if (shortcut === "next-monday") return `Move ${title} to next Monday`;
  return `Move ${title} in a week`;
}

export function WeekReviewPanel({ items, now }: { items: Item[]; now: Date }) {
  const {
    moveReviewToToday,
    rescheduleReview,
    reviewLog,
    reviewLogUndo,
    clearReviewLog,
    undoKeptCopy,
    getKeptUndoCopyToken,
    undoKeptAction,
  } = useApp();
  const { toast } = useToast();
  const { runUndo, runWithKeptCopy, keptCopyActions } = useKeptActionToast();
  const bulkMoveMessages = React.useMemo(
    () => ({
      success: BULK_CARDS_UNDO_SUCCESS,
      failure: {
        title: bulkCardsUndoFailureTitle("move"),
        description: BULK_CARDS_UNDO_FAILURE_DESCRIPTION,
      },
    }),
    [],
  );
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [bulkError, setBulkError] = React.useState<string | null>(null);
  const [rescheduleIds, setRescheduleIds] = React.useState<string[] | null>(null);
  const [rescheduleDate, setRescheduleDate] = React.useState("");
  const [rescheduleError, setRescheduleError] = React.useState<string | null>(null);
  const selectAllRef = React.useRef<HTMLInputElement>(null);
  const todayDateKey = React.useMemo(() => toDateInputValue(now), [now]);
  const review = React.useMemo(() => buildWeekReview(items, now), [items, now]);
  const totalCards = review.overdue.length + review.dueThisWeek.length + review.done.length;

  const overdueIds = React.useMemo(() => new Set(review.overdue.map((item) => item.id)), [review.overdue]);
  const activeSelectedIds = React.useMemo(
    () => selectedIds.filter((id) => overdueIds.has(id)),
    [selectedIds, overdueIds],
  );
  const allSelected = review.overdue.length > 0 && activeSelectedIds.length === review.overdue.length;

  React.useEffect(() => {
    setSelectedIds((current) => {
      const next = current.filter((id) => overdueIds.has(id));
      return next.length === current.length ? current : next;
    });
  }, [overdueIds]);

  React.useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = activeSelectedIds.length > 0 && !allSelected;
    }
  }, [activeSelectedIds.length, allSelected]);

  const rescheduleSingle =
    rescheduleIds?.length === 1 ? items.find((item) => item.id === rescheduleIds[0]) ?? null : null;

  const toggleSelected = (id: string) => {
    setBulkError(null);
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
    );
  };

  const toggleSelectAll = () => {
    setBulkError(null);
    setSelectedIds(allSelected ? [] : review.overdue.map((item) => item.id));
  };

  const dropSelected = (ids: string[]) => {
    setSelectedIds((current) => current.filter((id) => !ids.includes(id)));
  };

  const showMoveToast = (
    moved: ReviewDateSnapshot[],
    destination: "today" | Date,
    keptToken: string | null = null,
  ) => {
    if (moved.length === 0) return;
    const count = moved.length;
    const title = items.find((item) => item.id === moved[0].id)?.title ?? "this card";
    const dateLabel = destination === "today" ? "today" : formatShortDate(destination);
    const toastTitle =
      count === 1
        ? destination === "today"
          ? "Moved to today"
          : "New date saved"
        : destination === "today"
          ? `${count} cards moved to today`
          : `${count} cards rescheduled`;
    const description =
      count === 1
        ? destination === "today"
          ? `Overdue dates for “${title}” are now today.`
          : `Overdue dates for “${title}” are now set for ${dateLabel}.`
        : destination === "today"
          ? `Overdue dates for ${count} cards are now today.`
          : `Overdue dates for ${count} cards are now set for ${dateLabel}.`;
    const singleCopy = count === 1 ? reviewBulkMoveCopyMeta(1, title) : null;
    toast({
      title: toastTitle,
      description,
      tone: "success",
      duration: 7000,
      ...keptCopyActions("reviewBulkMove", keptToken, (token) => {
        if (!singleCopy) {
          runUndo(() => undoKeptAction("reviewBulkMove", token), bulkMoveMessages);
          return;
        }
        const outcome = undoKeptCopy("reviewBulkMove", token);
        if (outcome.undone) {
          toast({
            title: singleCopy.success.title,
            description: `“${title}” is back on its old date.`,
            tone: singleCopy.success.tone ?? "default",
          });
          return;
        }
        toast({
          title: singleCopy.failureTitle,
          description: keptUndoFailureDescription(outcome.reason, singleCopy),
          tone: "danger",
        });
      }),
    });
  };

  const handleMoveToToday = (item: Item) => {
    const { result: moved, keptToken } = runWithKeptCopy("reviewBulkMove", () =>
      moveReviewToToday([item.id]),
    );
    if (moved.length === 0) {
      toast({
        title: "Could not move this card",
        description: "It may have changed. Refresh the page and try again.",
        tone: "danger",
      });
      return;
    }
    dropSelected([item.id]);
    showMoveToast(moved, "today", keptToken);
  };

  const handleMoveShortcut = (item: Item, shortcut: ReviewDateShortcut) => {
    const dateKey = reviewShortcutDateKey(shortcut, now);
    const { result: moved, keptToken } = runWithKeptCopy("reviewBulkMove", () =>
      rescheduleReview([item.id], dateKey),
    );
    const target = fromDateInputValue(dateKey);
    if (!moved || moved.length === 0 || !target) {
      toast({
        title: "Could not move this card",
        description: "It may have changed. Refresh the page and try again.",
        tone: "danger",
      });
      return;
    }
    dropSelected([item.id]);
    showMoveToast(moved, target, keptToken);
  };

  const handleBulkToday = () => {
    if (activeSelectedIds.length === 0) {
      setBulkError("Pick at least one overdue card first.");
      return;
    }
    const ids = activeSelectedIds;
    const { result: moved, keptToken } = runWithKeptCopy("reviewBulkMove", () =>
      moveReviewToToday(ids),
    );
    if (moved.length === 0) {
      setBulkError("Those cards are no longer on your overdue list.");
      return;
    }
    setBulkError(null);
    dropSelected(ids);
    showMoveToast(moved, "today", keptToken);
  };

  const openReschedule = (ids: string[]) => {
    setRescheduleIds(ids);
    setRescheduleDate(toDateInputValue(addDays(now, 1)));
    setRescheduleError(null);
  };

  const openBulkReschedule = () => {
    if (activeSelectedIds.length === 0) {
      setBulkError("Pick at least one overdue card first.");
      return;
    }
    setBulkError(null);
    openReschedule(activeSelectedIds);
  };

  const closeReschedule = () => {
    setRescheduleIds(null);
    setRescheduleError(null);
  };

  const handleRescheduleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!rescheduleIds) return;
    const error = rescheduleDateError(rescheduleDate, now);
    if (error) {
      setRescheduleError(error);
      return;
    }
    const ids = rescheduleIds;
    const { result: moved, keptToken } = runWithKeptCopy("reviewBulkMove", () =>
      rescheduleReview(ids, rescheduleDate),
    );
    if (!moved) {
      setRescheduleError("Pick a valid date like 2026-12-31.");
      return;
    }
    if (moved.length === 0) {
      setRescheduleError("These cards are no longer on your overdue list.");
      return;
    }
    const target = fromDateInputValue(rescheduleDate);
    if (!target) {
      setRescheduleError("Pick a valid date like 2026-12-31.");
      return;
    }
    setRescheduleIds(null);
    setRescheduleError(null);
    dropSelected(ids);
    showMoveToast(moved, target, keptToken);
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
                <div className="mt-2.5 rounded-2xl border border-line bg-canvas/30 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 px-1 text-xs font-bold text-muted">
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        checked={allSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all overdue cards"
                        className="h-5 w-5 accent-accent"
                      />
                      {activeSelectedIds.length > 0
                        ? `${activeSelectedIds.length} selected`
                        : "Select all"}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={handleBulkToday}
                        className="h-11 px-3.5 text-xs"
                      >
                        Move selected to today
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={openBulkReschedule}
                        className="h-11 px-3.5 text-xs"
                      >
                        Pick a date for selected
                      </Button>
                    </div>
                  </div>
                  {bulkError ? (
                    <p role="alert" className="mt-1.5 px-1 text-xs text-danger">
                      {bulkError}
                    </p>
                  ) : null}
                </div>
                <ul className="mt-2 space-y-2" aria-label="Overdue cards">
                  {review.overdue.map((item) => {
                    const selected = activeSelectedIds.includes(item.id);
                    return (
                      <li
                        key={item.id}
                        className={`rounded-2xl border p-3 ${
                          selected
                            ? "border-accent/45 bg-accent/[0.07]"
                            : "border-danger/20 bg-danger/[0.05]"
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-canvas/40">
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => toggleSelected(item.id)}
                              aria-label={`Select ${item.title}`}
                              className="h-5 w-5 accent-accent"
                            />
                          </label>
                          <div className="min-w-0 flex-1">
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
                              {REVIEW_DATE_SHORTCUTS.map((shortcut) => (
                                <Button
                                  key={shortcut.id}
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => handleMoveShortcut(item, shortcut.id)}
                                  aria-label={shortcutAriaLabel(item.title, shortcut.id)}
                                  className="h-11 px-3 text-xs"
                                >
                                  {shortcut.label}
                                </Button>
                              ))}
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => openReschedule([item.id])}
                                aria-label={`Pick a new date for ${item.title}`}
                                className="h-11 px-3.5 text-xs"
                              >
                                Pick new date
                              </Button>
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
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

          <ReviewMoveLog
            entries={reviewLog}
            keptUndo={reviewLogUndo}
            onClear={clearReviewLog}
            onUndoClear={(token) => undoKeptCopy("reviewLog", token)}
            getUndoToken={() => getKeptUndoCopyToken("reviewLog")}
          />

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
        open={Boolean(rescheduleIds)}
        onClose={closeReschedule}
        title={rescheduleIds && rescheduleIds.length > 1 ? "Pick a new date for selected" : "Pick a new date"}
        description={
          rescheduleIds
            ? rescheduleIds.length > 1
              ? `Move ${rescheduleIds.length} overdue cards off the overdue list to one date.`
              : rescheduleSingle
                ? `Move “${rescheduleSingle.title}” off the overdue list.`
                : ""
            : ""
        }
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
            Overdue due or expiry dates move to this day. The cards stay in your active stack.
          </p>
        </form>
      </Modal>
    </>
  );
}
