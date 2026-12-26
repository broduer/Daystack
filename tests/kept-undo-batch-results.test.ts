import { describe, expect, it } from "vitest";
import {
  KEPT_UNDO_STORAGE_FULL_MESSAGE,
  withKeptUndoStorageFullMessage,
} from "../lib/kept-undo-storage";
import {
  batchBusyMessage,
  selectBatchBusyResult,
  selectFinishedUndoAllResult,
  selectNoReadyBatchResult,
  selectStoppedUndoAllResult,
  type PreviewDroppedCopy,
} from "../lib/kept-undo-batch";

const dropped: PreviewDroppedCopy = {
  label: "Review move log clear",
  description: "A newer change replaced this copy. Nothing changed.",
};

describe("batch result-message selection", () => {
  it("selects the busy message and toast", () => {
    expect(selectBatchBusyResult()).toEqual({
      message: batchBusyMessage(),
      toast: {
        title: "Another tab is running a batch",
        description: batchBusyMessage(),
        tone: "default",
        announce: false,
      },
    });
  });

  it("selects the no-ready message with and without dropped copies", () => {
    expect(selectNoReadyBatchResult([])).toEqual({
      message: "No more copies to undo.",
      toast: {
        title: "No copies restored",
        description: "No more copies to undo.",
        tone: "default",
        announce: false,
      },
    });
    const withDropped = selectNoReadyBatchResult([dropped]);
    expect(withDropped.message).toBe(
      "No copies restored. Dropped Review move log clear: A newer change replaced this copy. Nothing changed.",
    );
    expect(withDropped.toast?.description).toBe(withDropped.message);
  });

  it("selects the stopped result line and danger toast", () => {
    const notice = selectStoppedUndoAllResult({
      undone: 1,
      total: 3,
      label: "Review move log clear",
      description: "Undo is not ready yet. Try again in a moment.",
      skippedLabels: ["Focus history clear"],
      dropped: [dropped],
    });
    expect(notice.message).toBe(
      "Undid 1 of 3. Skipped Focus history clear. Stopped at Review move log clear: Undo is not ready yet. Try again in a moment. Dropped Review move log clear: A newer change replaced this copy. Nothing changed.",
    );
    expect(notice.toast).toEqual({
      title: "Could not undo all copies",
      description:
        "Review move log clear: Undo is not ready yet. Try again in a moment. Dropped Review move log clear: A newer change replaced this copy. Nothing changed.",
      tone: "danger",
      announce: false,
    });
  });

  it("adds the storage-full sentence once after a batch result", () => {
    expect(withKeptUndoStorageFullMessage("Undid 0 of 2.")).toBe(
      `Undid 0 of 2. ${KEPT_UNDO_STORAGE_FULL_MESSAGE}`,
    );
    expect(withKeptUndoStorageFullMessage(KEPT_UNDO_STORAGE_FULL_MESSAGE)).toBe(
      KEPT_UNDO_STORAGE_FULL_MESSAGE,
    );
    const once = `Undid 0 of 2. ${KEPT_UNDO_STORAGE_FULL_MESSAGE}`;
    expect(withKeptUndoStorageFullMessage(once)).toBe(once);
  });

  it("selects the finished success toast, skipped toast, dropped-only toast, and no toast", () => {
    expect(selectFinishedUndoAllResult(2, [], [])).toEqual({
      message: "2 kept copies undone.",
      toast: {
        title: "Kept copies undone",
        description: "2 kept copies undone.",
        tone: "success",
        announce: false,
      },
    });
    expect(selectFinishedUndoAllResult(0, ["Deleted Pantry item"], [])).toEqual({
      message: "Skipped Deleted Pantry item. No more copies to undo.",
      toast: {
        title: "No more copies to undo",
        description: "Skipped Deleted Pantry item. No more copies to undo.",
        tone: "default",
        announce: false,
      },
    });
    const droppedOnly = selectFinishedUndoAllResult(0, [], [dropped]);
    expect(droppedOnly.toast?.title).toBe("No copies restored");
    expect(droppedOnly.message).toContain("No more copies to undo. Dropped Review move log clear:");
    expect(selectFinishedUndoAllResult(0, [], [])).toEqual({
      message: "No more copies to undo.",
      toast: null,
    });
  });
});
