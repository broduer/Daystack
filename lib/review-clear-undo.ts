import { createKeptClearUndoHelper, type KeptClearUndoRecord } from "./kept-clear-undo";
import { KEPT_UNDO_KEYS } from "./kept-undo-keys";
import type { KeptUndoStorage } from "./kept-undo";
import {
  normalizeReviewMoveLog,
  reviewMoveLogEntriesSchema,
  type ReviewMoveLogEntry,
} from "./review-log";

export const REVIEW_CLEAR_UNDO_STORAGE_KEY = KEPT_UNDO_KEYS.reviewLog;

export type ReviewClearUndoRecord = KeptClearUndoRecord<ReviewMoveLogEntry>;

const reviewClearUndo = createKeptClearUndoHelper<ReviewMoveLogEntry>({
  key: REVIEW_CLEAR_UNDO_STORAGE_KEY,
  parseEntries(value) {
    const parsed = reviewMoveLogEntriesSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
  },
  normalizeEntries: normalizeReviewMoveLog,
});

export const reviewClearUndoStore = reviewClearUndo.store;

export function createReviewClearUndoRecord(
  entries: ReviewMoveLogEntry[],
  now: Date = new Date(),
): ReviewClearUndoRecord {
  return reviewClearUndo.create(entries, now);
}

export function reviewClearUndoExpiresAt(record: ReviewClearUndoRecord): number {
  return reviewClearUndo.expiresAt(record);
}

export function isReviewClearUndoActive(record: ReviewClearUndoRecord, now: Date): boolean {
  return reviewClearUndo.isActive(record, now);
}

export function serializeReviewClearUndo(record: ReviewClearUndoRecord): string {
  return reviewClearUndo.serialize(record);
}

/** Parses a stored clear-Undo snapshot and returns null when it is bad or older than 24 hours. */
export function parseReviewClearUndo(
  raw: string | null,
  now: Date = new Date(),
): ReviewClearUndoRecord | null {
  return reviewClearUndo.parse(raw, now);
}

/** Reads a kept clear-Undo snapshot and removes a malformed or expired value from storage. */
export function loadStoredReviewClearUndo(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): ReviewClearUndoRecord | null {
  return reviewClearUndo.store.load(storage, now);
}

export function persistStoredReviewClearUndo(
  storage: Pick<KeptUndoStorage, "setItem"> | null,
  record: ReviewClearUndoRecord,
): void {
  reviewClearUndo.store.persist(storage, record);
}

export function clearStoredReviewClearUndo(
  storage: Pick<KeptUndoStorage, "removeItem"> | null | undefined,
): void {
  reviewClearUndo.store.clear(storage);
}
