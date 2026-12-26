import { z } from "zod";
import {
  DUE_REMINDER_GRACE_MS,
  DUE_REMINDER_NOTIFICATION_ACTIONS,
  DUE_REMINDER_NOTIFICATION_TYPE,
  buildDueReminder,
  parseDueReminderAction,
  type DueReminder,
  type DueReminderAction,
} from "./due-reminders";
import {
  reminderOccurrenceId,
  type ReminderHistoryEntry,
  type ReminderHistoryEvent,
} from "./reminder-history";
import type { Item } from "./types";
import { writeLocalStorageValue } from "./storage-write";

export const DUE_SCHEDULE_STORAGE_KEY = "daystack:due-schedules:v1";
/** Kept under the iOS 64-notification limit so the soonest timers always fit. */
export const DUE_SCHEDULE_LIMIT = 60;
export const DUE_SCHEDULE_ACTION_TYPE_ID = "daystack-due-reminder-actions";
export const DUE_SCHEDULE_MAX_NOTIFICATION_ID = 2147483647;

export interface DueScheduleEntry {
  /** Stable 32-bit notification id derived from the reminder key. */
  id: number;
  key: string;
  itemId: string;
  itemTitle: string;
  title: string;
  body: string;
  /** Local wall-clock due time in milliseconds. */
  scheduledAt: number;
  url: string;
}

export interface DueScheduleState {
  version: 1;
  entries: DueScheduleEntry[];
}

export interface NativePendingReminder {
  id: number;
  title: string;
  body: string;
  key: string | null;
}

export interface NativeSchedulePlan {
  toCancelIds: number[];
  toSchedule: DueScheduleEntry[];
}

export interface NativeReminderAction {
  id: string;
  title: string;
  foreground: boolean;
}

export interface NativeReminderActionType {
  id: string;
  actions: NativeReminderAction[];
}

export interface NativeReminderNotification {
  id: number;
  title: string;
  body: string;
  sound: string;
  schedule: { at: Date; allowWhileIdle: boolean };
  actionTypeId: string;
  foreground: boolean;
  extra: {
    type: string;
    itemId: string;
    itemTitle: string;
    url: string;
    reminderKey: string;
    dueAt: string;
  };
}

export interface NativeReminderActionEvent {
  action: DueReminderAction | null;
  itemId: string;
  itemTitle: string | null;
  url: string | null;
  reminderKey: string | null;
  dueAt: string | null;
}

const emptyScheduleState = (): DueScheduleState => ({ version: 1, entries: [] });

const dueScheduleEntrySchema = z.object({
  id: z.number().int().min(1).max(DUE_SCHEDULE_MAX_NOTIFICATION_ID),
  key: z.string().min(1).max(400),
  itemId: z.string().min(1).max(400),
  itemTitle: z.string().min(1).max(400),
  title: z.string().min(1).max(400),
  body: z.string().min(1).max(400),
  scheduledAt: z.number().int().positive(),
  url: z.string().min(1).max(600),
});

const dueScheduleStateSchema = z.object({
  version: z.literal(1),
  entries: z.array(dueScheduleEntrySchema).max(100),
});

/** FNV-1a hash of the reminder key, kept in the signed 32-bit range for Android. */
export function dueScheduleId(key: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const id = hash & 0x7fffffff;
  return id === 0 ? 1 : id;
}

export function buildDueScheduleEntry(reminder: DueReminder): DueScheduleEntry {
  return {
    id: dueScheduleId(reminder.key),
    key: reminder.key,
    itemId: reminder.itemId,
    itemTitle: reminder.itemTitle,
    title: reminder.title,
    body: reminder.body,
    scheduledAt: reminder.scheduledAt,
    url: reminder.url,
  };
}

/**
 * Picks the soonest future timed cards to hand to the phone's notification
 * scheduler. Past dues are left to the open-app runner and missed-reminder
 * history, and each card and due time is scheduled once.
 */
export function planDueSchedule(
  items: Item[],
  now: Date,
  options: { notify: boolean; limit?: number; sentKeys?: string[] },
): DueScheduleEntry[] {
  if (!options.notify) return [];
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return [];
  const limit =
    options.limit === undefined
      ? DUE_SCHEDULE_LIMIT
      : Number.isFinite(options.limit)
        ? Math.max(0, Math.floor(options.limit))
        : DUE_SCHEDULE_LIMIT;
  if (limit === 0) return [];
  const sent = new Set(options.sentKeys ?? []);
  const seen = new Set<string>();
  const reminders: DueReminder[] = [];
  for (const item of items) {
    const reminder = buildDueReminder(item);
    if (!reminder) continue;
    if (reminder.scheduledAt <= nowMs) continue;
    if (sent.has(reminder.key) || seen.has(reminder.key)) continue;
    seen.add(reminder.key);
    reminders.push(reminder);
  }
  reminders.sort((a, b) => a.scheduledAt - b.scheduledAt || a.key.localeCompare(b.key));
  return reminders.slice(0, limit).map(buildDueScheduleEntry);
}

/**
 * Picks timed cards that are due within the grace window but were never
 * scheduled, such as a card added after its due time. The phone delivers a
 * past-dated local notification right away, matching the open-app reminder.
 */
export function planDueNowSchedule(
  items: Item[],
  now: Date,
  options: { sentKeys?: string[]; limit?: number } = {},
): DueScheduleEntry[] {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return [];
  const limit =
    options.limit === undefined
      ? DUE_SCHEDULE_LIMIT
      : Number.isFinite(options.limit)
        ? Math.max(0, Math.floor(options.limit))
        : DUE_SCHEDULE_LIMIT;
  if (limit === 0) return [];
  const sent = new Set(options.sentKeys ?? []);
  const seen = new Set<string>();
  const reminders: DueReminder[] = [];
  for (const item of items) {
    const reminder = buildDueReminder(item);
    if (!reminder) continue;
    if (reminder.scheduledAt > nowMs) continue;
    if (nowMs - reminder.scheduledAt > DUE_REMINDER_GRACE_MS) continue;
    if (sent.has(reminder.key) || seen.has(reminder.key)) continue;
    seen.add(reminder.key);
    reminders.push(reminder);
  }
  reminders.sort((a, b) => a.scheduledAt - b.scheduledAt || a.key.localeCompare(b.key));
  return reminders.slice(0, limit).map(buildDueScheduleEntry);
}

/** Compares the notifications already held by the OS with the desired schedule. */
export function planNativeScheduleSync(
  desired: DueScheduleEntry[],
  pending: NativePendingReminder[],
): NativeSchedulePlan {
  const desiredById = new Map(desired.map((entry) => [entry.id, entry]));
  const kept = new Set<number>();
  const toCancelIds: number[] = [];
  for (const entry of pending) {
    const target = desiredById.get(entry.id);
    const matches =
      !!target &&
      entry.key === target.key &&
      entry.title === target.title &&
      entry.body === target.body;
    if (matches) kept.add(entry.id);
    else toCancelIds.push(entry.id);
  }
  return {
    toCancelIds,
    toSchedule: desired.filter((entry) => !kept.has(entry.id)),
  };
}

/** Reminder notifications that became due since the last open-app check. */
export function collectFiredDueScheduleEntries(
  entries: DueScheduleEntry[],
  now: Date,
  history: ReminderHistoryEntry[],
  sentKeys: string[],
): DueScheduleEntry[] {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) return [];
  const sent = new Set(sentKeys);
  const known = new Set(history.map((entry) => entry.id));
  return entries.filter((entry) => {
    if (entry.scheduledAt > nowMs) return false;
    if (sent.has(entry.key)) return false;
    return !known.has(reminderOccurrenceId(entry.itemId, entry.scheduledAt));
  });
}

/** History events for reminders that fired while the app was closed. */
export function firedDueScheduleEvents(entries: DueScheduleEntry[]): ReminderHistoryEvent[] {
  return entries.map((entry) => {
    const dueAt = new Date(entry.scheduledAt).toISOString();
    return {
      itemId: entry.itemId,
      itemTitle: entry.itemTitle,
      dueAt,
      outcome: "shown",
      occurredAt: dueAt,
    };
  });
}

/** Native notification actions use the same ids and titles as web reminders. */
export function buildNativeReminderActionType(): NativeReminderActionType {
  return {
    id: DUE_SCHEDULE_ACTION_TYPE_ID,
    actions: DUE_REMINDER_NOTIFICATION_ACTIONS.map((action) => ({
      id: action.action,
      title: action.title,
      foreground: true,
    })),
  };
}

/** The OS notification payload for one scheduled timed card. */
export function buildNativeReminderNotification(entry: DueScheduleEntry): NativeReminderNotification {
  return {
    id: entry.id,
    title: entry.title,
    body: entry.body,
    sound: "default",
    schedule: { at: new Date(entry.scheduledAt), allowWhileIdle: true },
    actionTypeId: DUE_SCHEDULE_ACTION_TYPE_ID,
    foreground: true,
    extra: {
      type: DUE_REMINDER_NOTIFICATION_TYPE,
      itemId: entry.itemId,
      itemTitle: entry.itemTitle,
      url: entry.url,
      reminderKey: entry.key,
      dueAt: new Date(entry.scheduledAt).toISOString(),
    },
  };
}

/**
 * Reads a native notification tap or action press. Known ids map to the same
 * Done and snooze actions as web reminders; a plain tap opens the card, and a
 * dismiss or unrelated payload is ignored.
 */
export function parseNativeReminderActionEvent(
  actionId: unknown,
  extra: unknown,
): NativeReminderActionEvent | null {
  if (!extra || typeof extra !== "object") return null;
  const data = extra as Record<string, unknown>;
  if (data.type !== DUE_REMINDER_NOTIFICATION_TYPE) return null;
  if (typeof data.itemId !== "string" || !data.itemId.trim()) return null;
  if (actionId === "dismiss") return null;
  const action = parseDueReminderAction(actionId);
  const itemTitle = typeof data.itemTitle === "string" && data.itemTitle.trim() ? data.itemTitle : null;
  const url = typeof data.url === "string" && data.url.startsWith("/") ? data.url : null;
  const reminderKey =
    typeof data.reminderKey === "string" && data.reminderKey.trim() ? data.reminderKey : null;
  let dueAt: string | null = null;
  if (typeof data.dueAt === "string") {
    const ms = new Date(data.dueAt).getTime();
    if (!Number.isNaN(ms)) dueAt = new Date(ms).toISOString();
  }
  return { action, itemId: data.itemId, itemTitle, url, reminderKey, dueAt };
}

function normalizeScheduleEntries(entries: DueScheduleEntry[]): DueScheduleEntry[] {
  const seenIds = new Set<number>();
  const seenKeys = new Set<string>();
  const unique: DueScheduleEntry[] = [];
  for (const entry of entries) {
    if (seenIds.has(entry.id) || seenKeys.has(entry.key)) continue;
    seenIds.add(entry.id);
    seenKeys.add(entry.key);
    unique.push(entry);
  }
  return unique.sort((a, b) => a.scheduledAt - b.scheduledAt || a.key.localeCompare(b.key));
}

export function parseDueScheduleState(raw: string | null): DueScheduleState {
  if (!raw) return emptyScheduleState();
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = dueScheduleStateSchema.safeParse(parsed);
    if (!result.success) return emptyScheduleState();
    return { version: 1, entries: normalizeScheduleEntries(result.data.entries) };
  } catch {
    return emptyScheduleState();
  }
}

export function serializeDueScheduleState(state: DueScheduleState): string {
  return JSON.stringify({ version: 1, entries: state.entries });
}

export function readDueScheduleState(): DueScheduleState {
  if (typeof window === "undefined") return emptyScheduleState();
  try {
    return parseDueScheduleState(window.localStorage.getItem(DUE_SCHEDULE_STORAGE_KEY));
  } catch {
    return emptyScheduleState();
  }
}

export function saveDueScheduleState(state: DueScheduleState): void {
  if (typeof window === "undefined") return;
  writeLocalStorageValue(
    DUE_SCHEDULE_STORAGE_KEY,
    serializeDueScheduleState(state),
    { warnLabel: "[daystack] Could not save background reminder schedules." },
  );
}
