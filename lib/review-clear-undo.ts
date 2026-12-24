import { z } from "zod";
import {
  isKeptUndoActive,
  keptUndoExpiresAt,
  readStoredKeptUndo,
  removeStoredKeptUndo,
  type KeptUndoStorage,
} from "./kept-undo";
import {
  normalizeReviewMoveLog,
  reviewMoveLogEntriesSchema,
  type ReviewMoveLogEntry,
} from "./review-log";

export const REVIEW_CLEAR_UNDO_STORAGE_KEY = "daystack:review-log-undo:v1";

export interface ReviewClearUndoRecord {
  /** ISO time when the log was cleared. The kept Undo lasts 24 hours. */
  clearedAt: string;
  entries: ReviewMoveLogEntry[];
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const reviewClearUndoFileSchema = z.object({
  version: z.literal(1),
  clearedAt: isoString,
  entries: reviewMoveLogEntriesSchema,
});

export function createReviewClearUndoRecord(
  entries: ReviewMoveLogEntry[],
  now: Date = new Date(),
): ReviewClearUndoRecord {
  return {
    clearedAt: now.toISOString(),
    entries: normalizeReviewMoveLog(JSON.parse(JSON.stringify(entries)) as ReviewMoveLogEntry[]),
  };
}

export function reviewClearUndoExpiresAt(record: ReviewClearUndoRecord): number {
  return keptUndoExpiresAt(record.clearedAt);
}

export function isReviewClearUndoActive(record: ReviewClearUndoRecord, now: Date): boolean {
  return isKeptUndoActive(record.clearedAt, now) && record.entries.length > 0;
}

export function serializeReviewClearUndo(record: ReviewClearUndoRecord): string {
  return JSON.stringify({
    version: 1,
    clearedAt: new Date(record.clearedAt).toISOString(),
    entries: normalizeReviewMoveLog(record.entries),
  });
}

/** Parses a stored clear-Undo snapshot and returns null when it is bad or older than 24 hours. */
export function parseReviewClearUndo(
  raw: string | null,
  now: Date = new Date(),
): ReviewClearUndoRecord | null {
  if (!raw) return null;
  try {
    const parsed = reviewClearUndoFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return null;
    if (parsed.data.entries.length === 0) return null;
    const record: ReviewClearUndoRecord = {
      clearedAt: new Date(parsed.data.clearedAt).toISOString(),
      entries: normalizeReviewMoveLog(parsed.data.entries),
    };
    return isReviewClearUndoActive(record, now) ? record : null;
  } catch {
    return null;
  }
}

/** Reads a kept clear-Undo snapshot and removes a malformed or expired value from storage. */
export function loadStoredReviewClearUndo(
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): ReviewClearUndoRecord | null {
  return readStoredKeptUndo(storage, REVIEW_CLEAR_UNDO_STORAGE_KEY, parseReviewClearUndo, now);
}

export function persistStoredReviewClearUndo(
  storage: Pick<KeptUndoStorage, "setItem"> | null,
  record: ReviewClearUndoRecord,
): void {
  if (!storage) return;
  storage.setItem(REVIEW_CLEAR_UNDO_STORAGE_KEY, serializeReviewClearUndo(record));
}

export function clearStoredReviewClearUndo(
  storage: Pick<KeptUndoStorage, "removeItem"> | null | undefined,
): void {
  removeStoredKeptUndo(storage, REVIEW_CLEAR_UNDO_STORAGE_KEY);
}
