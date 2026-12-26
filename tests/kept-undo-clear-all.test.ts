import { describe, expect, it } from "vitest";
import {
  clearAllCopySummary,
  clearAllDialogDescription,
  clearAllResultMessage,
} from "@/lib/kept-undo-clear-all";

describe("Clear all copy wording", () => {
  it("uses singular wording for one active copy with no skips", () => {
    expect(clearAllCopySummary(1, 0)).toBe("1 active copy");
    expect(clearAllDialogDescription(1, 0, false)).toBe(
      "This removes 1 active copy from this device. Your cards, logs, and other data stay as they are. You can press Undo clear for 5 minutes.",
    );
    expect(clearAllResultMessage(1, 0)).toBe("Cleared 1 active copy.");
  });

  it("names skipped copies in the dialog and result message", () => {
    expect(clearAllCopySummary(2, 1)).toBe("2 active copies, including 1 skipped copy");
    expect(clearAllDialogDescription(2, 1, false)).toBe(
      "This removes 2 active copies from this device, including 1 skipped copy. Your cards, logs, and other data stay as they are. You can press Undo clear for 5 minutes.",
    );
    expect(clearAllResultMessage(2, 1)).toBe(
      "Cleared 2 active copies, including 1 skipped copy.",
    );
    expect(clearAllCopySummary(3, 2)).toBe("3 active copies, including 2 skipped copies");
  });

  it("adds the pending Continue sentence only when a run is pending", () => {
    expect(clearAllDialogDescription(2, 1, true)).toContain(
      "Any pending Continue run also ends.",
    );
    expect(clearAllDialogDescription(2, 1, false)).not.toContain("Continue");
  });
});
