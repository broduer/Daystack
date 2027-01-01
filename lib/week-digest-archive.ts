import { z } from "zod";
import type { WeekDigest } from "./week-digest";

export const WEEK_DIGEST_ARCHIVE_STORAGE_KEY = "daystack:week-digest-archive:v1";
export const WEEK_DIGEST_ARCHIVE_LIMIT = 4;

export interface WeekDigestArchiveEntry {
  id: string;
  /** ISO time the digest was saved to this device. */
  savedAt: string;
  digest: WeekDigest;
}

export interface WeekDigestArchive {
  version: 1;
  /** Saved digests, newest first, at most four. */
  entries: WeekDigestArchiveEntry[];
}

const isoString = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
  message: "Invalid date",
});

const digestEntrySchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  detail: z.string(),
});

const weekDigestSchema = z.object({
  rangeLabel: z.string().min(1).max(80),
  madeLabel: z.string().min(1).max(80),
  overdue: z.array(digestEntrySchema).max(500),
  dueThisWeek: z.array(digestEntrySchema).max(500),
  loopsClosed: z.array(digestEntrySchema).max(500),
  savings: z.number().finite(),
  savingsLabel: z.string().min(1).max(40),
  moveLog: z.array(digestEntrySchema).max(200),
  weekPlan: z.object({
    days: z.array(digestEntrySchema).max(7),
    missingIngredients: z.array(z.string().min(1).max(300)).max(50),
    cookedCount: z.number().int().min(1).max(50).nullable(),
    cookedDate: z.string().min(1).max(80).nullable(),
    cookedRowsThisWeek: z.number().int().min(0).max(100_000).optional(),
  }).refine((plan) => (plan.cookedCount === null) === (plan.cookedDate === null)).optional(),
  counts: z.object({
    overdue: z.number().int().min(0).max(500),
    dueThisWeek: z.number().int().min(0).max(500),
    loopsClosed: z.number().int().min(0).max(500),
    moveLog: z.number().int().min(0).max(200),
  }),
});

const archiveEntrySchema = z.object({
  id: z.string().min(1).max(120),
  savedAt: isoString,
  digest: weekDigestSchema,
});

const archiveFileSchema = z.object({
  version: z.literal(1),
  entries: z.array(z.unknown()).max(20),
});

export function emptyWeekDigestArchive(): WeekDigestArchive {
  return { version: 1, entries: [] };
}

/** Keeps only valid saved digest rows, newest first, and caps the archive at four. */
export function normalizeWeekDigestArchive(value: unknown): WeekDigestArchive {
  const parsed = archiveFileSchema.safeParse(value);
  if (!parsed.success) return emptyWeekDigestArchive();
  const entries: WeekDigestArchiveEntry[] = [];
  for (const raw of parsed.data.entries) {
    const entry = archiveEntrySchema.safeParse(raw);
    if (entry.success) {
      entries.push({
        id: entry.data.id,
        savedAt: entry.data.savedAt,
        digest: entry.data.digest as WeekDigest,
      });
    }
  }
  // Stable sort keeps stored order when two rows share the same saved time.
  entries.sort((left, right) => new Date(right.savedAt).getTime() - new Date(left.savedAt).getTime());
  return { version: 1, entries: entries.slice(0, WEEK_DIGEST_ARCHIVE_LIMIT) };
}

export function parseWeekDigestArchive(raw: string | null): WeekDigestArchive {
  if (!raw) return emptyWeekDigestArchive();
  try {
    return normalizeWeekDigestArchive(JSON.parse(raw));
  } catch {
    return emptyWeekDigestArchive();
  }
}

export function serializeWeekDigestArchive(archive: WeekDigestArchive): string {
  const entries = normalizeWeekDigestArchive(archive).entries;
  return JSON.stringify({ version: 1, entries });
}

/**
 * Saves the current digest to the archive. A saved digest for the same week
 * range is replaced in place, so each week keeps one row and the archive
 * stays at the four newest weeks.
 */
export function saveWeekDigestToArchive(
  archive: WeekDigestArchive,
  digest: WeekDigest,
  now: Date,
  id: string,
): { archive: WeekDigestArchive; entry: WeekDigestArchiveEntry; replaced: boolean } {
  const current = normalizeWeekDigestArchive(archive);
  const existing = current.entries.some((entry) => entry.digest.rangeLabel === digest.rangeLabel);
  const entry: WeekDigestArchiveEntry = { id, savedAt: now.toISOString(), digest };
  const rest = current.entries.filter((item) => item.digest.rangeLabel !== digest.rangeLabel);
  return {
    archive: { version: 1, entries: [entry, ...rest].slice(0, WEEK_DIGEST_ARCHIVE_LIMIT) },
    entry,
    replaced: existing,
  };
}

export function removeWeekDigestFromArchive(archive: WeekDigestArchive, id: string): WeekDigestArchive {
  const current = normalizeWeekDigestArchive(archive);
  return { version: 1, entries: current.entries.filter((entry) => entry.id !== id) };
}
