"use client";

import * as React from "react";
import { Pencil, Trash2 } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { QuickDateChips } from "@/components/quick-date-chips";
import { Modal } from "@/components/ui/modal";
import { quantityLabel } from "@/lib/pantry";
import { FieldLabel, Input, Select } from "@/components/ui/input";
import {
  MAX_EDIT_EFFORT_MINS,
  MAX_EDIT_NEXT_ACTION_LENGTH,
  MAX_EDIT_TITLE_LENGTH,
  MIN_EDIT_EFFORT_MINS,
  cardEditInputFromItem,
  pauseUntilInputError,
  previewCardRepeat,
  validateCardEditInput,
  type CardEditErrors,
  type CardEditInput,
} from "@/lib/card-edit";
import {
  CATEGORIES,
  REPEAT_CYCLES,
  REPEAT_LABELS,
  type Item,
} from "@/lib/types";
import { formatShortDate, fromDateInputValue, toDateInputValue } from "@/lib/dates";
import { cn } from "@/lib/utils";

function repeatDateLabel(key: string): string {
  const date = fromDateInputValue(key);
  return date ? formatShortDate(date) : key;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 text-xs text-danger">
      {message}
    </p>
  );
}

/** Edit button shared by card surfaces. */
export function CardEditButton({ item, className }: { item: Item; className?: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
        aria-label={`Edit ${item.title}`}
        title="Edit card"
        className={cn("h-11 w-11 shrink-0 px-0", className)}
      >
        <Pencil className="h-4 w-4" strokeWidth={1.9} />
      </Button>
      {open ? <CardEditDialog item={item} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Edit sheet shared by card surfaces and by deep links that open one card. */
export function CardEditDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const { updateItem, deleteItem } = useApp();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const [input, setInput] = React.useState<CardEditInput>(() => cardEditInputFromItem(item));
  const [errors, setErrors] = React.useState<CardEditErrors>({});
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const idPrefix = `card-edit-${React.useId().replace(/:/g, "")}`;
  const formId = `${idPrefix}-form`;
  const now = new Date();
  const todayKey = toDateInputValue(now);
  const repeatPreview = previewCardRepeat(item, input, now);
  const livePauseUntilError =
    input.repeatCycle !== "none" ? pauseUntilInputError(input.repeatPausedUntil, now) : null;
  const pauseUntilError = livePauseUntilError ?? errors.repeatPausedUntil;
  const closeSheet = onClose;

  const setField = <K extends keyof CardEditInput>(key: K, value: CardEditInput[K]) => {
    setInput((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const handleRepeatChange = (value: string) => {
    setInput((current) => ({
      ...current,
      repeatCycle: value,
      repeatPaused: value === "none" ? false : current.repeatPaused,
      repeatPausedUntil: value === "none" ? "" : current.repeatPausedUntil ?? "",
      skipNext: value === "none" ? false : current.skipNext,
    }));
    setErrors((current) => ({ ...current, repeatCycle: undefined, repeatPausedUntil: undefined }));
  };

  const togglePause = (paused: boolean) => {
    setInput((current) => ({
      ...current,
      repeatPaused: paused,
      repeatPausedUntil: paused ? current.repeatPausedUntil ?? "" : "",
      skipNext: paused ? false : current.skipNext,
    }));
    setErrors((current) => ({ ...current, repeatPausedUntil: undefined }));
  };

  const handlePauseUntilChange = (value: string) => {
    setInput((current) => ({
      ...current,
      repeatPausedUntil: value,
      repeatPaused: value.trim() ? true : (current.repeatPausedUntil ?? "").trim() ? false : current.repeatPaused,
      skipNext: value.trim() ? false : current.skipNext,
    }));
    setErrors((current) => ({ ...current, repeatPausedUntil: undefined }));
  };

  const toggleSkip = () => {
    setInput((current) => ({ ...current, skipNext: !current.skipNext }));
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    // Native date inputs report badInput when someone types an incomplete or impossible
    // date; their value becomes empty, so catch it before validation treats it as blank.
    const badDate = (field: string) => {
      const element = form.elements.namedItem(`${idPrefix}-${field}`) as HTMLInputElement | null;
      return Boolean(element?.validity?.badInput);
    };
    const dateErrors: CardEditErrors = {};
    if (badDate("date")) dateErrors.dueDate = "Use a valid due date like 2026-12-31.";
    if (badDate("expiry")) dateErrors.expiryDate = "Use a valid expiry date like 2026-12-31.";
    if (badDate("pause-until")) dateErrors.repeatPausedUntil = "Use a valid pause date like 2026-12-31.";
    if (Object.keys(dateErrors).length > 0) {
      setErrors({ ...validateCardEditInput(input, new Date()), ...dateErrors });
      return;
    }
    const { result, keptActions } = runKeptAction("cardEdit", () => updateItem(item.id, input));
    if (!result) {
      setErrors({ title: "This card is no longer on your stack." });
      return;
    }
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    const saved = result.item;
    onClose();
    toast({
      title: "Card saved",
      description: `“${saved.title}” is updated.`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleDeleteConfirm = () => {
    setDeleteOpen(false);
    const { result: deleted, keptToken, keptActions } = runKeptAction("deletedItem", () =>
      deleteItem(item.id),
    );
    onClose();
    if (!deleted) {
      toast({
        title: "Card is already gone",
        description: `“${item.title}” is no longer saved.`,
        tone: "default",
      });
      return;
    }
    const food = item.category === "Food";
    const base = food ? "Removed from Pantry. Its item history is kept." : "Removed from this device.";
    toast({
      title: `Deleted · ${item.title}`,
      description: keptToken ? `${base} Undo is kept for 24 hours.` : base,
      tone: "default",
      ...keptActions,
    });
  };

  const food = item.category === "Food";

  return (
    <>
      <Modal
        open
        onClose={closeSheet}
          title="Edit card"
          description="Change the details on this card. The stack updates right away."
          footer={
            <>
              <Button variant="ghost" onClick={closeSheet}>
                Cancel
              </Button>
              <Button type="submit" form={formId} variant="primary" disabled={Boolean(livePauseUntilError)}>
                Save changes
              </Button>
            </>
          }
        >
          <form id={formId} onSubmit={handleSubmit} className="space-y-3.5" noValidate>
            <div>
              <FieldLabel htmlFor={`${idPrefix}-title`}>Title</FieldLabel>
              <Input
                id={`${idPrefix}-title`}
                value={input.title}
                onChange={(event) => setField("title", event.target.value)}
                maxLength={MAX_EDIT_TITLE_LENGTH}
                autoFocus
                aria-invalid={Boolean(errors.title)}
                aria-describedby={errors.title ? `${idPrefix}-title-error` : undefined}
              />
              <FieldError id={`${idPrefix}-title-error`} message={errors.title} />
            </div>
            <div>
              <FieldLabel htmlFor={`${idPrefix}-next`}>Next step</FieldLabel>
              <Input
                id={`${idPrefix}-next`}
                value={input.nextAction}
                onChange={(event) => setField("nextAction", event.target.value)}
                maxLength={MAX_EDIT_NEXT_ACTION_LENGTH}
                aria-invalid={Boolean(errors.nextAction)}
                aria-describedby={errors.nextAction ? `${idPrefix}-next-error` : undefined}
              />
              <FieldError id={`${idPrefix}-next-error`} message={errors.nextAction} />
            </div>
            <div>
              <FieldLabel htmlFor={`${idPrefix}-category`}>Category</FieldLabel>
              <Select
                id={`${idPrefix}-category`}
                value={input.category}
                onChange={(event) => setField("category", event.target.value)}
                className="h-11 rounded-2xl py-0 text-sm"
                aria-invalid={Boolean(errors.category)}
                aria-describedby={errors.category ? `${idPrefix}-category-error` : undefined}
              >
                {CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </Select>
              <FieldError id={`${idPrefix}-category-error`} message={errors.category} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <FieldLabel htmlFor={`${idPrefix}-date`}>Due date</FieldLabel>
                <Input
                  id={`${idPrefix}-date`}
                  type="date"
                  value={input.dueDate}
                  onChange={(event) => setField("dueDate", event.target.value)}
                  className="h-11 rounded-2xl py-0 text-sm"
                  aria-invalid={Boolean(errors.dueDate)}
                  aria-describedby={errors.dueDate ? `${idPrefix}-date-error` : undefined}
                />
                <FieldError id={`${idPrefix}-date-error`} message={errors.dueDate} />
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor={`${idPrefix}-time`}>Due time</FieldLabel>
                <Input
                  id={`${idPrefix}-time`}
                  value={input.dueTime}
                  onChange={(event) => setField("dueTime", event.target.value)}
                  placeholder="e.g. 17:00"
                  autoComplete="off"
                  className="h-11 rounded-2xl py-0 text-sm"
                  aria-invalid={Boolean(errors.dueTime)}
                  aria-describedby={errors.dueTime ? `${idPrefix}-time-error` : undefined}
                />
                <FieldError id={`${idPrefix}-time-error`} message={errors.dueTime} />
              </div>
            </div>
            <QuickDateChips
              value={input.dueDate}
              onChange={(dateKey) => setField("dueDate", dateKey)}
              now={now}
            />
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <FieldLabel htmlFor={`${idPrefix}-amount`}>Amount ($)</FieldLabel>
                <Input
                  id={`${idPrefix}-amount`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={input.amount}
                  onChange={(event) => setField("amount", event.target.value)}
                  placeholder="Optional"
                  className="h-11 rounded-2xl py-0 text-sm"
                  aria-invalid={Boolean(errors.amount)}
                  aria-describedby={errors.amount ? `${idPrefix}-amount-error` : undefined}
                />
                <FieldError id={`${idPrefix}-amount-error`} message={errors.amount} />
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor={`${idPrefix}-effort`}>Effort (minutes)</FieldLabel>
                <Input
                  id={`${idPrefix}-effort`}
                  type="number"
                  inputMode="numeric"
                  min={MIN_EDIT_EFFORT_MINS}
                  max={MAX_EDIT_EFFORT_MINS}
                  step={1}
                  value={input.effortMins}
                  onChange={(event) => setField("effortMins", event.target.value)}
                  className="h-11 rounded-2xl py-0 text-sm"
                  aria-invalid={Boolean(errors.effortMins)}
                  aria-describedby={errors.effortMins ? `${idPrefix}-effort-error` : undefined}
                />
                <FieldError id={`${idPrefix}-effort-error`} message={errors.effortMins} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0">
                <FieldLabel htmlFor={`${idPrefix}-expiry`}>Expiry date</FieldLabel>
                <Input
                  id={`${idPrefix}-expiry`}
                  type="date"
                  value={input.expiryDate}
                  onChange={(event) => setField("expiryDate", event.target.value)}
                  className="h-11 rounded-2xl py-0 text-sm"
                  aria-invalid={Boolean(errors.expiryDate)}
                  aria-describedby={errors.expiryDate ? `${idPrefix}-expiry-error` : undefined}
                />
                <FieldError id={`${idPrefix}-expiry-error`} message={errors.expiryDate} />
              </div>
              <div className="min-w-0">
                <FieldLabel htmlFor={`${idPrefix}-repeat`}>Repeat</FieldLabel>
                <Select
                  id={`${idPrefix}-repeat`}
                  value={input.repeatCycle}
                  onChange={(event) => handleRepeatChange(event.target.value)}
                  className="h-11 rounded-2xl py-0 text-sm"
                  aria-invalid={Boolean(errors.repeatCycle)}
                  aria-describedby={errors.repeatCycle ? `${idPrefix}-repeat-error` : undefined}
                >
                  {REPEAT_CYCLES.map((cycle) => (
                    <option key={cycle} value={cycle}>
                      {REPEAT_LABELS[cycle]}
                    </option>
                  ))}
                </Select>
                <FieldError id={`${idPrefix}-repeat-error`} message={errors.repeatCycle} />
              </div>
            </div>
            {input.repeatCycle !== "none" && repeatPreview ? (
              <div className="rounded-2xl border border-line bg-canvas/35 p-3" aria-label="Repeat controls">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-faint">Repeat</p>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-bold",
                      repeatPreview.paused ? "bg-warn/15 text-warn" : "bg-accent/10 text-accent",
                    )}
                  >
                    {repeatPreview.paused ? "Paused" : "Active"}
                  </span>
                </div>
                <div className="mt-3">
                  <label htmlFor={`${idPrefix}-pause-until`} className="block text-xs font-bold text-ink">
                    Pause until
                  </label>
                  <Input
                    id={`${idPrefix}-pause-until`}
                    type="date"
                    min={todayKey}
                    value={input.repeatPausedUntil ?? ""}
                    onChange={(event) => handlePauseUntilChange(event.target.value)}
                    className="mt-1.5 h-11 w-full rounded-2xl py-0 text-sm"
                    aria-invalid={Boolean(pauseUntilError)}
                    aria-describedby={`${idPrefix}-pause-until-help${pauseUntilError ? ` ${idPrefix}-pause-until-error` : ""}`}
                  />
                  <p id={`${idPrefix}-pause-until-help`} className="mt-1.5 text-[11px] leading-relaxed text-faint">
                    Optional. Pick a date to pause through that day. Leave blank for no pause-until.
                  </p>
                  <FieldError id={`${idPrefix}-pause-until-error`} message={pauseUntilError} />
                </div>
                <p
                  className={cn("mt-2 text-xs font-semibold", pauseUntilError ? "text-danger" : "text-ink")}
                  aria-live="polite"
                >
                  {pauseUntilError
                    ? "Next date hidden until the pause date is fixed."
                    : repeatPreview.paused
                      ? repeatPreview.pausedUntil &&
                        fromDateInputValue(repeatPreview.pausedUntil) &&
                        repeatPreview.nextDateKey
                        ? `Paused until ${repeatDateLabel(repeatPreview.pausedUntil)} · Next date: ${repeatDateLabel(repeatPreview.nextDateKey)}`
                        : "Repeat paused. Completing this card will not make the next one."
                      : repeatPreview.nextDateKey
                        ? `Next date: ${repeatDateLabel(repeatPreview.nextDateKey)}`
                        : "Next date: after you finish this card."}
                </p>
                {repeatPreview.skipDateKey ? (
                  <p className="mt-1 text-[11px] leading-relaxed text-muted">
                    Skip next moves due date to {repeatDateLabel(repeatPreview.skipDateKey)}.
                  </p>
                ) : null}
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => togglePause(!input.repeatPaused)}
                    className="h-11 px-3.5 text-xs"
                  >
                    {input.repeatPaused ? "Resume repeat" : "Pause repeat"}
                  </Button>
                  <Button
                    type="button"
                    variant={input.skipNext ? "primary" : "ghost"}
                    size="sm"
                    disabled={Boolean(input.repeatPaused)}
                    aria-pressed={Boolean(input.skipNext)}
                    onClick={toggleSkip}
                    className="h-11 px-3.5 text-xs"
                  >
                    Skip next
                  </Button>
                </div>
                <p className="mt-2 text-[10px] leading-relaxed text-faint">
                  Pause, pause-until, and skip next are saved with Save changes.
                </p>
              </div>
            ) : null}
            <p className="text-[11px] leading-relaxed text-faint">
              Amount and expiry are optional. Leave the due date blank to clear it. Changing repeat moves an overdue
              due date, or fills a missing due date, with the next repeat date.
            </p>
            <div className="mt-2 rounded-2xl border border-danger/25 bg-danger/[0.04] p-3">
              <p className="text-xs font-bold text-ink">Delete this card</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                {food
                  ? "Removes this item and its stock from Pantry. Its item history stays. You can undo this for 24 hours."
                  : "Removes this card from this device. You can undo this for 24 hours."}
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDeleteOpen(true)}
                className="mt-2.5 h-11 px-3.5 text-xs text-danger hover:bg-danger/10"
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.9} />
                Delete card
              </Button>
            </div>
      </form>
      </Modal>
      <ConfirmDialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={`Delete ${item.title}?`}
        description={
          food
            ? `This removes “${item.title}” and its stock (${quantityLabel(item)}) from Pantry. Its item history stays. You can undo this for 24 hours.`
            : `This removes “${item.title}” from this device. You can undo this for 24 hours.`
        }
        confirmLabel={food ? "Delete item" : "Delete card"}
        onConfirm={handleDeleteConfirm}
      />
    </>
  );
}
