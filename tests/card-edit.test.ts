import { describe, expect, it } from "vitest";
import {
  applyCardEdit,
  cardEditInputFromItem,
  undoCardEdit,
  validateCardEditInput,
  type CardEditInput,
  type CardEditOutcome,
} from "../lib/card-edit";
import { fromDateInputValue, toDateInputValue } from "../lib/dates";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 20, 9, 0, 0);

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: "card-1",
    title: "Call the landlord",
    category: "People",
    nextAction: "Ask when the radiator will be fixed.",
    dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
    dueTime: "17:00",
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    ...overrides,
  };
}

function inputFor(item: Item, patch: Partial<CardEditInput> = {}): CardEditInput {
  return { ...cardEditInputFromItem(item), ...patch };
}

function expectEdited(outcome: CardEditOutcome) {
  if (!outcome.ok) throw new Error(`Expected a valid edit, got errors: ${JSON.stringify(outcome.errors)}`);
  return outcome;
}

describe("saved card edits", () => {
  it("updates the title and cleans extra spaces", () => {
    const item = makeItem();
    const outcome = expectEdited(applyCardEdit(item, inputFor(item, { title: "  Call   the landlord  " })));
    expect(outcome.item.title).toBe("Call the landlord");
    expect(outcome.previous).toEqual(item);
    expect(outcome.item.nextAction).toBe(item.nextAction);
  });

  it("updates the next step", () => {
    const item = makeItem();
    const outcome = expectEdited(
      applyCardEdit(item, inputFor(item, { nextAction: "  Send the signed  form back. " })),
    );
    expect(outcome.item.nextAction).toBe("Send the signed form back.");
    expect(outcome.item.title).toBe(item.title);
  });

  it("updates the category", () => {
    const item = makeItem();
    const outcome = expectEdited(applyCardEdit(item, inputFor(item, { category: "Home" })));
    expect(outcome.item.category).toBe("Home");
    expect(outcome.item.title).toBe(item.title);
  });

  it("updates the due date and keeps the due time", () => {
    const item = makeItem();
    const outcome = expectEdited(applyCardEdit(item, inputFor(item, { dueDate: "2027-01-05" })));
    expect(outcome.item.dueAt).not.toBeNull();
    expect(toDateInputValue(new Date(outcome.item.dueAt ?? ""))).toBe("2027-01-05");
    expect(outcome.item.dueTime).toBe("17:00");
  });

  it("updates and normalizes the due time", () => {
    const item = makeItem();
    const evening = expectEdited(applyCardEdit(item, inputFor(item, { dueTime: "5:30 pm" })));
    expect(evening.item.dueTime).toBe("17:30");
    const cleared = expectEdited(applyCardEdit(item, inputFor(item, { dueTime: "" })));
    expect(cleared.item.dueTime).toBeNull();
  });

  it("clears the due time when the due date is cleared", () => {
    const item = makeItem();
    const outcome = expectEdited(applyCardEdit(item, inputFor(item, { dueDate: "", dueTime: "17:00" })));
    expect(outcome.item.dueAt).toBeNull();
    expect(outcome.item.dueTime).toBeNull();
  });

  it("rejects a bad due time and leaves the card unchanged", () => {
    const item = makeItem();
    for (const bad of ["25:00", "13pm", "half past five"]) {
      const outcome = applyCardEdit(item, inputFor(item, { dueTime: bad }));
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.errors.dueTime).toContain("valid time");
    }
    const badDate = applyCardEdit(item, inputFor(item, { dueDate: "2026-02-31" }));
    expect(badDate.ok).toBe(false);
    if (!badDate.ok) expect(badDate.errors.dueDate).toContain("valid due date");
    expect(item.dueTime).toBe("17:00");
  });

  it("validates the title, next step, category, and due date", () => {
    const errors = validateCardEditInput({
      title: "   ",
      nextAction: "",
      category: "Unknown",
      dueDate: "2026-02-31",
      dueTime: "",
    });
    expect(errors.title).toContain("Add a title");
    expect(errors.nextAction).toContain("next small step");
    expect(errors.category).toContain("category");
    expect(errors.dueDate).toContain("valid due date");
    const tooLong = validateCardEditInput({
      title: "x".repeat(201),
      nextAction: "y".repeat(301),
      category: "Home",
      dueDate: "",
      dueTime: "",
    });
    expect(tooLong.title).toContain("200");
    expect(tooLong.nextAction).toContain("300");
  });

  it("undoes the last edit and restores the earlier card", () => {
    const original = makeItem();
    const first = expectEdited(applyCardEdit(original, inputFor(original, { title: "Call the landlord today" })));
    const second = expectEdited(
      applyCardEdit(first.item, inputFor(first.item, { title: "Pay the landlord", category: "Money" })),
    );
    const undoneSecond = undoCardEdit(second.item, second.previous);
    expect(undoneSecond).toEqual(first.item);
    expect(undoneSecond.title).toBe("Call the landlord today");
    const undoneFirst = undoCardEdit(undoneSecond, first.previous);
    expect(undoneFirst).toEqual(original);
    expect(undoCardEdit(second.item, makeItem({ id: "other-card" }))).toEqual(second.item);
  });

  it("keeps completion, snooze, and quantity changes made after an edit when undoing", () => {
    const original = makeItem({ quantity: 1, snoozedUntil: null });
    const first = expectEdited(applyCardEdit(original, inputFor(original, { title: "Edited title" })));
    const done: Item = {
      ...first.item,
      status: "done",
      completedAt: NOW.toISOString(),
      quantity: 1,
    };
    const undoneDone = undoCardEdit(done, first.previous);
    expect(undoneDone.title).toBe(original.title);
    expect(undoneDone.status).toBe("done");
    expect(undoneDone.completedAt).toBe(done.completedAt);

    const snoozed: Item = {
      ...first.item,
      status: "snoozed",
      snoozedUntil: "2026-12-25T13:00:00.000Z",
      quantity: 2,
      lowStockThreshold: 1,
    };
    const undoneSnoozed = undoCardEdit(snoozed, first.previous);
    expect(undoneSnoozed.title).toBe(original.title);
    expect(undoneSnoozed.status).toBe("snoozed");
    expect(undoneSnoozed.snoozedUntil).toBe("2026-12-25T13:00:00.000Z");
    expect(undoneSnoozed.quantity).toBe(2);
    expect(undoneSnoozed.lowStockThreshold).toBe(1);
  });
});
