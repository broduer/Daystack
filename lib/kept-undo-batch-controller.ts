import type {
  KeptUndoRecoveryApp,
  KeptUndoRecoveryToast,
  PreviewDroppedCopy,
} from "./kept-undo-batch";
import type { KeptUndoRecoveryEntry, KeptUndoRecoveryId } from "./kept-undo-catalog";
import type {
  ContinueSkipPlan,
  PendingUndoAll,
  UndoAllCandidate,
} from "./kept-undo-pending-rules";
import type { SkippedUndoAllCopy } from "./kept-undo-skipped";

export interface KeptUndoBatchPreflight {
  readyEntries: KeptUndoRecoveryEntry[];
  dropped: PreviewDroppedCopy[];
}

/**
 * One controller groups every input that the batch hook needs and owns the
 * batch claim and fresh preflight check. The controller hook builds it from
 * Recovery's slices; the batch hook only calls its methods and reads copies.
 */
export interface KeptUndoBatchController {
  services: {
    app: KeptUndoRecoveryApp | null;
    toastContext: KeptUndoRecoveryToast | null;
  };
  copies: {
    eligible: KeptUndoRecoveryEntry[];
    skipped: readonly SkippedUndoAllCopy[];
    skippedKeys: ReadonlySet<string>;
    pending: PendingUndoAll | null;
    candidates: UndoAllCandidate[];
    droppedCandidates: UndoAllCandidate[];
    held: SkippedUndoAllCopy[];
    canContinue: boolean;
  };
  actions: {
    tokenFor: (id: KeptUndoRecoveryId) => string | null;
    saveSkips: (next: readonly SkippedUndoAllCopy[]) => boolean;
    stopAt: (
      stopped: SkippedUndoAllCopy,
      remaining: UndoAllCandidate[],
      skipped: SkippedUndoAllCopy[],
    ) => void;
    endPending: () => void;
    skipPlan: (storedSkips: readonly SkippedUndoAllCopy[]) => ContinueSkipPlan;
    flushRemote: () => void;
    clearRemoteNotice: () => void;
    refresh: () => void;
  };
  result: {
    undoingAllRef: { current: boolean };
    setMessage: (message: string | null) => void;
    setDropped: (dropped: PreviewDroppedCopy[]) => void;
  };
  /** Runs one batch under the single cross-tab claim; false when another tab owns it. */
  runClaimed: (run: () => void) => boolean;
  /** Rechecks copies against live data and names dropped copies. */
  preflight: (entries: readonly KeptUndoRecoveryEntry[]) => KeptUndoBatchPreflight;
}
