import { z } from "zod";
import { fromDateInputValue, parseIso, toDateInputValue } from "./dates";
import type { Item } from "./types";
import type { ReviewDateSnapshot } from "./week-review";

export const REVIEW_MOVE_LOG_STORAGE_KEY = "daystack:review-log:v1";
export const REVIEW_MOVE_LOG_LIMIT = 20;

export interface ReviewMoveLogEntry {
  id: string;
  /** ISO timestamp when the move happened. */
  movedAt: string;
  itemId: string;
  itemTitle: string;
  /** Local yyyy-mm-dd date before the move. */
  fromDate: string;
  /** Local yyyy-mm-dd date after the move. */
  toDate: string;
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const dateKey = z.string().refine((value) => fromDateInputValue(value) !== null, {
  message: "Invalid date key",
});

const reviewMoveLogEntrySchema = z.object({
  id: z.string().min(1).max(120),
  movedAt: isoString,
  itemId: z.string().min(1),
  itemTitle: z.string().min(1).max(200),
  fromDate: dateKey,
  toDate: dateKey,
});

export const reviewMoveLogEntriesSchema = z.array(reviewMoveLogEntrySchema).max(200);

const reviewMoveLogFileSchema = z.object({
  version: z.literal(1),
  entries: reviewMoveLogEntriesSchema,
});

/** Newest first, unique ids, capped at the last twenty moves. */
export function normalizeReviewMoveLog(entries: ReviewMoveLogEntry[]): ReviewMoveLogEntry[] {
  const seen = new Set<string>();
  const unique: ReviewMoveLogEntry[] = [];
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    unique.push(entry);
  }
  unique.sort((a, b) => new Date(b.movedAt).getTime() - new Date(a.movedAt).getTime());
  return unique.slice(0, REVIEW_MOVE_LOG_LIMIT);
}

/** Adds new entries at the top and keeps the last twenty moves. */
export function appendReviewMoveLogEntries(
  current: ReviewMoveLogEntry[],
  entries: ReviewMoveLogEntry[],
): ReviewMoveLogEntry[] {
  if (entries.length === 0) return current;
  return normalizeReviewMoveLog([...entries, ...current]);
}

/** Clears the log only after confirmation; Cancel keeps every entry. */
export function clearReviewMoveLog(entries: ReviewMoveLogEntry[], confirmed: boolean): ReviewMoveLogEntry[] {
  return confirmed ? [] : entries;
}

/** Puts cleared entries back and keeps moves made after the clear, still capped at twenty. */
export function restoreReviewMoveLog(
  current: ReviewMoveLogEntry[],
  cleared: ReviewMoveLogEntry[],
): ReviewMoveLogEntry[] {
  if (cleared.length === 0) return current;
  return normalizeReviewMoveLog([...current, ...cleared]);
}

export function parseReviewMoveLog(raw: string | null): ReviewMoveLogEntry[] {
  if (!raw) return [];
  try {
    const parsed = reviewMoveLogFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    return normalizeReviewMoveLog(parsed.data.entries);
  } catch {
    return [];
  }
}

export function serializeReviewMoveLog(entries: ReviewMoveLogEntry[]): string {
  return JSON.stringify({ version: 1, entries: normalizeReviewMoveLog(entries) });
}

/**
 * Builds one log entry per card that moved, with its old date and new date.
 * Old and new values are compared with the snapshots so untouched future dates
 * never show as the "from" date.
 */
export function buildReviewMoveLogEntries(
  beforeItems: Item[],
  afterItems: Item[],
  snapshots: ReviewDateSnapshot[],
  movedAt: string,
  nextId: () => string,
): ReviewMoveLogEntry[] {
  const beforeById = new Map(beforeItems.map((item) => [item.id, item]));
  const afterById = new Map(afterItems.map((item) => [item.id, item]));
  const entries: ReviewMoveLogEntry[] = [];
  for (const snapshot of snapshots) {
    const before = beforeById.get(snapshot.id);
    const after = afterById.get(snapshot.id);
    if (!before || !after) continue;
    const dueChanged = snapshot.dueAt !== after.dueAt;
    const expiryChanged = snapshot.expiresAt !== after.expiresAt;
    const oldIso = dueChanged ? snapshot.dueAt : expiryChanged ? snapshot.expiresAt : null;
    const newIso = dueChanged ? after.dueAt : expiryChanged ? after.expiresAt : null;
    const oldDate = parseIso(oldIso);
    const newDate = parseIso(newIso);
    if (!oldDate || !newDate) continue;
    entries.push({
      id: nextId(),
      movedAt,
      itemId: snapshot.id,
      itemTitle: before.title,
      fromDate: toDateInputValue(oldDate),
      toDate: toDateInputValue(newDate),
    });
  }
  return entries;
}
