import type {
  KeptUndoBatchCheck,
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

/**
 * One controller groups every input that the batch hook needs. Recovery builds
 * it once per render, so the hook takes one argument instead of 23 separate
 * values: app services, current copies, actions, and result state.
 */
export interface KeptUndoBatchController {
  services: {
    app: KeptUndoRecoveryApp | null;
    toastContext: KeptUndoRecoveryToast | null;
    preflightBatch?: (entries: readonly KeptUndoRecoveryEntry[]) => KeptUndoBatchCheck;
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
    owner: string;
    setMessage: (message: string | null) => void;
    setDropped: (dropped: PreviewDroppedCopy[]) => void;
  };
}
