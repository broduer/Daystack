import { describe, expect, it } from "vitest";
import {
  keptUndoCopyToken,
  keptUndoFailureDescription,
  keptUndoOutcomeToast,
  type KeptUndoCopyMeta,
} from "../lib/kept-undo";

const COPY: KeptUndoCopyMeta = {
  command: "Card edit to “Milk”",
  notice: {
    message: "Card edit to “Milk” is kept for Undo for 24 hours.",
    actionLabel: "Undo edit",
  },
  success: { title: "Edit undone", description: "“Milk” is back as it was.", tone: "default" },
  failureTitle: "Could not undo edit",
  failureChanged: "The card changed after the edit.",
};

describe("kept Undo copy metadata and refusal reasons", () => {
  it("says why an Undo copy cannot run for each reason", () => {
    expect(keptUndoFailureDescription("expired", COPY)).toBe(
      "The 24-hour Undo copy has expired. Nothing changed.",
    );
    expect(keptUndoFailureDescription("replaced", COPY)).toBe(
      "A newer change replaced this copy. Nothing changed.",
    );
    expect(keptUndoFailureDescription("changed", COPY)).toBe(
      "The card changed after the edit. Nothing changed.",
    );
    expect(keptUndoFailureDescription("missing", COPY)).toBe(
      "This Undo copy is no longer available. Nothing changed.",
    );
    expect(keptUndoFailureDescription("unavailable", COPY)).toBe(
      "Undo is not ready yet. Try again in a moment.",
    );
    expect(keptUndoFailureDescription(undefined, COPY)).toBe(
      "This Undo copy can no longer run. Nothing changed.",
    );
  });

  it("builds success and failure toast copy from one outcome and slot metadata", () => {
    expect(keptUndoOutcomeToast({ undone: true }, COPY)).toEqual({
      title: "Edit undone",
      description: "“Milk” is back as it was.",
      tone: "default",
    });
    expect(keptUndoOutcomeToast({ undone: false, reason: "replaced" }, COPY)).toEqual({
      title: "Could not undo edit",
      description: "A newer change replaced this copy. Nothing changed.",
      tone: "danger",
    });
    expect(
      keptUndoOutcomeToast({ undone: false, reason: "expired" }, COPY, "Could not undo newest copy"),
    ).toEqual({
      title: "Could not undo newest copy",
      description: "The 24-hour Undo copy has expired. Nothing changed.",
      tone: "danger",
    });
  });

  it("combines the copy id and token so commands cannot confuse two copies", () => {
    expect(
      keptUndoCopyToken({ id: "cardEdit", token: "2026-12-24T10:00:00.000Z#2" }),
    ).not.toBe(
      keptUndoCopyToken({ id: "repeat", token: "2026-12-24T10:00:00.000Z#2" }),
    );
    expect(
      keptUndoCopyToken({ id: "cardEdit", token: "2026-12-24T10:00:00.000Z#2" }),
    ).toBe("cardEdit:2026-12-24T10:00:00.000Z#2");
  });
});
