"use client";

import { KeptUndoNotice } from "@/components/kept-undo-notice";
import { useApp } from "@/components/app-provider";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import {
  BULK_CARDS_UNDO_FAILURE_DESCRIPTION,
  BULK_CARDS_UNDO_SUCCESS,
  bulkCardsUndoFailureTitle,
} from "@/lib/kept-action-undo";

/**
 * Shared kept notices for card edits, repeat changes, completed cards, splits,
 * and bulk changes. It sits above page content so a notice stays visible after
 * the card moves, changes, or reloads.
 */
export function KeptCardUndoNotices() {
  const { keptActionInfo, undoKeptAction } = useApp();
  const { runUndo } = useKeptActionToast();

  const cardEditUndo = keptActionInfo("cardEdit");
  const repeatUndo = keptActionInfo("repeat");
  const cardCompleteUndo = keptActionInfo("cardComplete");
  const cardSplitUndo = keptActionInfo("cardSplit");
  const bulkCardsUndo = keptActionInfo("bulkCards");
  const reviewBulkMoveUndo = keptActionInfo("reviewBulkMove");

  if (
    !cardEditUndo &&
    !repeatUndo &&
    !cardCompleteUndo &&
    !cardSplitUndo &&
    !bulkCardsUndo &&
    !reviewBulkMoveUndo
  ) {
    return null;
  }

  const handleUndoCardEdit = (title: string) => {
    runUndo(() => undoKeptAction("cardEdit"), {
      success: {
        title: "Edit undone",
        description: `“${title}” is back as it was.`,
        tone: "default",
      },
      failure: {
        title: "Could not undo edit",
        description:
          "The 24-hour Undo copy has expired, a newer edit replaced it, or the card changed.",
      },
    });
  };

  const handleUndoRepeat = (title: string) => {
    runUndo(() => undoKeptAction("repeat"), {
      success: {
        title: "Repeat change undone",
        description: `“${title}” is back as it was.`,
        tone: "default",
      },
      failure: {
        title: "Could not undo repeat change",
        description:
          "The 24-hour Undo copy has expired, a newer repeat change replaced it, or the card changed.",
      },
    });
  };

  const handleUndoComplete = (title: string) => {
    runUndo(() => undoKeptAction("cardComplete"), {
      success: {
        title: "Complete undone",
        description: `“${title}” is back on your stack.`,
        tone: "success",
      },
      failure: {
        title: "Could not undo complete",
        description:
          "The 24-hour Undo copy has expired, a newer complete replaced it, or the card or its repeat changed.",
      },
    });
  };

  const handleUndoSplit = (title: string) => {
    runUndo(() => undoKeptAction("cardSplit"), {
      success: {
        title: "Split undone",
        description: `“${title}” is back as it was.`,
        tone: "default",
      },
      failure: {
        title: "Could not undo split",
        description:
          "The 24-hour Undo copy has expired, a newer split replaced it, or the card or first step changed.",
      },
    });
  };

  const handleUndoBulk = () => {
    runUndo(() => undoKeptAction("bulkCards"), {
      success: BULK_CARDS_UNDO_SUCCESS,
      failure: {
        title: bulkCardsUndoFailureTitle(),
        description: BULK_CARDS_UNDO_FAILURE_DESCRIPTION,
      },
    });
  };

  const handleUndoBulkMove = () => {
    runUndo(() => undoKeptAction("reviewBulkMove"), {
      success: BULK_CARDS_UNDO_SUCCESS,
      failure: {
        title: bulkCardsUndoFailureTitle("move"),
        description: BULK_CARDS_UNDO_FAILURE_DESCRIPTION,
      },
    });
  };

  return (
    <div data-kept-card-notices className="mb-5 space-y-2">
      {cardEditUndo ? (
        <KeptUndoNotice
          message={`Card edit to “${cardEditUndo.title}” is kept for Undo for 24 hours.`}
          onUndo={() => handleUndoCardEdit(cardEditUndo.title)}
          actionLabel="Undo edit"
        />
      ) : null}
      {repeatUndo ? (
        <KeptUndoNotice
          message={`Repeat change for “${repeatUndo.title}” is kept for Undo for 24 hours.`}
          onUndo={() => handleUndoRepeat(repeatUndo.title)}
          actionLabel="Undo repeat"
        />
      ) : null}
      {cardCompleteUndo ? (
        <KeptUndoNotice
          message={`Completed “${cardCompleteUndo.title}” is kept for Undo for 24 hours.`}
          onUndo={() => handleUndoComplete(cardCompleteUndo.title)}
          actionLabel="Undo complete"
        />
      ) : null}
      {cardSplitUndo ? (
        <KeptUndoNotice
          message={`Split “${cardSplitUndo.title}” is kept for Undo for 24 hours.`}
          onUndo={() => handleUndoSplit(cardSplitUndo.title)}
          actionLabel="Undo split"
        />
      ) : null}
      {bulkCardsUndo ? (
        <KeptUndoNotice
          message={`Bulk change (${bulkCardsUndo.title}) is kept for Undo for 24 hours.`}
          onUndo={handleUndoBulk}
          actionLabel="Undo bulk change"
        />
      ) : null}
      {reviewBulkMoveUndo ? (
        <KeptUndoNotice
          message={`Bulk change (${reviewBulkMoveUndo.title}) is kept for Undo for 24 hours.`}
          onUndo={handleUndoBulkMove}
          actionLabel="Undo bulk move"
        />
      ) : null}
    </div>
  );
}
