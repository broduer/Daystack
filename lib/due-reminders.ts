import { addDays, combineDateAndTime, endOfDay, formatDueTime, parseIso, startOfDay } from "./dates";
import type { FocusNotificationPermission } from "./focus";
import { buildNextRepeatOccurrence } from "./repeat";
import type { Item } from "./types";

export const DUE_REMINDER_KEYS_STORAGE_KEY = "daystack:due-reminders:v1";
export const DUE_REMINDER_GRACE_MS = 60 * 60_000;
export const DUE_REMINDER_KEY_LIMIT = 200;
export const DUE_REMINDER_EVENT = "daystack:open-card";
export const DUE_REMINDER_ACTION_MESSAGE_TYPE = "daystack:due-reminder-action";
export const DUE_REMINDER_ACTION_DONE = "done";
export const DUE_REMINDER_ACTION_SNOOZE = "snooze-15";
export const DUE_REMINDER_ACTION_SNOOZE_60 = "snooze-60";
export const DUE_REMINDER_ACTION_SNOOZE_TOMORROW = "snooze-tomorrow";
export const DUE_REMINDER_SNOOZE_MINUTES = 15;
export const DUE_REMINDER_SNOOZE_HOUR_MINUTES = 60;
export const DUE_REMINDER_TOMORROW_HOUR = 8;

export type DueReminderSnoozeAction =
  | typeof DUE_REMINDER_ACTION_SNOOZE
  | typeof DUE_REMINDER_ACTION_SNOOZE_60
  | typeof DUE_REMINDER_ACTION_SNOOZE_TOMORROW;

export type DueReminderAction = typeof DUE_REMINDER_ACTION_DONE | DueReminderSnoozeAction;

export interface DueReminderNotificationAction {
  action: DueReminderAction;
  title: string;
}

export interface DueReminderSnoozeOption {
  action: DueReminderSnoozeAction;
  /** Button text on a notification and in the in-app toast. */
  title: string;
  /** Plain confirmation title after snoozing. */
  confirmation: string;
}

/** The three snooze choices shared by notifications and the in-app toast. */
export const DUE_REMINDER_SNOOZE_OPTIONS: readonly DueReminderSnoozeOption[] = [
  { action: DUE_REMINDER_ACTION_SNOOZE, title: "Snooze 15 min", confirmation: "Snoozed 15 min" },
  { action: DUE_REMINDER_ACTION_SNOOZE_60, title: "Snooze 1 hour", confirmation: "Snoozed 1 hour" },
  {
    action: DUE_REMINDER_ACTION_SNOOZE_TOMORROW,
    title: "Tomorrow 8 AM",
    confirmation: "Snoozed to tomorrow 8 AM",
  },
];

/** Actions attached to a reminder notification when the browser supports them. */
export const DUE_REMINDER_NOTIFICATION_ACTIONS: readonly DueReminderNotificationAction[] = [
  { action: DUE_REMINDER_ACTION_DONE, title: "Done" },
  ...DUE_REMINDER_SNOOZE_OPTIONS.map((option) => ({ action: option.action, title: option.title })),
];

export interface DueReminderNotificationOptions {
  body: string;
  tag: string;
  icon: string;
  badge: string;
  data: { type: string; itemId: string; url: string };
  actions?: DueReminderNotificationAction[];
}

export interface DueReminderActionRequest {
  action: DueReminderAction;
  itemId: string;
}

export interface DueReminder {
  /** Stable card id plus the exact due timestamp. */
  key: string;
  itemId: string;
  itemTitle: string;
  /** Local wall-clock due time in milliseconds. */
  scheduledAt: number;
  /** Friendly local time such as "5:00 PM". */
  timeLabel: string;
  /** Notification title with the due time and the card title. */
  title: string;
  body: string;
  tag: string;
  /** Same-origin deep link that opens this card. */
  url: string;
}

export interface DueReminderInput {
  items: Item[];
  now: Date;
  sentKeys: string[];
  notify: boolean;
  permission: FocusNotificationPermission;
  graceMs?: number;
}

/** Local due timestamp for an active card with both a due date and a due time. */
export function dueReminderTime(item: Item): number | null {
  if (item.status !== "open") return null;
  if (!item.dueAt || !item.dueTime) return null;
  const dueDate = parseIso(item.dueAt);
  if (!dueDate) return null;
  const combined = combineDateAndTime(dueDate, item.dueTime);
  return combined ? combined.getTime() : null;
}

/** The URL a due reminder tap opens for one card. */
export function dueReminderUrl(itemId: string): string {
  return `/?card=${encodeURIComponent(itemId)}`;
}

/** Reads the card id from a query string such as "?card=electric-bill" or a full URL. */
export function dueReminderCardIdFromLocation(searchOrUrl: string): string | null {
  if (!searchOrUrl) return null;
  try {
    const search = searchOrUrl.includes("?") ? new URL(searchOrUrl, "https://daystack.local").search : searchOrUrl;
    const value = new URLSearchParams(search).get("card");
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

/** True for a snooze action that moves a reminder to a later time. */
export function isDueReminderSnoozeAction(value: unknown): value is DueReminderSnoozeAction {
  return DUE_REMINDER_SNOOZE_OPTIONS.some((option) => option.action === value);
}

/** Reads a known reminder action such as "done", "snooze-15", "snooze-60", or "snooze-tomorrow". */
export function parseDueReminderAction(value: unknown): DueReminderAction | null {
  if (value === DUE_REMINDER_ACTION_DONE || isDueReminderSnoozeAction(value)) return value;
  return null;
}

/** The snooze option that matches one snooze action, or null for Done. */
export function dueReminderSnoozeOption(
  action: DueReminderAction,
): DueReminderSnoozeOption | null {
  return DUE_REMINDER_SNOOZE_OPTIONS.find((option) => option.action === action) ?? null;
}

/**
 * Keeps the reminder notification plain when the browser allows no actions.
 * When the browser allows fewer actions than we have, it gets the first ones
 * up to the limit: Done first, then each snooze choice in order.
 */
export function dueReminderNotificationActions(
  maxActions: number | null | undefined,
): DueReminderNotificationAction[] {
  const limit =
    typeof maxActions === "number" && Number.isFinite(maxActions) ? Math.max(0, Math.floor(maxActions)) : 0;
  if (limit <= 0) return [];
  return DUE_REMINDER_NOTIFICATION_ACTIONS.slice(0, limit).map((entry) => ({ ...entry }));
}

/** Notification options for a due reminder, with actions only when supported. */
export function buildDueReminderNotificationOptions(
  reminder: DueReminder,
  maxActions: number | null | undefined,
): DueReminderNotificationOptions {
  const actions = dueReminderNotificationActions(maxActions);
  const options: DueReminderNotificationOptions = {
    body: reminder.body,
    tag: reminder.tag,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: {
      type: DUE_REMINDER_NOTIFICATION_TYPE,
      itemId: reminder.itemId,
      url: reminder.url,
    },
  };
  if (actions.length > 0) options.actions = actions;
  return options;
}

/** Query link opened when a notification action is used with no open window. */
export function dueReminderActionUrl(itemId: string, action: DueReminderAction): string {
  return `/?reminderAction=${encodeURIComponent(action)}&reminderItem=${encodeURIComponent(itemId)}`;
}

/** Reads a reminder action request from a query string or full URL. */
export function dueReminderActionFromLocation(searchOrUrl: string): DueReminderActionRequest | null {
  if (!searchOrUrl) return null;
  try {
    const search = searchOrUrl.includes("?")
      ? new URL(searchOrUrl, "https://daystack.local").search
      : searchOrUrl;
    const params = new URLSearchParams(search);
    const action = parseDueReminderAction(params.get("reminderAction"));
    const itemId = params.get("reminderItem");
    if (!action || !itemId || !itemId.trim()) return null;
    return { action, itemId };
  } catch {
    return null;
  }
}

/** Builds the system notification copy and click data for one timed card. */
export function buildDueReminder(item: Item): DueReminder | null {
  const scheduledAt = dueReminderTime(item);
  if (scheduledAt === null) return null;
  const timeLabel = formatDueTime(item.dueTime) ?? item.dueTime ?? "";
  if (!timeLabel) return null;
  const title = `${timeLabel} · ${item.title}`;
  return {
    key: `${item.id}:${scheduledAt}`,
    itemId: item.id,
    itemTitle: item.title,
    scheduledAt,
    timeLabel,
    title,
    body: "Due now. Tap to open this card.",
    tag: `daystack-due-${item.id}-${scheduledAt}`,
    url: dueReminderUrl(item.id),
  };
}

/**
 * Picks the timed cards that should alert now. It respects the saved alert
 * toggle and browser permission, waits for the exact local due time, skips
 * old dues beyond the grace window, and never repeats a card at the same time.
 */
export function collectDueReminders({
  items,
  now,
  sentKeys,
  notify,
  permission,
  graceMs = DUE_REMINDER_GRACE_MS,
}: DueReminderInput): DueReminder[] {
  if (!notify || permission !== "granted") return [];
  const nowMs = now.getTime();
  const sent = new Set(sentKeys);
  const picked: DueReminder[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const reminder = buildDueReminder(item);
    if (!reminder) continue;
    if (reminder.scheduledAt > nowMs) continue;
    if (nowMs - reminder.scheduledAt > graceMs) continue;
    if (sent.has(reminder.key) || seen.has(reminder.key)) continue;
    seen.add(reminder.key);
    picked.push(reminder);
  }
  return picked;
}

/**
 * Applies a reminder snooze choice: 15 minutes, 1 hour, or tomorrow 8:00 AM
 * local time. The new due timestamp gets its own reminder key and fires once
 * at the new time. A number is still accepted as a custom minute count.
 * Returns null for closed, untimed, or missing cards.
 */
export function snoozeDueReminderItem(
  item: Item,
  now: Date,
  choice: DueReminderSnoozeAction | number = DUE_REMINDER_ACTION_SNOOZE,
): Item | null {
  if (item.status !== "open" || dueReminderTime(item) === null) return null;
  let target: Date;
  if (choice === DUE_REMINDER_ACTION_SNOOZE_TOMORROW) {
    target = addDays(startOfDay(now), 1);
    target.setHours(DUE_REMINDER_TOMORROW_HOUR, 0, 0, 0);
  } else {
    const minutes =
      typeof choice === "number"
        ? choice
        : choice === DUE_REMINDER_ACTION_SNOOZE_60
          ? DUE_REMINDER_SNOOZE_HOUR_MINUTES
          : DUE_REMINDER_SNOOZE_MINUTES;
    const safeMinutes = Number.isFinite(minutes) && minutes > 0 ? minutes : DUE_REMINDER_SNOOZE_MINUTES;
    target = new Date(now.getTime() + safeMinutes * 60_000);
    target.setSeconds(0, 0);
  }
  const dueTime = `${String(target.getHours()).padStart(2, "0")}:${String(target.getMinutes()).padStart(2, "0")}`;
  return { ...item, dueAt: endOfDay(target).toISOString(), dueTime };
}

/**
 * Applies a notification Done action: closes the card and schedules the next
 * repeating occurrence, matching the normal complete flow.
 */
export function finishDueReminderItem(
  item: Item,
  now: Date,
  nextId: string,
): { completed: Item; next: Item | null } | null {
  if (item.status === "done") return null;
  const completed: Item = {
    ...item,
    status: "done",
    completedAt: now.toISOString(),
    snoozedUntil: null,
  };
  const next = buildNextRepeatOccurrence(item, now, nextId);
  return { completed, next };
}

/** Adds recently sent keys, dedupes them, and keeps the newest 200. */
export function appendDueReminderKeys(current: string[], keys: string[]): string[] {
  if (keys.length === 0) return current;
  const merged = [...current, ...keys].filter((key, index, all) => all.indexOf(key) === index);
  return merged.slice(-DUE_REMINDER_KEY_LIMIT);
}

export function parseDueReminderKeys(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return [];
    const data = parsed as { version?: unknown; keys?: unknown };
    if (data.version !== 1 || !Array.isArray(data.keys)) return [];
    const keys = data.keys.filter((key): key is string => typeof key === "string" && key.length > 0 && key.length <= 220);
    return keys.filter((key, index) => keys.indexOf(key) === index).slice(-DUE_REMINDER_KEY_LIMIT);
  } catch {
    return [];
  }
}

export function serializeDueReminderKeys(keys: string[]): string {
  return JSON.stringify({ version: 1, keys: keys.slice(-DUE_REMINDER_KEY_LIMIT) });
}

/** Focus notification data type shared by the runner and service worker. */
export const DUE_REMINDER_NOTIFICATION_TYPE = "daystack-due-reminder";
