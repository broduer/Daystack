"use client";

import * as React from "react";
import {
  CalendarDays,
  Clock3,
  MapPin,
  Pencil,
  Repeat2,
  Trash2,
  X,
} from "lucide-react";
import type { Category, ItemDraft, RepeatCycle } from "@/lib/types";
import { CATEGORIES, REPEAT_CYCLES, REPEAT_LABELS } from "@/lib/types";
import {
  dueLabel,
  expiryLabel,
  formatDueTime,
  formatMinutes,
  formatMoney,
  fromDateInputValue,
  normalizeDueTime,
  parseIso,
  toDateInputValue,
} from "@/lib/dates";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldLabel, Input, Select } from "@/components/ui/input";
import { CategoryIcon } from "@/components/category-icon";
import { QuickDateChips } from "@/components/quick-date-chips";
import { cn } from "@/lib/utils";

interface DraftCardProps {
  draft: ItemDraft;
  index: number;
  total: number;
  now: Date;
  onChange: (next: ItemDraft) => void;
  onRemove: () => void;
  disabled?: boolean;
}

function confidenceInfo(confidence: number): { label: string; tone: "accent" | "neutral" | "warn" } {
  if (confidence >= 0.85) return { label: "Looks clear", tone: "accent" };
  if (confidence >= 0.65) return { label: "Check details", tone: "neutral" };
  return { label: "Low confidence", tone: "warn" };
}

export function DraftCard({ draft, index, total, now, onChange, onRemove, disabled }: DraftCardProps) {
  const [editing, setEditing] = React.useState(false);
  const confidence = confidenceInfo(draft.confidence);
  const due = parseIso(draft.dueAt);
  const dueTimeText = due ? formatDueTime(draft.dueTime) : null;
  const expires = parseIso(draft.expiresAt);

  if (editing) {
    return (
      <DraftEditor
        initial={draft}
        index={index}
        total={total}
        onCancel={() => setEditing(false)}
        onSave={(next) => {
          onChange(next);
          setEditing(false);
        }}
        onRemove={() => {
          setEditing(false);
          onRemove();
        }}
      />
    );
  }

  return (
    <article className="animate-rise rounded-3xl border border-line bg-surface/90 p-4 shadow-card sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.17em] text-faint">
            Card {index + 1} of {total}
          </span>
          <Badge tone={confidence.tone} size="sm">
            {confidence.label}
          </Badge>
        </div>
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          aria-label={`Remove ${draft.title || "card"}`}
          className="-mr-1.5 -mt-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-faint transition hover:bg-danger/10 hover:text-danger disabled:opacity-40"
        >
          <Trash2 className="h-4 w-4" strokeWidth={1.8} />
        </button>
      </div>

      <div className="mt-3 flex items-start gap-3">
        <CategoryIcon category={draft.category} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10.5px] font-bold uppercase tracking-[0.17em] text-faint">{draft.category}</span>
          </div>
          <h3 className="mt-1 break-words text-[1.08rem] font-bold leading-snug tracking-[-0.01em] text-ink">
            {draft.title || "Untitled card"}
          </h3>
          <p className="mt-1.5 break-words text-sm leading-relaxed text-muted">{draft.nextAction}</p>
        </div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center gap-x-3.5 gap-y-2 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <Clock3 className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
          {formatMinutes(draft.effortMins)}
        </span>
        {expires ? (
          <span
            className={cn(
              "inline-flex items-center gap-1.5",
              (expiryLabel(expires, now).includes("today") || expiryLabel(expires, now).includes("tomorrow")) &&
                "text-danger",
            )}
          >
            <CalendarDays className="h-3.5 w-3.5 opacity-70" strokeWidth={1.9} />
            {expiryLabel(expires, now)}
          </span>
        ) : null}
        {due ? (
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5 opacity-70" strokeWidth={1.9} />
            {dueLabel(due, now)}
            {dueTimeText ? ` · ${dueTimeText}` : ""}
          </span>
        ) : null}
        {draft.amount !== null && draft.amount > 0 ? (
          <span className="inline-flex items-center font-semibold tabular-nums text-ink/90">
            {formatMoney(draft.amount)}
          </span>
        ) : null}
        {draft.locationHint ? (
          <span className="inline-flex items-center gap-1.5">
            <MapPin className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
            {draft.locationHint}
          </span>
        ) : null}
        {draft.repeatCycle !== "none" ? (
          <span className="inline-flex items-center gap-1.5">
            <Repeat2 className="h-3.5 w-3.5 text-faint" strokeWidth={1.9} />
            {REPEAT_LABELS[draft.repeatCycle]}
          </span>
        ) : null}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/70 pt-3.5">
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)} disabled={disabled} className="h-9 px-3 text-xs">
          <Pencil className="h-3.5 w-3.5" strokeWidth={1.9} />
          Edit details
        </Button>
        <span className="text-[11px] text-faint">Nothing is saved yet</span>
      </div>
    </article>
  );
}

function DraftEditor({
  initial,
  index,
  total,
  onCancel,
  onSave,
  onRemove,
}: {
  initial: ItemDraft;
  index: number;
  total: number;
  onCancel: () => void;
  onSave: (next: ItemDraft) => void;
  onRemove: () => void;
}) {
  const [title, setTitle] = React.useState(initial.title);
  const [nextAction, setNextAction] = React.useState(initial.nextAction);
  const [category, setCategory] = React.useState<Category>(initial.category);
  const [effort, setEffort] = React.useState(String(initial.effortMins));
  const [amount, setAmount] = React.useState(initial.amount !== null ? String(initial.amount) : "");
  const [dueDate, setDueDate] = React.useState(
    initial.dueAt ? toDateInputValue(parseIso(initial.dueAt) ?? new Date(initial.dueAt)) : "",
  );
  const [dueTime, setDueTime] = React.useState(initial.dueTime ?? "");
  const [expiryDate, setExpiryDate] = React.useState(
    initial.expiresAt ? toDateInputValue(parseIso(initial.expiresAt) ?? new Date(initial.expiresAt)) : "",
  );
  const [location, setLocation] = React.useState(initial.locationHint ?? "");
  const [repeatCycle, setRepeatCycle] = React.useState<RepeatCycle>(initial.repeatCycle);
  const [quantity, setQuantity] = React.useState(String(initial.quantity));
  const [unit, setUnit] = React.useState(initial.unit ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const now = new Date();

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.replace(/\s+/g, " ").trim();
    if (!cleanTitle) {
      setError("Add a short title so this card is easy to scan.");
      return;
    }
    const parsedEffort = Number(effort);
    const parsedAmount = amount.trim() === "" ? null : Number(amount);
    const parsedQuantity = Number(quantity);
    if (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) {
      setError("Amount must be a positive number or left blank.");
      return;
    }
    const cleanNextAction = nextAction.replace(/\s+/g, " ").trim() || "Take the next small step";
    const food = category === "Food";
    const oldAmount = initial.amount;
    const nextEstimated =
      food && initial.estimatedValue !== null && initial.estimatedValue !== undefined
        ? initial.estimatedValue === oldAmount
          ? parsedAmount
          : initial.estimatedValue
        : food
          ? parsedAmount
          : initial.estimatedValue ?? null;
    onSave({
      ...initial,
      title: cleanTitle.slice(0, 160),
      nextAction: cleanNextAction.slice(0, 240),
      category,
      effortMins: Number.isFinite(parsedEffort) ? Math.min(480, Math.max(1, Math.round(parsedEffort))) : initial.effortMins,
      amount: parsedAmount,
      dueAt: dueDate ? fromDateInputValue(dueDate)?.toISOString() ?? null : null,
      dueTime: dueDate ? normalizeDueTime(dueTime) : null,
      expiresAt: expiryDate ? fromDateInputValue(expiryDate)?.toISOString() ?? null : null,
      locationHint: location.trim() ? location.trim().slice(0, 80) : null,
      repeatCycle,
      quantity: Number.isFinite(parsedQuantity) && parsedQuantity >= 0 ? Math.min(999, parsedQuantity) : initial.quantity,
      unit: unit.trim() ? unit.trim().slice(0, 24) : null,
      lowStockThreshold: food ? initial.lowStockThreshold ?? 1 : null,
      estimatedValue: nextEstimated,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="animate-fade rounded-3xl border border-accent/25 bg-surface/95 p-4 shadow-card sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-[10.5px] font-bold uppercase tracking-[0.17em] text-accent">
            Editing card {index + 1} of {total}
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Cancel editing"
          className="-mr-1 flex h-9 w-9 items-center justify-center rounded-full text-faint transition hover:bg-white/[0.06] hover:text-ink"
        >
          <X className="h-4 w-4" strokeWidth={1.9} />
        </button>
      </div>

      <div className="mt-4 space-y-3.5">
        <div>
          <FieldLabel htmlFor={`draft-title-${index}`}>Title</FieldLabel>
          <Input
            id={`draft-title-${index}`}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setError(null);
            }}
            maxLength={160}
            placeholder="Short and scannable"
            required
          />
        </div>
        <div>
          <FieldLabel htmlFor={`draft-action-${index}`}>Next action</FieldLabel>
          <Input
            id={`draft-action-${index}`}
            value={nextAction}
            onChange={(event) => setNextAction(event.target.value)}
            maxLength={240}
            placeholder="One clear step, starting with a verb"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor={`draft-category-${index}`}>Category</FieldLabel>
            <Select
              id={`draft-category-${index}`}
              value={category}
              onChange={(event) => setCategory(event.target.value as Category)}
            >
              {CATEGORIES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor={`draft-effort-${index}`}>Effort (minutes)</FieldLabel>
            <Input
              id={`draft-effort-${index}`}
              type="number"
              inputMode="numeric"
              min={1}
              max={480}
              value={effort}
              onChange={(event) => setEffort(event.target.value)}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor={`draft-due-${index}`}>Due date</FieldLabel>
            <Input
              id={`draft-due-${index}`}
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor={`draft-expiry-${index}`}>Expires</FieldLabel>
            <Input
              id={`draft-expiry-${index}`}
              type="date"
              value={expiryDate}
              onChange={(event) => setExpiryDate(event.target.value)}
            />
          </div>
        </div>
        <QuickDateChips
          value={dueDate}
          onChange={setDueDate}
          now={now}
          label={`Quick due dates for draft ${index + 1}`}
        />

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor={`draft-due-time-${index}`}>Due time (optional)</FieldLabel>
            <Input
              id={`draft-due-time-${index}`}
              type="time"
              value={dueTime}
              onChange={(event) => setDueTime(event.target.value)}
              disabled={!dueDate}
              aria-label="Due time, optional"
            />
            <p className="mt-1 text-[11px] text-faint">
              {dueDate ? "Used for timed calendar events and alarms." : "Pick a due date first."}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor={`draft-amount-${index}`}>Amount (USD)</FieldLabel>
            <Input
              id={`draft-amount-${index}`}
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value);
                setError(null);
              }}
              placeholder="Optional"
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor={`draft-location-${index}`}>Location</FieldLabel>
            <Input
              id={`draft-location-${index}`}
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              maxLength={80}
              placeholder="e.g. Home Depot"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor={`draft-repeat-${index}`}>Repeats</FieldLabel>
            <Select
              id={`draft-repeat-${index}`}
              value={repeatCycle}
              onChange={(event) => setRepeatCycle(event.target.value as RepeatCycle)}
            >
              {REPEAT_CYCLES.map((cycle) => (
                <option key={cycle} value={cycle}>
                  {REPEAT_LABELS[cycle]}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid min-w-0 grid-cols-[1fr_5rem] gap-2">
            <div className="min-w-0">
              <FieldLabel htmlFor={`draft-qty-${index}`}>Quantity</FieldLabel>
              <Input
                id={`draft-qty-${index}`}
                type="number"
                inputMode="decimal"
                min={0}
                max={999}
                step="0.1"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </div>
            <div className="min-w-0">
              <FieldLabel htmlFor={`draft-unit-${index}`}>Unit</FieldLabel>
              <Input
                id={`draft-unit-${index}`}
                value={unit}
                onChange={(event) => setUnit(event.target.value)}
                maxLength={24}
                placeholder="L, pack"
              />
            </div>
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-3 rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs font-semibold text-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
        <Button type="submit" variant="primary" size="sm" className="h-10 px-4">
          Save changes
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-10 px-3" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="ml-auto h-10 px-3 text-danger hover:bg-danger/10 hover:text-danger"
          onClick={onRemove}
        >
          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.9} />
          Remove
        </Button>
      </div>
    </form>
  );
}
