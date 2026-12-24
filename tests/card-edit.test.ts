import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppProvider } from "@/components/app-provider";
import { CardEditDialog } from "@/components/card-edit-button";
import { ToastProvider } from "@/components/ui/toast";
import {
  applyCardEdit,
  cardEditInputFromItem,
  pauseUntilInputError,
  previewCardRepeat,
  undoCardEdit,
  validateCardEditInput,
  type CardEditInput,
  type CardEditOutcome,
} from "../lib/card-edit";
import { fromDateInputValue, toDateInputValue } from "../lib/dates";
import { nextRepeatDates, shouldSpawnRepeat } from "../lib/repeat";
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

  it("validates every edit field", () => {
    const errors = validateCardEditInput({
      title: "   ",
      nextAction: "",
      category: "Unknown",
      dueDate: "2026-02-31",
      dueTime: "",
      amount: "-5",
      effortMins: "0",
      expiryDate: "2026-02-31",
      repeatCycle: "hourly",
    });
    expect(errors.title).toContain("Add a title");
    expect(errors.nextAction).toContain("next small step");
    expect(errors.category).toContain("category");
    expect(errors.dueDate).toContain("valid due date");
    expect(errors.amount).toContain("amount of 0 or more");
    expect(errors.effortMins).toContain("whole minutes");
    expect(errors.expiryDate).toContain("valid expiry date");
    expect(errors.repeatCycle).toContain("repeat cycle");
    const tooLong = validateCardEditInput({
      title: "x".repeat(201),
      nextAction: "y".repeat(301),
      category: "Home",
      dueDate: "",
      dueTime: "",
      amount: "",
      effortMins: "10",
      expiryDate: "",
      repeatCycle: "none",
    });
    expect(tooLong.title).toContain("200");
    expect(tooLong.nextAction).toContain("300");
  });

  it("updates the amount, rounds to cents, and clears it when blank", () => {
    const item = makeItem();
    const set = expectEdited(applyCardEdit(item, inputFor(item, { amount: "12.346" }), NOW));
    expect(set.item.amount).toBe(12.35);
    const zero = expectEdited(applyCardEdit(item, inputFor(item, { amount: "0" }), NOW));
    expect(zero.item.amount).toBe(0);
    const cleared = expectEdited(applyCardEdit(item, inputFor(item, { amount: "   " }), NOW));
    expect(cleared.item.amount).toBeNull();
  });

  it("rejects a bad amount and leaves the card unchanged", () => {
    const item = makeItem({ amount: 42 });
    for (const bad of ["-1", "-0.01", "abc", "10abc", "1e999", "NaN"]) {
      const outcome = applyCardEdit(item, inputFor(item, { amount: bad }), NOW);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.errors.amount).toContain("amount of 0 or more");
    }
    expect(item.amount).toBe(42);
  });

  it("updates the effort and rejects values outside whole minutes 1 to 720", () => {
    const item = makeItem({ effortMins: 5 });
    const set = expectEdited(applyCardEdit(item, inputFor(item, { effortMins: "35" }), NOW));
    expect(set.item.effortMins).toBe(35);
    for (const bad of ["", "0", "-5", "721", "2.5", "abc"]) {
      const outcome = applyCardEdit(item, inputFor(item, { effortMins: bad }), NOW);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.errors.effortMins).toContain("whole minutes");
    }
    expect(item.effortMins).toBe(5);
  });

  it("updates and clears the expiry date", () => {
    const item = makeItem({ expiresAt: fromDateInputValue("2026-12-30")?.toISOString() ?? null });
    const set = expectEdited(applyCardEdit(item, inputFor(item, { expiryDate: "2027-01-15" }), NOW));
    expect(toDateInputValue(new Date(set.item.expiresAt ?? ""))).toBe("2027-01-15");
    expect(set.item.dueAt).toBe(item.dueAt);
    const cleared = expectEdited(applyCardEdit(item, inputFor(item, { expiryDate: "" }), NOW));
    expect(cleared.item.expiresAt).toBeNull();
  });

  it("rejects a bad expiry date and leaves the card unchanged", () => {
    const item = makeItem({ expiresAt: fromDateInputValue("2026-12-30")?.toISOString() ?? null });
    for (const bad of ["2026-02-31", "2026-13-01", "tomorrow"]) {
      const outcome = applyCardEdit(item, inputFor(item, { expiryDate: bad }), NOW);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.errors.expiryDate).toContain("valid expiry date");
    }
    expect(item.expiresAt).toBe(fromDateInputValue("2026-12-30")?.toISOString());
  });

  it("updates the repeat cycle and keeps a future due date", () => {
    const item = makeItem({ dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null });
    const monthly = expectEdited(applyCardEdit(item, inputFor(item, { repeatCycle: "monthly" }), NOW));
    expect(monthly.item.repeatCycle).toBe("monthly");
    expect(toDateInputValue(new Date(monthly.item.dueAt ?? ""))).toBe("2026-12-24");
    expect(monthly.item.dueTime).toBe("17:00");
    const none = expectEdited(applyCardEdit(monthly.item, inputFor(monthly.item, { repeatCycle: "none" }), NOW));
    expect(none.item.repeatCycle).toBe("none");
    expect(toDateInputValue(new Date(none.item.dueAt ?? ""))).toBe("2026-12-24");
    const bad = applyCardEdit(item, inputFor(item, { repeatCycle: "hourly" }), NOW);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.errors.repeatCycle).toContain("repeat cycle");
  });

  it("rolls an overdue due date forward to the next repeat when the repeat changes", () => {
    const item = makeItem({ dueAt: fromDateInputValue("2026-12-15")?.toISOString() ?? null });
    const weekly = expectEdited(applyCardEdit(item, inputFor(item, { repeatCycle: "weekly" }), NOW));
    expect(weekly.item.repeatCycle).toBe("weekly");
    expect(toDateInputValue(new Date(weekly.item.dueAt ?? ""))).toBe("2026-12-22");
    expect(weekly.item.dueTime).toBe("17:00");
    const monthly = expectEdited(applyCardEdit(item, inputFor(item, { repeatCycle: "monthly" }), NOW));
    expect(toDateInputValue(new Date(monthly.item.dueAt ?? ""))).toBe("2027-01-15");
  });

  it("fills a missing due date with the next repeat when the repeat changes", () => {
    const item = makeItem({ dueAt: null, dueTime: null, expiresAt: null });
    const monthly = expectEdited(applyCardEdit(item, inputFor(item, { repeatCycle: "monthly" }), NOW));
    expect(toDateInputValue(new Date(monthly.item.dueAt ?? ""))).toBe("2027-01-20");
    const expiringOnly = makeItem({
      dueAt: null,
      dueTime: null,
      expiresAt: fromDateInputValue("2026-12-30")?.toISOString() ?? null,
    });
    const weekly = expectEdited(applyCardEdit(expiringOnly, inputFor(expiringOnly, { repeatCycle: "weekly" }), NOW));
    expect(weekly.item.dueAt).toBeNull();
    expect(toDateInputValue(new Date(weekly.item.expiresAt ?? ""))).toBe("2026-12-30");
  });

  it("undoes only the edited fields, including the new fields", () => {
    const original = makeItem({
      amount: 12,
      effortMins: 20,
      expiresAt: fromDateInputValue("2026-12-30")?.toISOString() ?? null,
      repeatCycle: "monthly",
    });
    const edited = expectEdited(
      applyCardEdit(
        original,
        inputFor(original, {
          dueDate: "2027-01-05",
          amount: "18.75",
          effortMins: "45",
          expiryDate: "2027-01-15",
          repeatCycle: "weekly",
        }),
        NOW,
      ),
    );
    expect(edited.item.amount).toBe(18.75);
    expect(edited.item.effortMins).toBe(45);
    expect(toDateInputValue(new Date(edited.item.expiresAt ?? ""))).toBe("2027-01-15");
    expect(edited.item.repeatCycle).toBe("weekly");
    expect(toDateInputValue(new Date(edited.item.dueAt ?? ""))).toBe("2027-01-05");

    const current: Item = {
      ...edited.item,
      status: "snoozed",
      snoozedUntil: "2026-12-21T13:00:00.000Z",
      quantity: 3,
      lowStockThreshold: 1,
      estimatedValue: 9,
      locationHint: "Hallway closet",
    };
    const undone = undoCardEdit(current, edited.previous);
    expect(undone.title).toBe(original.title);
    expect(undone.nextAction).toBe(original.nextAction);
    expect(undone.category).toBe(original.category);
    expect(undone.dueAt).toBe(original.dueAt);
    expect(undone.dueTime).toBe(original.dueTime);
    expect(undone.amount).toBe(original.amount);
    expect(undone.effortMins).toBe(original.effortMins);
    expect(undone.expiresAt).toBe(original.expiresAt);
    expect(undone.repeatCycle).toBe(original.repeatCycle);
    expect(undone.status).toBe("snoozed");
    expect(undone.snoozedUntil).toBe(current.snoozedUntil);
    expect(undone.quantity).toBe(3);
    expect(undone.lowStockThreshold).toBe(1);
    expect(undone.estimatedValue).toBe(9);
    expect(undone.locationHint).toBe("Hallway closet");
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

  it("pauses and resumes a repeating card without moving its due date", () => {
    const item = makeItem({
      repeatCycle: "weekly",
      dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
    });
    expect(shouldSpawnRepeat(item)).toBe(true);

    const paused = expectEdited(applyCardEdit(item, inputFor(item, { repeatPaused: true }), NOW));
    expect(paused.item.repeatPaused).toBe(true);
    expect(paused.item.repeatPausedBy).toBe("you");
    expect(paused.item.dueAt).toBe(item.dueAt);
    expect(paused.item.repeatCycle).toBe("weekly");
    expect(shouldSpawnRepeat(paused.item)).toBe(false);
    const pausedPreview = previewCardRepeat(item, inputFor(item, { repeatPaused: true }), NOW);
    expect(pausedPreview).toMatchObject({ paused: true, nextDateKey: null, dueDateKey: "2026-12-24" });

    const resumed = expectEdited(
      applyCardEdit(paused.item, inputFor(paused.item, { repeatPaused: false }), NOW),
    );
    expect(resumed.item.repeatPaused).toBe(false);
    expect(resumed.item.repeatPausedBy).toBeUndefined();
    expect(resumed.item.dueAt).toBe(item.dueAt);
    expect(shouldSpawnRepeat(resumed.item)).toBe(true);
    const resumedPreview = previewCardRepeat(paused.item, inputFor(paused.item, { repeatPaused: false }), NOW);
    expect(resumedPreview).toMatchObject({ paused: false, nextDateKey: "2026-12-31" });

    const cleared = expectEdited(
      applyCardEdit(paused.item, inputFor(paused.item, { repeatCycle: "none", repeatPaused: true }), NOW),
    );
    expect(cleared.item.repeatCycle).toBe("none");
    expect(cleared.item.repeatPaused).toBe(false);
    expect(shouldSpawnRepeat(cleared.item)).toBe(false);
    expect(previewCardRepeat(paused.item, inputFor(paused.item, { repeatCycle: "none" }), NOW)).toBeNull();
  });

  it("skips the next repeat and keeps the saved due date on the skip target", () => {
    const item = makeItem({
      repeatCycle: "weekly",
      dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
      dueTime: "17:00",
    });
    const skipped = expectEdited(applyCardEdit(item, inputFor(item, { skipNext: true }), NOW));
    expect(toDateInputValue(new Date(skipped.item.dueAt ?? ""))).toBe("2026-12-31");
    expect(skipped.item.dueTime).toBe("17:00");
    expect(skipped.item.repeatCycle).toBe("weekly");
    expect(skipped.item.repeatPaused).toBe(false);

    const preview = previewCardRepeat(item, inputFor(item, { skipNext: true }), NOW);
    expect(preview).toMatchObject({
      paused: false,
      dueDateKey: "2026-12-31",
      skipDateKey: "2026-12-31",
      nextDateKey: "2027-01-07",
    });

    // On the due day itself, skip moves the card to the next weekly date.
    const dueDay = new Date(2026, 11, 24, 9, 0, 0);
    const skippedOnDueDay = expectEdited(applyCardEdit(item, inputFor(item, { skipNext: true }), dueDay));
    expect(toDateInputValue(new Date(skippedOnDueDay.item.dueAt ?? ""))).toBe("2026-12-31");
    const dueDayPreview = previewCardRepeat(item, inputFor(item, { skipNext: true }), dueDay);
    expect(dueDayPreview?.skipDateKey).toBe("2026-12-31");
    expect(dueDayPreview?.nextDateKey).toBe("2027-01-07");

    // A skip on a paused card is ignored.
    const pausedSkip = expectEdited(
      applyCardEdit(item, inputFor(item, { repeatPaused: true, skipNext: true }), NOW),
    );
    expect(pausedSkip.item.dueAt).toBe(item.dueAt);
    expect(pausedSkip.item.repeatPaused).toBe(true);

    // An expiry-only repeating card skips its expiry date.
    const expiring = makeItem({
      dueAt: null,
      dueTime: null,
      expiresAt: fromDateInputValue("2026-12-26")?.toISOString() ?? null,
      repeatCycle: "weekly",
    });
    const skippedExpiry = expectEdited(applyCardEdit(expiring, inputFor(expiring, { skipNext: true }), NOW));
    expect(skippedExpiry.item.dueAt).toBeNull();
    expect(toDateInputValue(new Date(skippedExpiry.item.expiresAt ?? ""))).toBe("2027-01-02");
    expect(previewCardRepeat(expiring, inputFor(expiring, { skipNext: true }), NOW)?.skipDateKey).toBe(
      "2027-01-02",
    );
  });

  it("previews the next repeat date before saving", () => {
    const item = makeItem({
      repeatCycle: "weekly",
      dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
    });
    const normal = previewCardRepeat(item, inputFor(item), NOW);
    expect(normal).toEqual({
      cycle: "weekly",
      paused: false,
      dueDateKey: "2026-12-24",
      expiryDateKey: null,
      skipDateKey: null,
      nextDateKey: "2026-12-31",
      pausedUntil: null,
    });

    const changedCycle = previewCardRepeat(item, inputFor(item, { repeatCycle: "monthly" }), NOW);
    expect(changedCycle?.nextDateKey).toBe("2027-01-24");

    // Changing an overdue card to repeat rolls its due date before the preview.
    const overdue = makeItem({
      dueAt: fromDateInputValue("2026-12-15")?.toISOString() ?? null,
      repeatCycle: "none",
    });
    const overduePreview = previewCardRepeat(overdue, inputFor(overdue, { repeatCycle: "weekly" }), NOW);
    expect(overduePreview).toMatchObject({ dueDateKey: "2026-12-22", nextDateKey: "2026-12-29" });
    const applied = expectEdited(applyCardEdit(overdue, inputFor(overdue, { repeatCycle: "weekly" }), NOW));
    expect(toDateInputValue(new Date(applied.item.dueAt ?? ""))).toBe(overduePreview?.dueDateKey);

    // An overdue expiry-only repeat previews the same date the next occurrence will save.
    const thursdayNow = new Date(2026, 11, 24, 9, 0, 0);
    const overdueExpiry = makeItem({
      dueAt: null,
      dueTime: null,
      expiresAt: fromDateInputValue("2026-12-11")?.toISOString() ?? null,
      repeatCycle: "weekly",
    });
    const expiryPreview = previewCardRepeat(overdueExpiry, inputFor(overdueExpiry), thursdayNow);
    const spawned = nextRepeatDates(overdueExpiry, thursdayNow);
    expect(expiryPreview?.nextDateKey).toBe("2026-12-31");
    expect(spawned?.expiresAt).not.toBeNull();
    expect(toDateInputValue(new Date(spawned?.expiresAt ?? ""))).toBe(expiryPreview?.nextDateKey);

    const overdueSkipPreview = previewCardRepeat(
      overdue,
      inputFor(overdue, { repeatCycle: "weekly", skipNext: true }),
      NOW,
    );
    expect(overdueSkipPreview).toMatchObject({
      dueDateKey: "2026-12-29",
      skipDateKey: "2026-12-29",
      nextDateKey: "2027-01-05",
    });
    const appliedSkip = expectEdited(
      applyCardEdit(overdue, inputFor(overdue, { repeatCycle: "weekly", skipNext: true }), NOW),
    );
    expect(toDateInputValue(new Date(appliedSkip.item.dueAt ?? ""))).toBe(overdueSkipPreview?.skipDateKey);
  });

  it("undoes pause and skip changes with the other edited fields", () => {
    const original = makeItem({
      repeatCycle: "weekly",
      dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
    });
    const paused = expectEdited(applyCardEdit(original, inputFor(original, { repeatPaused: true }), NOW));
    const pausedUndone = undoCardEdit(paused.item, paused.previous);
    expect(pausedUndone.repeatPaused).toBeUndefined();
    expect(pausedUndone.repeatPausedBy).toBeUndefined();
    expect(pausedUndone.dueAt).toBe(original.dueAt);

    const skipped = expectEdited(applyCardEdit(original, inputFor(original, { skipNext: true }), NOW));
    const changedLater: Item = { ...skipped.item, quantity: 3 };
    const skippedUndone = undoCardEdit(changedLater, skipped.previous);
    expect(skippedUndone.dueAt).toBe(original.dueAt);
    expect(skippedUndone.title).toBe(original.title);
    expect(skippedUndone.quantity).toBe(3);
    expect(skippedUndone.repeatPaused).toBeUndefined();
  });

  it("keeps a paused-until date on other edits and clears it on resume or undo", () => {
    const item = makeItem({
      repeatCycle: "weekly",
      dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
      repeatPaused: true,
      repeatPausedBy: "you",
      repeatPausedUntil: "2026-12-31",
    });
    const renamed = expectEdited(applyCardEdit(item, inputFor(item, { title: "Renamed" }), NOW));
    expect(renamed.item.repeatPaused).toBe(true);
    expect(renamed.item.repeatPausedUntil).toBe("2026-12-31");
    const resumed = expectEdited(applyCardEdit(renamed.item, inputFor(renamed.item, { repeatPaused: false }), NOW));
    expect(resumed.item.repeatPaused).toBe(false);
    expect(resumed.item.repeatPausedUntil).toBeUndefined();
    const restored = undoCardEdit(resumed.item, resumed.previous);
    expect(restored.repeatPaused).toBe(true);
    expect(restored.repeatPausedUntil).toBe("2026-12-31");
    const turnedOff = expectEdited(
      applyCardEdit(renamed.item, inputFor(renamed.item, { repeatCycle: "none" }), NOW),
    );
    expect(turnedOff.item.repeatPausedUntil).toBeUndefined();
    const undone = undoCardEdit(renamed.item, renamed.previous);
    expect(undone.repeatPausedUntil).toBe("2026-12-31");
  });

  it("shows the pause-until date picker and next-date preview in the edit sheet", () => {
    const item = makeItem({
      repeatCycle: "weekly",
      dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
    });
    const renderDialog = (entry: Item) =>
      renderToStaticMarkup(
        React.createElement(
          AppProvider,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(CardEditDialog, { item: entry, onClose: () => undefined }),
          ),
        ),
      );

    const activeMarkup = renderDialog(item);
    expect(activeMarkup).toContain("Pause until");
    expect(activeMarkup).toContain('type="date"');
    expect(activeMarkup).toContain("Leave blank for no pause-until.");
    expect(activeMarkup).toContain("Next date:");
    expect(activeMarkup).toContain("Pause repeat");
    expect(activeMarkup).toMatch(/<input[^>]*type="date"[^>]*min="\d{4}-\d{2}-\d{2}"/);

    const pausedMarkup = renderDialog({
      ...item,
      repeatPaused: true,
      repeatPausedBy: "you",
      repeatPausedUntil: "2027-01-15",
    });
    expect(pausedMarkup).toContain('value="2027-01-15"');
    expect(pausedMarkup).toContain("Paused until Jan 15");
    expect(pausedMarkup).toContain("Next date:");
    expect(pausedMarkup).toContain("Resume repeat");
    expect(pausedMarkup).not.toContain("Repeat paused. Completing this card will not make the next one.");

    const pastMarkup = renderDialog({
      ...item,
      repeatPaused: true,
      repeatPausedBy: "you",
      repeatPausedUntil: "2020-01-01",
    });
    expect(pastMarkup).toContain("Pick today or a later date.");
    expect(pastMarkup).toContain('aria-invalid="true"');
    expect(pastMarkup).toContain("Next date hidden until the pause date is fixed.");
    expect(pastMarkup).not.toContain("Paused until Jan 1");
  });

  it("saves a pause-until date and previews the next date after the pause ends", () => {
    const item = makeItem({
      repeatCycle: "weekly",
      dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
    });
    const draft = inputFor(item, { repeatPaused: true, repeatPausedUntil: "2026-12-31" });
    const preview = previewCardRepeat(item, draft, NOW);
    expect(preview).toMatchObject({
      paused: true,
      pausedUntil: "2026-12-31",
      dueDateKey: "2026-12-24",
      nextDateKey: "2027-01-07",
    });
    const saved = expectEdited(applyCardEdit(item, draft, NOW));
    expect(saved.item.repeatPaused).toBe(true);
    expect(saved.item.repeatPausedBy).toBe("you");
    expect(saved.item.repeatPausedUntil).toBe("2026-12-31");
    expect(saved.item.dueAt).toBe(item.dueAt);
    expect(saved.item.repeatCycle).toBe("weekly");
    expect(shouldSpawnRepeat(saved.item)).toBe(true);
    expect(cardEditInputFromItem(saved.item).repeatPausedUntil).toBe("2026-12-31");
    expect(cardEditInputFromItem(saved.item).repeatPaused).toBe(true);

    const undone = undoCardEdit(saved.item, saved.previous);
    expect(undone.repeatPaused).toBeUndefined();
    expect(undone.repeatPausedUntil).toBeUndefined();
    expect(undone.dueAt).toBe(item.dueAt);

    const cleared = expectEdited(
      applyCardEdit(saved.item, inputFor(saved.item, { repeatPaused: false, repeatPausedUntil: "" }), NOW),
    );
    expect(cleared.item.repeatPaused).toBe(false);
    expect(cleared.item.repeatPausedUntil).toBeUndefined();
    expect(shouldSpawnRepeat(cleared.item)).toBe(true);

    const expiryOnly = makeItem({
      repeatCycle: "weekly",
      dueAt: null,
      dueTime: null,
      expiresAt: fromDateInputValue("2026-12-26")?.toISOString() ?? null,
    });
    const expiryPreview = previewCardRepeat(
      expiryOnly,
      inputFor(expiryOnly, { repeatPaused: true, repeatPausedUntil: "2026-12-31" }),
      NOW,
    );
    expect(expiryPreview?.nextDateKey).toBe("2027-01-07");
  });

  it("rejects a bad or past pause-until date", () => {
    const item = makeItem({
      repeatCycle: "weekly",
      dueAt: fromDateInputValue("2026-12-24")?.toISOString() ?? null,
    });
    for (const bad of ["2026-02-31", "2026-13-01", "next week", "2026-2-3"]) {
      const outcome = applyCardEdit(item, inputFor(item, { repeatPaused: true, repeatPausedUntil: bad }), NOW);
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) expect(outcome.errors.repeatPausedUntil).toContain("valid pause date");
    }
    const past = applyCardEdit(
      item,
      inputFor(item, { repeatPaused: true, repeatPausedUntil: "2026-12-19" }),
      NOW,
    );
    expect(past.ok).toBe(false);
    if (!past.ok) expect(past.errors.repeatPausedUntil).toContain("later date");
    expect(past.ok ? null : past.errors.repeatPausedUntil).toBeTruthy();
    expect(validateCardEditInput(inputFor(item, { repeatPausedUntil: "2026-12-19" }), NOW).repeatPausedUntil).toContain(
      "later date",
    );
    expect(pauseUntilInputError("2026-12-19", NOW)).toContain("later date");
    expect(pauseUntilInputError("2026-02-31", NOW)).toContain("valid pause date");
    expect(pauseUntilInputError("2026-12-20", NOW)).toBeNull();
    expect(pauseUntilInputError("", NOW)).toBeNull();

    const today = expectEdited(
      applyCardEdit(item, inputFor(item, { repeatPaused: true, repeatPausedUntil: "2026-12-20" }), NOW),
    );
    expect(today.item.repeatPausedUntil).toBe("2026-12-20");
    expect(today.item.repeatPaused).toBe(true);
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
