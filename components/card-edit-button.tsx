"use client";

import * as React from "react";
import { Pencil } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { FieldLabel, Input, Select } from "@/components/ui/input";
import {
  MAX_EDIT_NEXT_ACTION_LENGTH,
  MAX_EDIT_TITLE_LENGTH,
  cardEditInputFromItem,
  type CardEditErrors,
  type CardEditInput,
} from "@/lib/card-edit";
import { CATEGORIES, type Item } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Edit button and sheet shared by card surfaces. */
export function CardEditButton({ item, className }: { item: Item; className?: string }) {
  const { updateItem, restoreItem } = useApp();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [input, setInput] = React.useState<CardEditInput>(() => cardEditInputFromItem(item));
  const [errors, setErrors] = React.useState<CardEditErrors>({});
  const idPrefix = `card-edit-${React.useId().replace(/:/g, "")}`;
  const formId = `${idPrefix}-form`;

  const openSheet = () => {
    setInput(cardEditInputFromItem(item));
    setErrors({});
    setOpen(true);
  };

  const closeSheet = () => setOpen(false);

  const setField = <K extends keyof CardEditInput>(key: K, value: CardEditInput[K]) => {
    setInput((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const result = updateItem(item.id, input);
    if (!result) {
      setErrors({ title: "This card is no longer on your stack." });
      return;
    }
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    const saved = result.item;
    setOpen(false);
    toast({
      title: "Card saved",
      description: `“${saved.title}” is updated.`,
      tone: "success",
      action: {
        label: "Undo",
        onClick: () => {
          restoreItem(result.previous);
          toast({
            title: "Edit undone",
            description: `“${saved.title}” is back as it was.`,
            tone: "default",
          });
        },
      },
    });
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={openSheet}
        aria-label={`Edit ${item.title}`}
        title="Edit card"
        className={cn("h-11 w-11 shrink-0 px-0", className)}
      >
        <Pencil className="h-4 w-4" strokeWidth={1.9} />
      </Button>
      {open ? (
        <Modal
        open={open}
        onClose={closeSheet}
        title="Edit card"
        description="Change the details on this card. The stack updates right away."
        footer={
          <>
            <Button variant="ghost" onClick={closeSheet}>
              Cancel
            </Button>
            <Button type="submit" form={formId} variant="primary">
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
            {errors.title ? (
              <p id={`${idPrefix}-title-error`} role="alert" className="mt-1.5 text-xs text-danger">
                {errors.title}
              </p>
            ) : null}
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
            {errors.nextAction ? (
              <p id={`${idPrefix}-next-error`} role="alert" className="mt-1.5 text-xs text-danger">
                {errors.nextAction}
              </p>
            ) : null}
          </div>
          <div>
            <FieldLabel htmlFor={`${idPrefix}-category`}>Category</FieldLabel>
            <Select
              id={`${idPrefix}-category`}
              value={input.category}
              onChange={(event) => setField("category", event.target.value)}
              className="h-11 rounded-2xl py-0 text-sm"
              aria-invalid={Boolean(errors.category)}
            >
              {CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </Select>
            {errors.category ? (
              <p role="alert" className="mt-1.5 text-xs text-danger">
                {errors.category}
              </p>
            ) : null}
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
              />
              {errors.dueDate ? (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {errors.dueDate}
                </p>
              ) : null}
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
              />
              {errors.dueTime ? (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {errors.dueTime}
                </p>
              ) : null}
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-faint">
            Leave the date blank to clear the due date and time. Due time accepts 24-hour time or a time like 5:00 PM.
          </p>
        </form>
        </Modal>
      ) : null}
    </>
  );
}
