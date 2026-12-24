import { describe, expect, it } from "vitest";
import {
  clearKeptUndoCopyMeta,
  clearKeptUndoOutcomeToast,
} from "../lib/kept-undo-catalog";
import {
  keptUndoCopyToken,
  keptUndoFailureDescription,
  keptUndoOutcomeToast,
  type KeptUndoCopyMeta,
  type KeptUndoFailureReason,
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

const CLEAR_IDS = ["reviewLog", "reminderHistory", "focusHistory"] as const;
const REASONS: readonly KeptUndoFailureReason[] = [
  "expired",
  "replaced",
  "changed",
  "missing",
  "unavailable",
];

describe("clear-log toast Undo uses the Recovery refusal text", () => {
  for (const id of CLEAR_IDS) {
    for (const reason of REASONS) {
      it(`says why for ${id} when ${reason}`, () => {
        const meta = clearKeptUndoCopyMeta(id, 2);
        const toast = clearKeptUndoOutcomeToast(id, 2, { undone: false, reason });
        expect(toast.title).toBe("Could not undo clear");
        expect(toast.tone).toBe("danger");
        expect(toast.description).toBe(keptUndoFailureDescription(reason, meta));
        expect(toast.description).toBe(
          keptUndoOutcomeToast({ undone: false, reason }, meta).description,
        );
        if (reason !== "unavailable") {
          expect(toast.description).toContain("Nothing changed.");
        }
      });
    }
  }

  it("names the specific changed data for each clear-log type", () => {
    expect(clearKeptUndoOutcomeToast("reviewLog", 1, { undone: false, reason: "changed" }).description).toBe(
      "The move log changed while Undo was running. Nothing changed.",
    );
    expect(
      clearKeptUndoOutcomeToast("reminderHistory", 1, { undone: false, reason: "changed" })
        .description,
    ).toBe("Reminder history changed while Undo was running. Nothing changed.");
    expect(
      clearKeptUndoOutcomeToast("focusHistory", 1, { undone: false, reason: "changed" })
        .description,
    ).toBe("Focus history changed while Undo was running. Nothing changed.");
  });

  it("keeps the success wording for each clear-log type", () => {
    expect(clearKeptUndoOutcomeToast("reviewLog", 2, { undone: true })).toEqual({
      title: "Move log restored",
      description: "The cleared moves are back. Newer moves stay too.",
      tone: "success",
    });
    expect(clearKeptUndoOutcomeToast("reminderHistory", 1, { undone: true })).toEqual({
      title: "Reminder history restored",
      description: "The cleared reminders are back. Newer ones stay too.",
      tone: "success",
    });
    expect(clearKeptUndoOutcomeToast("focusHistory", 1, { undone: true }).description).toBe(
      "1 session is back. Newer sessions stay too.",
    );
    expect(clearKeptUndoOutcomeToast("focusHistory", 3, { undone: true }).description).toBe(
      "3 sessions are back. Newer sessions stay too.",
    );
  });

  it("uses the default refusal text when no reason is given", () => {
    expect(clearKeptUndoOutcomeToast("reviewLog", 1, { undone: false }).description).toBe(
      "This Undo copy can no longer run. Nothing changed.",
    );
  });
});
