import { z } from "zod";
import { endOfWeek, isSameDay, parseIso, startOfWeek } from "./dates";
import type { FocusSession } from "./focus";

export const FOCUS_LOG_STORAGE_KEY = "daystack:focus-log:v1";
export const MAX_FOCUS_LOG_ENTRIES = 200;

export interface FocusLogEntry {
  /** Stable id from the session key, so a finished session is only logged once. */
  id: string;
  itemId: string;
  itemTitle: string;
  minutes: number;
  finishedAt: string;
}

export const focusLogEntrySchema = z.object({
  id: z.string().min(1),
  itemId: z.string().min(1),
  itemTitle: z.string(),
  minutes: z.number().finite().positive(),
  finishedAt: z.string().refine((value) => !Number.isNaN(new Date(value).getTime()), {
    message: "Invalid date",
  }),
});

const focusLogFileSchema = z.union([
  z.object({ version: z.literal(1), entries: z.array(focusLogEntrySchema) }),
  z.array(focusLogEntrySchema),
]);

function normalizeEntries(entries: FocusLogEntry[]): FocusLogEntry[] {
  const seen = new Set<string>();
  const unique: FocusLogEntry[] = [];
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    unique.push(entry);
  }
  return unique
    .sort((a, b) => {
      const diff = new Date(b.finishedAt).getTime() - new Date(a.finishedAt).getTime();
      if (diff !== 0) return diff;
      return a.id.localeCompare(b.id);
    })
    .slice(0, MAX_FOCUS_LOG_ENTRIES);
}

export function parseFocusLog(raw: string | null): FocusLogEntry[] {
  if (!raw) return [];
  try {
    const parsed = focusLogFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    const entries = Array.isArray(parsed.data) ? parsed.data : parsed.data.entries;
    return normalizeEntries(entries);
  } catch {
    return [];
  }
}

export function serializeFocusLog(entries: FocusLogEntry[]): string {
  return JSON.stringify({ version: 1, entries: normalizeEntries(entries) });
}

export function appendFocusLogEntry(entries: FocusLogEntry[], entry: FocusLogEntry): FocusLogEntry[] {
  // A session that was already logged keeps its first entry (for example, a completed
  // timer that is then marked Done or ended does not overwrite the original finish time).
  if (entries.some((existing) => existing.id === entry.id)) return normalizeEntries(entries);
  return normalizeEntries([entry, ...entries]);
}

/**
 * Builds the log row for a finished focus session. A timer that ran out credits its
 * full length; a session ended early credits the elapsed minutes, rounded to at least one.
 */
export function focusLogEntryForSession(
  session: Pick<FocusSession, "itemId" | "durationSec" | "startedAt" | "endsAt" | "completedAt"> & {
    secondsLeft?: number;
  },
  itemTitle: string | null | undefined,
  nowMs = Date.now(),
): FocusLogEntry {
  const elapsedSec =
    typeof session.secondsLeft === "number"
      ? Math.max(0, session.durationSec - session.secondsLeft)
      : session.durationSec;
  const minutes = Math.max(1, Math.round(elapsedSec / 60));
  const finishedMs = session.completedAt ?? session.endsAt ?? nowMs;
  return {
    id: `${session.itemId}:${session.startedAt}`,
    itemId: session.itemId,
    itemTitle: itemTitle?.trim() || "Removed card",
    minutes,
    finishedAt: new Date(finishedMs).toISOString(),
  };
}

/** Total focus minutes whose finished time falls on the same local calendar day as `day`. */
export function focusMinutesOnDay(entries: FocusLogEntry[], day: Date): number {
  return entries.reduce((sum, entry) => {
    const finished = parseIso(entry.finishedAt);
    if (!finished || !isSameDay(finished, day)) return sum;
    return sum + entry.minutes;
  }, 0);
}

/** Total focus minutes inside the Monday–Sunday week that contains `now`. */
export function focusMinutesThisWeek(entries: FocusLogEntry[], now: Date): number {
  const start = startOfWeek(now).getTime();
  const end = endOfWeek(now).getTime();
  return entries.reduce((sum, entry) => {
    const finished = parseIso(entry.finishedAt);
    if (!finished) return sum;
    const time = finished.getTime();
    if (time < start || time > end) return sum;
    return sum + entry.minutes;
  }, 0);
}

/** The most recent sessions, newest first. */
export function recentFocusSessions(entries: FocusLogEntry[], limit = 10): FocusLogEntry[] {
  const safeLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 10;
  return normalizeEntries(entries).slice(0, safeLimit);
}

/** Clears the focus log only after the user confirms; cancel keeps every entry. */
export function clearFocusHistory(entries: FocusLogEntry[], confirmed: boolean): FocusLogEntry[] {
  return confirmed ? [] : entries;
}
