"use client";

import { KeptUndoNotice } from "@/components/kept-undo-notice";
import { useApp } from "@/components/app-provider";
import { useToast } from "@/components/ui/toast";

/**
 * Shared kept notices for card edits, repeat changes, completed cards, and
 * splits. It sits above page content so a notice stays visible after the card
 * moves, changes, or reloads.
 */
export function KeptCardUndoNotices() {
  const {
    cardEditUndo,
    repeatUndo,
    cardCompleteUndo,
    cardSplitUndo,
    undoKeptCardEdit,
    undoKeptRepeatChange,
    undoKeptCardComplete,
    undoKeptCardSplit,
  } = useApp();
  const { toast } = useToast();

  if (!cardEditUndo && !repeatUndo && !cardCompleteUndo && !cardSplitUndo) return null;

  const handleUndoCardEdit = (title: string) => {
    if (!undoKeptCardEdit()) {
      toast({
        title: "Could not undo edit",
        description:
          "The 24-hour Undo copy has expired, a newer edit replaced it, or the card changed.",
        tone: "danger",
      });
      return;
    }
    toast({
      title: "Edit undone",
      description: `“${title}” is back as it was.`,
      tone: "default",
    });
  };

  const handleUndoRepeat = (title: string) => {
    if (!undoKeptRepeatChange()) {
      toast({
        title: "Could not undo repeat change",
        description:
          "The 24-hour Undo copy has expired, a newer repeat change replaced it, or the card changed.",
        tone: "danger",
      });
      return;
    }
    toast({
      title: "Repeat change undone",
      description: `“${title}” is back as it was.`,
      tone: "default",
    });
  };

  const handleUndoComplete = (title: string) => {
    if (!undoKeptCardComplete()) {
      toast({
        title: "Could not undo complete",
        description:
          "The 24-hour Undo copy has expired, a newer complete replaced it, or the card or its repeat changed.",
        tone: "danger",
      });
      return;
    }
    toast({
      title: "Complete undone",
      description: `“${title}” is back on your stack.`,
      tone: "success",
    });
  };

  const handleUndoSplit = (title: string) => {
    if (!undoKeptCardSplit()) {
      toast({
        title: "Could not undo split",
        description:
          "The 24-hour Undo copy has expired, a newer split replaced it, or the card or first step changed.",
        tone: "danger",
      });
      return;
    }
    toast({
      title: "Split undone",
      description: `“${title}” is back as it was.`,
      tone: "default",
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
    </div>
  );
}
