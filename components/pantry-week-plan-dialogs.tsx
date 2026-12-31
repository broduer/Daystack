"use client";

import * as React from "react";
import { ArrowLeftRight, Repeat2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";

export interface WeekPlanSwapCandidate {
  id: string;
  title: string;
  detail: string;
}

export interface WeekPlanSwapDayOption {
  key: string;
  label: string;
  planned: boolean;
}

const fieldClass =
  "h-11 w-full rounded-xl border border-line bg-canvas/60 px-3 text-sm text-ink outline-none transition focus:border-accent/50 focus:ring-2 focus:ring-accent/15 disabled:cursor-not-allowed disabled:opacity-50";

/** In-plan swap for one planned row: another stocked Pantry item or another day. */
export function WeekPlanItemSwapDialog({
  open,
  itemTitle,
  dayLabel,
  candidates,
  otherDays,
  onClose,
  onReplace,
  onMove,
}: {
  open: boolean;
  itemTitle: string;
  dayLabel: string;
  candidates: readonly WeekPlanSwapCandidate[];
  otherDays: readonly WeekPlanSwapDayOption[];
  onClose: () => void;
  onReplace: (replacementItemId: string) => void;
  onMove: (dayKey: string) => void;
}) {
  const [replacementId, setReplacementId] = React.useState("");
  const [dayKey, setDayKey] = React.useState("");
  const replacementFieldId = React.useId();
  const dayFieldId = React.useId();

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Swap ${itemTitle}`}
      description={`Swap ${itemTitle} on ${dayLabel} for another Pantry item, or move it to another day. Missing ingredients and the shopping list update together.`}
      footer={
        <Button type="button" variant="ghost" onClick={onClose} className="h-11">
          Cancel
        </Button>
      }
    >
      <section aria-labelledby={`${replacementFieldId}-title`}>
        <h3
          id={`${replacementFieldId}-title`}
          className="flex items-center gap-1.5 text-xs font-bold text-ink"
        >
          <Repeat2 className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
          Use another Pantry item
        </h3>
        {candidates.length > 0 ? (
          <>
            <label htmlFor={replacementFieldId} className="mt-2 block text-[11px] font-semibold text-muted">
              Replace {itemTitle} with
            </label>
            <select
              id={replacementFieldId}
              aria-label={`Replace ${itemTitle} with`}
              value={replacementId}
              onChange={(event) => setReplacementId(event.target.value)}
              className={`${fieldClass} mt-1`}
            >
              <option value="">Choose food</option>
              {candidates.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.title} · {candidate.detail}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!replacementId}
              onClick={() => {
                if (replacementId) onReplace(replacementId);
              }}
              className="mt-2.5 h-11 w-full px-3 text-xs sm:w-auto"
            >
              Swap item
            </Button>
          </>
        ) : (
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
            No other stocked Pantry food is free this week.
          </p>
        )}
      </section>

      <section aria-labelledby={`${dayFieldId}-title`} className="mt-5 border-t border-line/70 pt-4">
        <h3 id={`${dayFieldId}-title`} className="flex items-center gap-1.5 text-xs font-bold text-ink">
          <ArrowLeftRight className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
          Move to another day
        </h3>
        <label htmlFor={dayFieldId} className="mt-2 block text-[11px] font-semibold text-muted">
          Move {itemTitle} to
        </label>
        <select
          id={dayFieldId}
          aria-label={`Move ${itemTitle} to`}
          value={dayKey}
          onChange={(event) => setDayKey(event.target.value)}
          className={`${fieldClass} mt-1`}
        >
          <option value="">Choose a day</option>
          {otherDays.map((day) => (
            <option key={day.key} value={day.key}>
              {day.label}
              {day.planned ? "" : " · empty"}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!dayKey}
          onClick={() => {
            if (dayKey) onMove(dayKey);
          }}
          className="mt-2.5 h-11 w-full px-3 text-xs sm:w-auto"
        >
          Move row
        </Button>
      </section>
    </Modal>
  );
}

/** Swaps every meal and the servings between two days in the active week. */
export function WeekPlanDaySwapDialog({
  open,
  dayLabel,
  otherDays,
  onClose,
  onSwap,
}: {
  open: boolean;
  dayLabel: string;
  otherDays: readonly WeekPlanSwapDayOption[];
  onClose: () => void;
  onSwap: (otherDayKey: string) => void;
}) {
  const [otherKey, setOtherKey] = React.useState("");
  const fieldId = React.useId();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Swap ${dayLabel} with another day`}
      description="Both days trade their meals and servings. Missing ingredients follow each meal."
      footer={
        <Button type="button" variant="ghost" onClick={onClose} className="h-11">
          Cancel
        </Button>
      }
    >
      <label htmlFor={fieldId} className="block text-xs font-bold text-ink">
        Swap {dayLabel} with
      </label>
      <select
        id={fieldId}
        aria-label={`Swap ${dayLabel} with`}
        value={otherKey}
        onChange={(event) => setOtherKey(event.target.value)}
        className={`${fieldClass} mt-2`}
      >
        <option value="">Choose a day</option>
        {otherDays.map((day) => (
          <option key={day.key} value={day.key}>
            {day.label}
            {day.planned ? "" : " · empty"}
          </option>
        ))}
      </select>
      <Button
        type="button"
        variant="primary"
        size="sm"
        disabled={!otherKey}
        onClick={() => {
          if (otherKey) onSwap(otherKey);
        }}
        className="mt-3 h-11 w-full px-4 text-xs sm:w-auto"
      >
        <ArrowLeftRight className="h-3.5 w-3.5" strokeWidth={2} />
        Swap days
      </Button>
    </Modal>
  );
}
