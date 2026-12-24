"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { FieldLabel, Input } from "@/components/ui/input";
import { quantityLabel, type RestockPurchase } from "@/lib/pantry";
import {
  addDays,
  formatShortDate,
  fromDateInputValue,
  toDateInputValue,
} from "@/lib/dates";
import type { Item, ItemDraft } from "@/lib/types";

export type RestockEditValidation =
  | { ok: true; quantity: number; expiry: string }
  | { ok: false; error: string };

/** Validates the edit form using the same rules as the edit action. */
export function validateRestockEditInput(
  quantity: string,
  expiry: string,
  today: string,
): RestockEditValidation {
  const parsedQuantity = Number(quantity);
  if (!Number.isFinite(parsedQuantity) || parsedQuantity <= 0 || parsedQuantity > 999) {
    return { ok: false, error: "Amount must be more than 0 and at most 999." };
  }
  const parsedExpiry = fromDateInputValue(expiry);
  if (!parsedExpiry || expiry < today) {
    return { ok: false, error: "Pick today or a later date." };
  }
  return { ok: true, quantity: Math.round(parsedQuantity * 100) / 100, expiry };
}

export function DeletePantryItemDialog({
  item,
  onClose,
  onConfirm,
}: {
  item: Item;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title={`Delete ${item.title}?`}
      description={`This removes “${item.title}” and its stock (${quantityLabel(item)}) from Pantry. Its item history stays.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            Delete item
          </Button>
        </>
      }
    />
  );
}

export function EditRestockDialog({
  purchase,
  today,
  onClose,
  onSave,
}: {
  purchase: RestockPurchase;
  today: string;
  onClose: () => void;
  onSave: (quantity: number, newExpiry: string) => boolean;
}) {
  const [quantity, setQuantity] = React.useState(String(purchase.quantity));
  const [expiry, setExpiry] = React.useState(purchase.newExpiry);
  const [error, setError] = React.useState<string | null>(null);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const checked = validateRestockEditInput(quantity, expiry, today);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    if (!onSave(checked.quantity, checked.expiry)) {
      setError("This Restock row could not be saved. Check it and try again.");
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit restock row"
      description={`Change how much of “${purchase.title}” to add to stock or pick a new expiry date before you complete it.`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="edit-restock-form" variant="primary">
            Save row
          </Button>
        </>
      }
    >
      <form id="edit-restock-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <FieldLabel htmlFor="restock-row-qty">
            Amount to add{purchase.unit ? ` (${purchase.unit})` : ""}
          </FieldLabel>
          <Input
            id="restock-row-qty"
            type="number"
            inputMode="decimal"
            min={0.01}
            max={999}
            step="0.01"
            value={quantity}
            onChange={(event) => {
              setQuantity(event.target.value);
              setError(null);
            }}
            autoFocus
          />
        </div>
        <div>
          <FieldLabel htmlFor="restock-row-expiry">New expiry date</FieldLabel>
          <Input
            id="restock-row-expiry"
            type="date"
            min={today}
            value={expiry}
            onChange={(event) => {
              setExpiry(event.target.value);
              setError(null);
            }}
          />
        </div>
        {error ? (
          <p
            role="alert"
            className="rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs font-semibold text-danger"
          >
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}

export function AddPantryDialog({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (draft: ItemDraft) => void;
}) {
  const [title, setTitle] = React.useState("");
  const [quantity, setQuantity] = React.useState("1");
  const [unit, setUnit] = React.useState("");
  const [expiry, setExpiry] = React.useState("");
  const [threshold, setThreshold] = React.useState("1");
  const [value, setValue] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const reset = () => {
    setTitle("");
    setQuantity("1");
    setUnit("");
    setExpiry("");
    setThreshold("1");
    setValue("");
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.replace(/\s+/g, " ").trim();
    if (!cleanTitle) {
      setError("Give this item a name.");
      return;
    }
    const parsedQty = Number(quantity);
    const parsedThreshold = Number(threshold);
    const parsedValue = value.trim() === "" ? null : Number(value);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      setError("Quantity must be zero or more.");
      return;
    }
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
      setError("Low stock level must be zero or more.");
      return;
    }
    if (parsedValue !== null && (!Number.isFinite(parsedValue) || parsedValue < 0)) {
      setError("Estimated value must be a positive number or left blank.");
      return;
    }
    const expiryDate = expiry ? fromDateInputValue(expiry) : null;
    const cleanUnit = unit.trim() ? unit.trim().slice(0, 24) : null;
    const nextAction = expiryDate
      ? `Use ${cleanTitle.toLowerCase()} before ${formatShortDate(expiryDate)}`
      : `Add ${cleanTitle.toLowerCase()} to a meal this week`;
    const draft: ItemDraft = {
      title: cleanTitle.slice(0, 80),
      category: "Food",
      nextAction,
      dueAt: null,
      expiresAt: expiryDate ? expiryDate.toISOString() : null,
      amount: parsedValue,
      effortMins: 10,
      locationHint: "Pantry",
      repeatCycle: "none",
      quantity: Math.min(999, parsedQty),
      confidence: 1,
      unit: cleanUnit,
      lowStockThreshold: Math.min(99, parsedThreshold),
      estimatedValue: parsedValue,
    };
    reset();
    onSubmit(draft);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title="Add a pantry item"
      description="Keep it simple. An expiry date and a low-stock level are enough to make the pantry useful."
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="add-pantry-form" variant="primary">
            <Plus className="h-4 w-4" strokeWidth={2.3} />
            Add to pantry
          </Button>
        </>
      }
    >
      <form id="add-pantry-form" onSubmit={handleSubmit} className="space-y-3.5">
        <div>
          <FieldLabel htmlFor="pantry-name">Item name</FieldLabel>
          <Input
            id="pantry-name"
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              setError(null);
            }}
            placeholder="e.g. Greek yogurt"
            maxLength={80}
            autoFocus
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor="pantry-qty">Quantity</FieldLabel>
            <Input
              id="pantry-qty"
              type="number"
              inputMode="decimal"
              min={0}
              max={999}
              step="0.1"
              value={quantity}
              onChange={(event) => {
                setQuantity(event.target.value);
                setError(null);
              }}
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="pantry-unit">Unit (optional)</FieldLabel>
            <Input
              id="pantry-unit"
              value={unit}
              onChange={(event) => setUnit(event.target.value)}
              placeholder="L, pack, eggs"
              maxLength={24}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <FieldLabel htmlFor="pantry-expiry">Expires (optional)</FieldLabel>
            <Input
              id="pantry-expiry"
              type="date"
              value={expiry}
              min={toDateInputValue(addDays(new Date(), -365))}
              onChange={(event) => setExpiry(event.target.value)}
            />
          </div>
          <div className="min-w-0">
            <FieldLabel htmlFor="pantry-low">Low stock at</FieldLabel>
            <Input
              id="pantry-low"
              type="number"
              inputMode="numeric"
              min={0}
              max={99}
              step="1"
              value={threshold}
              onChange={(event) => {
                setThreshold(event.target.value);
                setError(null);
              }}
            />
          </div>
        </div>
        <div>
          <FieldLabel htmlFor="pantry-value">Estimated value in USD (optional)</FieldLabel>
          <Input
            id="pantry-value"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            placeholder="e.g. 4.50"
          />
          <p className="mt-1.5 text-[11px] leading-relaxed text-faint">
            Used to estimate money saved when you use this item before it expires.
          </p>
        </div>
        {error ? (
          <p
            role="alert"
            className="rounded-xl border border-danger/25 bg-danger/10 px-3 py-2 text-xs font-semibold text-danger"
          >
            {error}
          </p>
        ) : null}
      </form>
    </Modal>
  );
}
