import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AddPantryDialog,
  DeletePantryItemDialog,
  EditRestockDialog,
  validateRestockEditInput,
} from "../components/pantry-dialogs";
import type { RestockPurchase } from "../lib/pantry";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);

const ITEM: Item = {
  id: "milk",
  title: "Milk",
  category: "Food",
  nextAction: "Use it.",
  dueAt: null,
  expiresAt: null,
  amount: null,
  effortMins: 5,
  locationHint: "Fridge",
  repeatCycle: "none",
  quantity: 1,
  status: "open",
  source: "manual",
  confidence: 1,
  createdAt: NOW.toISOString(),
  completedAt: null,
  snoozedUntil: null,
  unit: "L",
  lowStockThreshold: 1,
};

const PURCHASE: RestockPurchase = {
  id: "buy-milk",
  itemId: "milk",
  title: "Milk",
  quantity: 2,
  unit: "L",
  newExpiry: "2027-01-05",
  stockAtPurchase: 1,
  createdAt: NOW.toISOString(),
};

describe("Pantry dialogs module", () => {
  it("validates restock edit amount and expiry inputs", () => {
    expect(validateRestockEditInput("2.5", "2026-12-23", "2026-12-23")).toEqual({
      ok: true,
      quantity: 2.5,
      expiry: "2026-12-23",
    });
    expect(validateRestockEditInput("0", "2027-01-05", "2026-12-23")).toEqual({
      ok: false,
      error: "Amount must be more than 0 and at most 999.",
    });
    expect(validateRestockEditInput("1000", "2027-01-05", "2026-12-23")).toEqual({
      ok: false,
      error: "Amount must be more than 0 and at most 999.",
    });
    expect(validateRestockEditInput("abc", "2027-01-05", "2026-12-23")).toEqual({
      ok: false,
      error: "Amount must be more than 0 and at most 999.",
    });
    expect(validateRestockEditInput("2", "2026-12-22", "2026-12-23")).toEqual({
      ok: false,
      error: "Pick today or a later date.",
    });
    expect(validateRestockEditInput("2", "not-a-date", "2026-12-23")).toEqual({
      ok: false,
      error: "Pick today or a later date.",
    });
  });

  it("renders the delete confirmation dialog", () => {
    const html = renderToStaticMarkup(
      React.createElement(DeletePantryItemDialog, {
        item: ITEM,
        onClose: () => undefined,
        onConfirm: () => undefined,
      }),
    );
    expect(html).toContain("Delete Milk?");
    expect(html).toContain("1 L");
    expect(html).toContain("Delete item");
    expect(html).toContain("Cancel");
  });

  it("renders the edit restock dialog with its fields and actions", () => {
    const html = renderToStaticMarkup(
      React.createElement(EditRestockDialog, {
        purchase: PURCHASE,
        today: "2026-12-23",
        onClose: () => undefined,
        onSave: () => true,
      }),
    );
    expect(html).toContain("Edit restock row");
    expect(html).toContain("Amount to add (L)");
    expect(html).toContain("New expiry date");
    expect(html).toContain("Save row");
    expect(html).toContain("2027-01-05");
  });

  it("renders the add pantry item dialog with its fields and actions", () => {
    const html = renderToStaticMarkup(
      React.createElement(AddPantryDialog, {
        open: true,
        onClose: () => undefined,
        onSubmit: () => undefined,
      }),
    );
    expect(html).toContain("Add a pantry item");
    expect(html).toContain("Item name");
    expect(html).toContain("Quantity");
    expect(html).toContain("Add to pantry");
    expect(html).toContain("Cancel");
  });
});
