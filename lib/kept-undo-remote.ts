import {
  describeRemoteKeptUndoChange,
  type BatchCopyIdentity,
} from "./kept-undo-batch";

/**
 * State for a burst of storage events from another tab. Clear all removes
 * many keys in a row, so the list before the burst and whether any event
 * added a copy are kept until the burst settles.
 */
export interface RemoteBurstState<T extends BatchCopyIdentity> {
  previous: readonly T[];
  added: boolean;
}

export function startRemoteBurst<T extends BatchCopyIdentity>(
  previous: readonly T[],
  added: boolean,
): RemoteBurstState<T> {
  return { previous, added };
}

export function noteRemoteBurstEvent<T extends BatchCopyIdentity>(
  burst: RemoteBurstState<T>,
  added: boolean,
): RemoteBurstState<T> {
  if (!added || burst.added) return burst;
  return { previous: burst.previous, added: true };
}

export interface RemoteBurstOutcome {
  message: string | null;
  /** True when a new copy from another tab replaced the last result. */
  clearResults: boolean;
}

/** Turns the list after a burst into one plain message or a result clear. */
export function remoteBurstOutcome<T extends BatchCopyIdentity>(
  burst: RemoteBurstState<T>,
  next: readonly T[],
): RemoteBurstOutcome {
  const message = describeRemoteKeptUndoChange(burst.previous, next);
  if (message) return { message, clearResults: false };
  return { message: null, clearResults: burst.added };
}
